import { isUuid } from '@pump/shared';
import { getTableName, isTable, type SQL, type Table } from 'drizzle-orm';
import { getTableConfig, PgDialect, type PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vite-plus/test';
import type { DrizzleDb } from '../client.js';
import * as schema from '../schema.js';
import { KEEP_TABLES, resetStation, SPECIAL_TABLES, WIPE_TABLES } from './reset-station.js';

const SAMPLE_STATION_ID = '11111111-1111-4111-8111-111111111111';
const SAMPLE_ORG_ID = '22222222-2222-4222-8222-222222222222';
const pgDialect = new PgDialect();

function getAllSchemaTables(): Map<string, PgTable> {
  const tables = new Map<string, PgTable>();
  for (const value of Object.values(schema)) {
    if (isTable(value as Table)) {
      const table = value as PgTable;
      tables.set(getTableName(table), table);
    }
  }
  return tables;
}

function createCapturingDb(options: { stationCount: number; stationCode?: string }) {
  const queries: string[] = [];
  const execute = vi.fn().mockImplementation(async (query: SQL) => {
    const rendered = pgDialect.sqlToQuery(query).sql;
    queries.push(rendered);

    if (
      rendered.includes('SELECT id, organization_id, name, code') &&
      rendered.includes('FROM stations')
    ) {
      return [
        {
          id: SAMPLE_STATION_ID,
          organization_id: SAMPLE_ORG_ID,
          name: 'Demo Station',
          code: options.stationCode ?? 'DEMO-01',
        },
      ];
    }
    if (rendered.includes('FROM stations') && rendered.includes('count(*)')) {
      return [{ count: options.stationCount }];
    }
    if (rendered.includes('count(*)')) {
      return [{ count: 2 }];
    }
    return [];
  });

  const db = {
    transaction: async <T>(fn: (tx: { execute: typeof execute }) => Promise<T>) => fn({ execute }),
  } as unknown as DrizzleDb;

  return { db, queries, execute };
}

describe('resetStation table classification', () => {
  it('classifies every pgTable in schema.ts exactly once', () => {
    const schemaTables = getAllSchemaTables();
    const allClassified = [...KEEP_TABLES, ...SPECIAL_TABLES, ...WIPE_TABLES];
    const uniqueClassified = new Set<string>(allClassified);

    expect(uniqueClassified.size).toBe(allClassified.length);

    const missing = [...schemaTables.keys()].filter((name) => !uniqueClassified.has(name));
    const stale = [...uniqueClassified].filter((name) => !schemaTables.has(name));

    expect(missing).toEqual([]);
    expect(stale).toEqual([]);
  });

  it('orders WIPE_TABLES child-before-parent for all internal foreign keys', () => {
    const schemaTables = getAllSchemaTables();
    const wipeIndex = new Map<string, number>(WIPE_TABLES.map((name, idx) => [name, idx]));
    const violations: string[] = [];

    for (const tableName of WIPE_TABLES) {
      const table = schemaTables.get(tableName);
      expect(table).toBeDefined();
      const config = getTableConfig(table!);
      const childIdx = wipeIndex.get(tableName)!;

      for (const fk of config.foreignKeys) {
        const parentName = getTableName(fk.reference().foreignTable);
        const parentIdx = wipeIndex.get(parentName);
        if (parentIdx !== undefined && parentIdx !== childIdx && childIdx > parentIdx) {
          violations.push(
            `${tableName} (idx ${childIdx}) references ${parentName} (idx ${parentIdx})`,
          );
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('ensures no KEEP_TABLES or SPECIAL_TABLES reference any WIPE_TABLES', () => {
    const schemaTables = getAllSchemaTables();
    const wipeSet = new Set<string>(WIPE_TABLES);
    const violations: string[] = [];

    for (const tableName of [...KEEP_TABLES, ...SPECIAL_TABLES]) {
      const table = schemaTables.get(tableName);
      expect(table).toBeDefined();
      const config = getTableConfig(table!);

      for (const fk of config.foreignKeys) {
        const parentName = getTableName(fk.reference().foreignTable);
        if (wipeSet.has(parentName)) {
          violations.push(`${tableName} (preserved) references ${parentName} (wiped)`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

describe('resetStation validation and SQL safety', () => {
  it('rejects invalid stationId before opening a transaction', async () => {
    const transaction = vi.fn();
    await expect(
      resetStation({ transaction } as unknown as DrizzleDb, {
        stationId: 'not-a-uuid',
        confirmStationCode: 'STN-01',
      }),
    ).rejects.toThrow('stationId must be a valid UUID');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects empty confirmStationCode before opening a transaction', async () => {
    const transaction = vi.fn();
    await expect(
      resetStation({ transaction } as unknown as DrizzleDb, {
        stationId: SAMPLE_STATION_ID,
        confirmStationCode: '   ',
      }),
    ).rejects.toThrow('confirmStationCode is required');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('aborts when station code does not match', async () => {
    const { db, queries } = createCapturingDb({ stationCount: 1, stationCode: 'DEMO-01' });
    await expect(
      resetStation(db, {
        stationId: SAMPLE_STATION_ID,
        confirmStationCode: 'WRONG-CODE',
      }),
    ).rejects.toThrow('Station code mismatch');
    expect(queries.some((q) => /\b(DELETE FROM|UPDATE "|INSERT INTO)\b/.test(q))).toBe(false);
  });

  it('issues timeouts, FOR UPDATE locks, and zero mutations in dry-run mode', async () => {
    const { db, queries } = createCapturingDb({ stationCount: 1 });
    const result = await resetStation(db, {
      stationId: SAMPLE_STATION_ID,
      confirmStationCode: 'DEMO-01',
      resetDocumentSequences: true,
    });

    expect(result.dryRun).toBe(true);
    expect(result.auditEventId).toBeNull();
    expect(queries[0]).toContain("SET LOCAL lock_timeout = '10s'");
    expect(queries[1]).toContain("SET LOCAL statement_timeout = '120s'");
    expect(queries[2]).toContain('SET LOCAL TRANSACTION READ ONLY');
    expect(queries.some((q) => q.includes('FOR UPDATE'))).toBe(false);
    expect(queries.some((q) => /\b(DELETE FROM|UPDATE "|INSERT INTO)\b/.test(q))).toBe(false);
  });

  it('acquires FOR UPDATE locks, filters by organization_id, and emits audit event on apply', async () => {
    const { db, queries } = createCapturingDb({ stationCount: 1 });
    const result = await resetStation(db, {
      stationId: SAMPLE_STATION_ID,
      confirmStationCode: 'DEMO-01',
      dryRun: false,
      resetDocumentSequences: true,
      resetOpeningBalances: true,
    });

    expect(result.dryRun).toBe(false);
    expect(result.auditEventId).not.toBeNull();
    expect(isUuid(result.auditEventId!)).toBe(true);
    expect(queries.some((q) => q.includes('FROM organizations') && q.includes('FOR UPDATE'))).toBe(
      true,
    );
    expect(queries.some((q) => q.includes('FROM stations') && q.includes('FOR UPDATE'))).toBe(true);

    const deleteQueries = queries.filter((q) => q.includes('DELETE FROM'));
    const updateQueries = queries.filter((q) => q.includes('UPDATE '));
    expect(deleteQueries.length).toBe(WIPE_TABLES.length + 2); // + fuel_prices + idempotency_keys
    expect(updateQueries.length).toBe(4); // document_sequences + nozzles + customers + financial_accounts

    for (const q of [...deleteQueries, ...updateQueries]) {
      expect(q).toContain('organization_id');
    }

    // Single-station org includes org-shared ledger_entries (station_id IS NULL).
    const ledgerDelete = deleteQueries.find((q) => q.includes('DELETE FROM "ledger_entries"'));
    expect(ledgerDelete).toContain('station_id IS NULL');
    expect(ledgerDelete).not.toContain("source_type <> 'OPENING'");

    // Audit event recorded post-wipe.
    const auditInsert = queries.find((q) => q.includes('INSERT INTO events'));
    expect(auditInsert).toContain('STATION_TRANSACTIONAL_DATA_RESET');
  });

  it('preserves OPENING ledger entries when resetOpeningBalances is false', async () => {
    const { db, queries } = createCapturingDb({ stationCount: 1 });
    await resetStation(db, {
      stationId: SAMPLE_STATION_ID,
      confirmStationCode: 'DEMO-01',
      dryRun: false,
      resetOpeningBalances: false,
    });

    const ledgerDelete = queries.find((q) => q.includes('DELETE FROM "ledger_entries"'));
    expect(ledgerDelete).toContain("source_type <> 'OPENING'");
    expect(queries.filter((q) => q.includes('UPDATE '))).toHaveLength(0);
  });

  it('skips org-shared resets and station_id IS NULL rows for multi-station orgs', async () => {
    const { db, queries } = createCapturingDb({ stationCount: 2 });
    const result = await resetStation(db, {
      stationId: SAMPLE_STATION_ID,
      confirmStationCode: 'DEMO-01',
      dryRun: false,
      resetDocumentSequences: true,
      resetOpeningBalances: true,
    });

    expect(result.isMultiStationOrg).toBe(true);
    expect(result.skippedOrgScoped).toContain('idempotency_keys');
    expect(result.skippedOrgScoped).toContain('document_sequences');
    expect(queries.some((q) => q.includes('DELETE FROM "idempotency_keys"'))).toBe(false);
    expect(queries.some((q) => q.includes('UPDATE "document_sequences"'))).toBe(false);

    const ledgerDelete = queries.find((q) => q.includes('DELETE FROM "ledger_entries"'));
    expect(ledgerDelete).not.toContain('station_id IS NULL');
  });
});
