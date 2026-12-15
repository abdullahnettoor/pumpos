import { describe, it, expect, afterEach } from 'vite-plus/test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(ROOT, 'scripts', 'check-repo-tenancy.mjs');

const MINI_SCHEMA = `
export const customers = pgTable('customers', {
  id: uuid('id').primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  name: varchar('name', { length: 255 }).notNull(),
});

export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    accountId: uuid('account_id').notNull(),
    sourceType: varchar('source_type', { length: 30 }).notNull(),
  },
  (t) => ({}),
);

export const sales = pgTable('sales', {
  id: uuid('id').primaryKey(),
  businessDayId: uuid('business_day_id').notNull(),
});
`;

const tempDirs = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

function makeFixture(repoSource, schemaSource = MINI_SCHEMA) {
  const dir = mkdtempSync(join(tmpdir(), 'check-repo-tenancy-'));
  tempDirs.push(dir);
  mkdirSync(join(dir, 'packages', 'db', 'src'), { recursive: true });
  mkdirSync(join(dir, 'apps', 'api', 'src', 'infra', 'repositories'), { recursive: true });
  writeFileSync(join(dir, 'packages', 'db', 'src', 'schema.ts'), schemaSource);
  writeFileSync(join(dir, 'apps', 'api', 'src', 'infra', 'repositories', 'sample.ts'), repoSource);
  return dir;
}

function run(root = ROOT) {
  const result = spawnSync('node', [SCRIPT], {
    encoding: 'utf8',
    cwd: ROOT,
    env: { ...process.env, REPO_TENANCY_ROOT: root },
  });
  return { code: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

describe('check-repo-tenancy', () => {
  it('passes on the real repository as it stands', () => {
    const res = run(ROOT);
    expect(res.output, res.output).toBeDefined();
    expect(res.code).toBe(0);
  });

  it('fails when .from(T) on a tenant table lacks an organizationId predicate', () => {
    const dir = makeFixture(`
      export class Repo {
        async findById(id: string) {
          const [r] = await this.db
            .select()
            .from(schema.customers)
            .where(eq(schema.customers.id, id))
            .limit(1);
          return r ?? null;
        }
      }
    `);
    const { code, output } = run(dir);
    expect(code).toBe(1);
    expect(output).toContain('sample.ts');
    expect(output).toContain('customers');
  });

  it('passes when .from(T) includes schema.T.organizationId in .where()', () => {
    const dir = makeFixture(`
      export class Repo {
        async findById(id: string, orgId: string) {
          const [r] = await this.db
            .select()
            .from(schema.customers)
            .where(and(eq(schema.customers.id, id), eq(schema.customers.organizationId, orgId)))
            .limit(1);
          return r ?? null;
        }
      }
    `);
    expect(run(dir).code).toBe(0);
  });

  it('passes when .from(T) uses a local conds array containing schema.T.organizationId', () => {
    const dir = makeFixture(`
      export class Repo {
        async list(orgId: string) {
          const conds = [eq(schema.customers.organizationId, orgId)];
          return this.db
            .select()
            .from(schema.customers)
            .where(and(...conds));
        }
      }
    `);
    expect(run(dir).code).toBe(0);
  });

  it('fails when .update(T) on a tenant table lacks an organizationId predicate', () => {
    const dir = makeFixture(`
      export class Repo {
        async rename(id: string, name: string) {
          await this.db
            .update(schema.customers)
            .set({ name })
            .where(eq(schema.customers.id, id));
        }
      }
    `);
    const { code, output } = run(dir);
    expect(code).toBe(1);
    expect(output).toContain('update');
    expect(output).toContain('customers');
  });

  it('fails when .delete(T) on a tenant table lacks an organizationId predicate', () => {
    const dir = makeFixture(`
      export class Repo {
        async deleteByAccount(accountId: string) {
          await this.db
            .delete(schema.ledgerEntries)
            .where(eq(schema.ledgerEntries.accountId, accountId));
        }
      }
    `);
    const { code, output } = run(dir);
    expect(code).toBe(1);
    expect(output).toContain('delete');
    expect(output).toContain('ledgerEntries');
  });

  it('fails when .onConflictDoUpdate() on a tenant table lacks setWhere with organizationId', () => {
    const dir = makeFixture(`
      export class Repo {
        async save(c: any) {
          await this.db
            .insert(schema.customers)
            .values(c)
            .onConflictDoUpdate({
              target: schema.customers.id,
              set: { name: c.name },
            });
        }
      }
    `);
    const { code, output } = run(dir);
    expect(code).toBe(1);
    expect(output).toContain('onConflictDoUpdate');
    expect(output).toContain('customers');
  });

  it('passes when .onConflictDoUpdate() scopes setWhere by organizationId', () => {
    const dir = makeFixture(`
      export class Repo {
        async save(c: any) {
          await this.db
            .insert(schema.customers)
            .values(c)
            .onConflictDoUpdate({
              target: schema.customers.id,
              setWhere: eq(schema.customers.organizationId, c.organizationId),
              set: { name: c.name },
            });
        }
      }
    `);
    expect(run(dir).code).toBe(0);
  });

  it('ignores tables without organization_id in schema.ts', () => {
    const dir = makeFixture(`
      export class Repo {
        async findSale(id: string) {
          return this.db.select().from(schema.sales).where(eq(schema.sales.id, id));
        }
      }
    `);
    expect(run(dir).code).toBe(0);
  });

  it('fails when organizationId only appears in .select() projection and not in .where()', () => {
    const dir = makeFixture(`
      export class Repo {
        async findById(id: string) {
          return this.db
            .select({ id: schema.customers.id, organizationId: schema.customers.organizationId })
            .from(schema.customers)
            .where(eq(schema.customers.id, id));
        }
      }
    `);
    const { code, output } = run(dir);
    expect(code).toBe(1);
    expect(output).toContain('customers');
  });

  it('fails when onConflictDoUpdate mentions organizationId in target/set but not in setWhere', () => {
    const dir = makeFixture(`
      export class Repo {
        async save(c: any) {
          await this.db
            .insert(schema.customers)
            .values(c)
            .onConflictDoUpdate({
              target: [schema.customers.id, schema.customers.organizationId],
              setWhere: eq(schema.customers.name, c.name),
              set: { name: c.name },
            });
        }
      }
    `);
    const { code, output } = run(dir);
    expect(code).toBe(1);
    expect(output).toContain('onConflictDoUpdate');
    expect(output).toContain('customers');
  });

  it('honors an explicit // tenancy-allow: <reason> comment', () => {
    const dir = makeFixture(`
      export class Repo {
        async findById(id: string) {
          // tenancy-allow: documented exception for test
          return this.db.select().from(schema.customers).where(eq(schema.customers.id, id));
        }
      }
    `);
    expect(run(dir).code).toBe(0);
  });
});
