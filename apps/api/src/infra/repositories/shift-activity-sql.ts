import { sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '@pump/db';
import type { ShiftActivityCounts } from '@pump/core';

/**
 * Shared 5-table zero-state activity count SQL fragment (#840, #843, #844).
 *
 * Counts rows tied to `shiftId` across `attendant_handovers`, `sales`,
 * `customer_transactions`, `ledger_entries`, and `stock_movements`, with every
 * table filtered by both `organization_id` and `station_id` (directly where
 * present, or through `shifts` where the table anchors via `shift_id`).
 *
 * Kept as a composable SQL fragment so `GET /shifts/status` and
 * `DrizzleOpenShiftSetupRepository.loadSnapshot` can embed it inside their
 * existing consolidated queries without adding round trips.
 */
export function shiftActivityCountsJsonSql(
  shiftId: string | SQL,
  organizationId: string,
  stationId: string,
): SQL {
  return sql`jsonb_build_object(
    'handovers', (SELECT COUNT(*)::int FROM attendant_handovers ah
      WHERE ah.shift_id = ${shiftId} AND ah.organization_id = ${organizationId} AND ah.station_id = ${stationId}),
    'sales', (SELECT COUNT(*)::int FROM sales sa
      JOIN shifts sh ON sh.id = sa.shift_id AND sh.organization_id = ${organizationId} AND sh.station_id = ${stationId}
      WHERE sa.shift_id = ${shiftId}),
    'customerTransactions', (SELECT COUNT(*)::int FROM customer_transactions ct
      JOIN shifts sh ON sh.id = ct.shift_id AND sh.organization_id = ${organizationId} AND sh.station_id = ${stationId}
      WHERE ct.shift_id = ${shiftId}),
    'ledgerEntries', (SELECT COUNT(*)::int FROM ledger_entries le
      WHERE le.shift_id = ${shiftId} AND le.organization_id = ${organizationId} AND le.station_id = ${stationId}),
    'stockMovements', (SELECT COUNT(*)::int FROM stock_movements sm
      JOIN shifts sh ON sh.id = sm.shift_id AND sh.organization_id = ${organizationId} AND sh.station_id = ${stationId}
      WHERE sm.shift_id = ${shiftId})
  )`;
}

export function parseShiftActivityCounts(raw: unknown): ShiftActivityCounts {
  const obj = (raw ?? {}) as Record<string, unknown>;
  return {
    handovers: Number(obj.handovers ?? 0),
    sales: Number(obj.sales ?? 0),
    customerTransactions: Number(obj.customerTransactions ?? 0),
    ledgerEntries: Number(obj.ledgerEntries ?? 0),
    stockMovements: Number(obj.stockMovements ?? 0),
  };
}

export async function readShiftActivityCounts(
  db: DbExecutor,
  organizationId: string,
  stationId: string,
  shiftId: string,
): Promise<ShiftActivityCounts> {
  const [row] = (await db.execute(
    sql`SELECT ${shiftActivityCountsJsonSql(shiftId, organizationId, stationId)} AS activity`,
  )) as unknown as [Record<string, unknown> | undefined];
  return parseShiftActivityCounts(row?.activity);
}

/**
 * Shared SQL predicate: true when `nozzleId` already appears on another
 * `CLOSED` or `LOCKED` Shift in the same Organization and Station.
 * `CANCELLED` shifts do not lock eligibility, and excluding `excludeShiftId`
 * keeps a reopened first Shift eligible until a second Shift closes.
 */
export function hasPriorClosedShiftSql(
  nozzleId: SQL,
  organizationId: string,
  stationId: string,
  excludeShiftId: string | SQL,
): SQL {
  return sql`EXISTS (
    SELECT 1
    FROM nozzle_readings prev_nr
    JOIN shifts prev_sh ON prev_sh.id = prev_nr.shift_id
    WHERE prev_nr.nozzle_id = ${nozzleId}
      AND prev_sh.organization_id = ${organizationId}
      AND prev_sh.station_id = ${stationId}
      AND prev_sh.id <> ${excludeShiftId}
      AND prev_sh.status IN ('CLOSED', 'LOCKED')
  )`;
}
