import { describe, expect, it } from 'vite-plus/test';
import { PgDialect } from 'drizzle-orm/pg-core';
import { DrizzleExpenseReportReader } from './expense-report-repositories.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';

function makeCapturingDb() {
  const captured: {
    where?: unknown;
    joins: unknown[];
    fields?: unknown;
    stock?: { sql: string; params: unknown[] };
  } = {
    joins: [],
  };
  const b: any = {
    from: () => b,
    leftJoin: (_table: unknown, clause: unknown) => {
      captured.joins.push(clause);
      return b;
    },
    where: (clause: unknown) => {
      captured.where = clause;
      return b;
    },
    unionAll: (stock: { toSQL(): { sql: string; params: unknown[] } }) => {
      captured.stock = stock.toSQL();
      return Promise.resolve([]);
    },
  };
  const db = {
    select: (fields: unknown) => {
      captured.fields = fields;
      return b;
    },
  };
  return { db, captured };
}

describe('DrizzleExpenseReportReader', () => {
  it('scopes expenses and every join to organization/station scope, period, non-VOIDED status, and reads current head type', async () => {
    const { db, captured } = makeCapturingDb();
    await new DrizzleExpenseReportReader(db as never).read({
      organizationId: ORG,
      stationId: STATION,
      from: '2026-12-01',
      to: '2026-12-31',
    });

    const dialect = new PgDialect();
    expect(captured.stock?.params.filter((p) => p === ORG)).toHaveLength(4);
    expect(captured.stock?.params.filter((p) => p === STATION)).toHaveLength(3);
    expect(captured.stock?.params).toEqual(expect.arrayContaining(['CLOSED', 'LOCKED']));
    expect(captured.stock?.params).toEqual(
      expect.arrayContaining([STATION, 'STOCK_OWN_USE', '2026-12-01', '2026-12-31']),
    );
    const where = dialect.sqlToQuery(captured.where as any);
    expect(where.sql).toContain('"expenses"."organization_id"');
    expect(where.sql).toContain('"expenses"."station_id"');
    expect(where.sql).toContain('"expenses"."entry_date"');
    expect(where.sql).toContain('"expenses"."status"');
    expect(where.params).toEqual(
      expect.arrayContaining([ORG, STATION, '2026-12-01', '2026-12-31', 'VOIDED']),
    );

    const joins = captured.joins.map((clause) => dialect.sqlToQuery(clause as any));
    expect(joins.length).toBe(2);
    for (const join of joins) expect(join.params).toContain(ORG);
    expect(joins[0]!.sql).toContain('"expense_categories"."organization_id"');
    expect(joins[1]!.sql).toContain('"financial_accounts"."organization_id"');
    expect(joins[1]!.sql).toContain('"financial_accounts"."station_id"');
    expect(joins[1]!.sql).toContain('is null');

    const fields = captured.fields as Record<string, unknown>;
    expect(fields.type).toBeTruthy();
    expect(fields.legacyType).toBeTruthy();
    expect(Object.values(fields).map(String).join(' ')).not.toContain('shift_id');
    expect(Object.values(fields).map(String).join(' ')).not.toContain('business_day_id');
  });
});
