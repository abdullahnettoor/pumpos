#!/usr/bin/env node
/**
 * Compare applied migrations in `drizzle.__drizzle_migrations` against
 * `packages/db/migrations/meta/_journal.json` and print applied vs. pending.
 *
 *   DIRECT_DATABASE_URL=... npm run db:status -w @pump/db
 *   DIRECT_DATABASE_URL=... node scripts/migration-status.mjs --json
 */
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const jsonOutput = process.argv.includes('--json');

const url = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
if (!url) {
  console.error('Missing DIRECT_DATABASE_URL or DATABASE_URL environment variable.');
  process.exit(2);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(here, '../migrations');
const journal = JSON.parse(readFileSync(path.join(migrationsDir, 'meta/_journal.json'), 'utf8'));

const entries = journal.entries.map((entry) => {
  const sqlText = readFileSync(path.join(migrationsDir, `${entry.tag}.sql`), 'utf8');
  const hash = crypto.createHash('sha256').update(sqlText).digest('hex');
  return { ...entry, hash };
});

const sql = postgres(url, { max: 1, onnotice: () => {} });

try {
  const [{ table_name: tableName }] = await sql`
    SELECT to_regclass('drizzle.__drizzle_migrations') AS table_name
  `;

  let appliedRows = [];
  if (tableName) {
    appliedRows = await sql`
      SELECT id, hash, created_at
      FROM drizzle.__drizzle_migrations
      ORDER BY created_at ASC
    `;
  } else if (!jsonOutput) {
    console.log('drizzle.__drizzle_migrations does not exist yet (fresh database).\n');
  }

  // Matches drizzle-orm's Postgres migrator rule: a journal entry is pending
  // when no migration has been applied yet or its `when` timestamp is strictly
  // greater than the latest applied `created_at`.
  const lastAppliedCreatedAt =
    appliedRows.length > 0 ? Number(appliedRows.at(-1).created_at) : null;
  const appliedHashes = new Set(appliedRows.map((row) => row.hash));
  const journalHashes = new Set(entries.map((entry) => entry.hash));

  const applied = [];
  const pending = [];

  for (const entry of entries) {
    const isApplied = lastAppliedCreatedAt !== null && entry.when <= lastAppliedCreatedAt;
    if (isApplied) {
      applied.push({
        ...entry,
        hashMatched: appliedHashes.has(entry.hash),
      });
    } else {
      pending.push(entry);
    }
  }

  const unknownApplied = appliedRows.filter((row) => !journalHashes.has(row.hash));

  if (jsonOutput) {
    console.log(
      JSON.stringify({
        freshDatabase: !tableName,
        appliedCount: applied.length,
        pendingCount: pending.length,
        totalCount: entries.length,
        unknownAppliedCount: unknownApplied.length,
        applied: applied.map(({ tag, when, hashMatched }) => ({ tag, when, hashMatched })),
        pending: pending.map(({ tag, when }) => ({
          tag,
          when,
          file: `packages/db/migrations/${tag}.sql`,
        })),
      }),
    );
  } else {
    console.log(`Applied migrations (${applied.length}):`);
    if (applied.length === 0) {
      console.log('  (none)');
    } else {
      for (const entry of applied) {
        const note = entry.hashMatched
          ? ''
          : '  [warning: hash not in DB — check baseline history]';
        console.log(`  [x] ${entry.tag}${note}`);
      }
    }

    console.log(`\nPending migrations (${pending.length}):`);
    if (pending.length === 0) {
      console.log('  (none)');
    } else {
      for (const entry of pending) {
        console.log(`  [ ] ${entry.tag}`);
      }
    }

    if (unknownApplied.length > 0) {
      console.log(
        `\nWarning: ${unknownApplied.length} row(s) in drizzle.__drizzle_migrations do not match any file in the current journal.`,
      );
    }

    console.log(
      `\nSummary: ${applied.length} applied, ${pending.length} pending (${entries.length} total in journal).`,
    );
  }
} finally {
  await sql.end();
}
