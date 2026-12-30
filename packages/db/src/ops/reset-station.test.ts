import { getTableName, isTable, type Table } from 'drizzle-orm';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vite-plus/test';
import type { DrizzleDb } from '../client.js';
import * as schema from '../schema.js';
import { KEEP_TABLES, resetStation, SPECIAL_TABLES, WIPE_TABLES } from './reset-station.js';

const SAMPLE_STATION_ID = '11111111-1111-4111-8111-111111111111';
const SAMPLE_ORG_ID = '22222222-2222-4222-8222-222222222222';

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

describe('resetStation table classification', () => {
  it('classifies every pgTable in schema.ts exactly once', () => {
    const schemaTables = getAllSchemaTables();
    const allClassified = [...KEEP_TABLES, ...SPECIAL_TABLES, ...WIPE_TABLES];
    const uniqueClassified = new Set<string>(allClassified);

    // No duplicate classifications across or within lists.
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
});

describe('resetStation validation and guards', () => {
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
    const execute = vi.fn().mockResolvedValueOnce([
      {
        id: SAMPLE_STATION_ID,
        organization_id: SAMPLE_ORG_ID,
        name: 'Demo Station',
        code: 'DEMO-01',
      },
    ]);
    const db = {
      transaction: async <T>(fn: (tx: { execute: typeof execute }) => Promise<T>) =>
        fn({ execute }),
    } as unknown as DrizzleDb;

    await expect(
      resetStation(db, {
        stationId: SAMPLE_STATION_ID,
        confirmStationCode: 'WRONG-CODE',
      }),
    ).rejects.toThrow('Station code mismatch');
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('runs in dry-run mode by default and skips org-scoped resets for multi-station orgs', async () => {
    let callIndex = 0;
    const execute = vi.fn().mockImplementation(async () => {
      callIndex += 1;
      if (callIndex === 1) {
        return [
          {
            id: SAMPLE_STATION_ID,
            organization_id: SAMPLE_ORG_ID,
            name: 'Demo Station',
            code: 'DEMO-01',
          },
        ];
      }
      if (callIndex === 2) {
        return [{ count: 2 }]; // multi-station org
      }
      return [{ count: 3 }];
    });

    const db = {
      transaction: async <T>(fn: (tx: { execute: typeof execute }) => Promise<T>) =>
        fn({ execute }),
    } as unknown as DrizzleDb;

    const result = await resetStation(db, {
      stationId: SAMPLE_STATION_ID,
      confirmStationCode: 'DEMO-01',
      resetDocumentSequences: true,
    });

    expect(result.dryRun).toBe(true);
    expect(result.isMultiStationOrg).toBe(true);
    expect(result.organizationStationCount).toBe(2);
    expect(result.skippedOrgScoped).toContain('idempotency_keys');
    expect(result.skippedOrgScoped).toContain('document_sequences');
    expect(result.resetColumns.documentSequences).toBe(0);
    expect(result.tableCounts.sales).toBe(3);
    expect(result.fuelPricesKept).toBe(3);
  });
});
