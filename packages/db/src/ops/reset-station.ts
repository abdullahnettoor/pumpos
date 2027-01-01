import crypto from 'node:crypto';
import { isUuid } from '@pump/shared';
import { type SQL, sql } from 'drizzle-orm';
import type { DbTransaction, DrizzleDb } from '../client.js';

/**
 * Tables intentionally preserved during a station transactional reset.
 * Every pgTable in `schema.ts` must appear in exactly one of:
 * KEEP_TABLES, SPECIAL_TABLES, or WIPE_TABLES (enforced by reset-station.test.ts).
 */
export const KEEP_TABLES = [
  // Organization, station & access
  'organizations',
  'stations',
  'users',
  'user_station_assignments',
  'user_permission_changes',
  'organization_capability_grants',
  'organization_limit_overrides',
  // Forecourt infrastructure & templates
  'tanks',
  'dispenser_units',
  'nozzles',
  'payment_terminals',
  'shift_templates',
  // Catalogue & categories
  'products',
  'expense_categories',
  'income_categories',
  // Parties & money accounts
  'customers',
  'customer_vehicles',
  'customer_discount_rules',
  'suppliers',
  'financial_accounts',
] as const;

/**
 * Tables handled with conditional/partial logic rather than a full station wipe.
 */
export const SPECIAL_TABLES = [
  'fuel_prices', // keeps the latest row per product_id for the station
  'document_sequences', // org-scoped; reset only when requested on a single-station org
  'idempotency_keys', // org-scoped; cleared only on a single-station org
] as const;

/**
 * Transactional, operational, and snapshot tables wiped in FK child -> parent order.
 */
export const WIPE_TABLES = [
  // Handovers & shift children
  'handover_expenses',
  'handover_terminal_entries',
  'attendant_handovers',
  'shift_summaries',
  'nozzle_readings',
  'shift_terminal_links',
  'shift_staff_assignments',
  'open_shift_locks',
  // Decantation & density (density_readings references decantation_tank_lines)
  'density_readings',
  'decantation_purchases',
  'decantation_chambers',
  'decantation_tank_lines',
  'decantations',
  // Billing & sales
  'invoices',
  'sale_items',
  'sales',
  // Purchasing
  'purchase_items',
  'purchases',
  // Inventory
  'stock_variances',
  'stock_movements',
  // Party ledgers & office finance
  'customer_transactions',
  'supplier_transactions',
  'ledger_entries',
  'collections',
  'expenses',
  'other_income',
  // Snapshots & audit events
  'dssr_snapshots',
  'party_balance_snapshots',
  'events',
  // Period anchors
  'shifts',
  'business_days',
] as const;

export type WipeTableName = (typeof WIPE_TABLES)[number];

export interface ResetStationOptions {
  stationId: string;
  confirmStationCode: string;
  dryRun?: boolean;
  resetDocumentSequences?: boolean;
  resetOpeningBalances?: boolean;
  actorLabel?: string;
}

export interface ResetStationResult {
  station: {
    id: string;
    organizationId: string;
    name: string;
    code: string;
  };
  organizationStationCount: number;
  isMultiStationOrg: boolean;
  dryRun: boolean;
  resetDocumentSequences: boolean;
  resetOpeningBalances: boolean;
  tableCounts: Record<string, number>;
  fuelPricesKept: number;
  resetColumns: {
    nozzles: number;
    customers: number;
    financialAccounts: number;
    documentSequences: number;
  };
  skippedOrgScoped: string[];
  auditEventId: string | null;
}

function orgOrStationScope(orgId: string, stationId: string, isMultiStationOrg: boolean): SQL {
  return isMultiStationOrg
    ? sql`organization_id = ${orgId}::uuid AND station_id = ${stationId}::uuid`
    : sql`organization_id = ${orgId}::uuid AND (station_id = ${stationId}::uuid OR station_id IS NULL)`;
}

function whereClauseForTable(
  table: WipeTableName,
  orgId: string,
  stationId: string,
  isMultiStationOrg: boolean,
  resetOpeningBalances: boolean,
): SQL {
  const shiftIds = sql`(SELECT id FROM shifts WHERE organization_id = ${orgId}::uuid AND station_id = ${stationId}::uuid)`;
  const businessDayIds = sql`(SELECT id FROM business_days WHERE organization_id = ${orgId}::uuid AND station_id = ${stationId}::uuid)`;
  const saleIds = sql`(SELECT s.id FROM sales s JOIN business_days bd ON bd.id = s.business_day_id WHERE bd.organization_id = ${orgId}::uuid AND bd.station_id = ${stationId}::uuid)`;
  const purchaseIds = sql`(SELECT id FROM purchases WHERE organization_id = ${orgId}::uuid AND station_id = ${stationId}::uuid)`;

  switch (table) {
    case 'shift_summaries':
    case 'nozzle_readings':
    case 'shift_terminal_links':
    case 'shift_staff_assignments':
      return sql`shift_id IN ${shiftIds}`;
    case 'sale_items':
      return sql`sale_id IN ${saleIds}`;
    case 'sales':
    case 'stock_movements':
    case 'customer_transactions':
      return sql`business_day_id IN ${businessDayIds}`;
    case 'purchase_items':
      return sql`purchase_id IN ${purchaseIds}`;
    case 'invoices':
      return isMultiStationOrg
        ? sql`organization_id = ${orgId}::uuid AND (station_id = ${stationId}::uuid OR sale_id IN ${saleIds})`
        : sql`organization_id = ${orgId}::uuid AND (station_id = ${stationId}::uuid OR station_id IS NULL OR sale_id IN ${saleIds})`;
    case 'ledger_entries': {
      const scope = isMultiStationOrg
        ? sql`organization_id = ${orgId}::uuid AND (station_id = ${stationId}::uuid OR business_day_id IN ${businessDayIds} OR shift_id IN ${shiftIds})`
        : sql`organization_id = ${orgId}::uuid AND (station_id = ${stationId}::uuid OR station_id IS NULL OR business_day_id IN ${businessDayIds} OR shift_id IN ${shiftIds})`;
      return resetOpeningBalances ? scope : sql`(${scope}) AND source_type <> 'OPENING'`;
    }
    case 'events':
      return sql`organization_id = ${orgId}::uuid AND (station_id = ${stationId}::uuid OR business_day_id IN ${businessDayIds})`;
    default:
      return sql`organization_id = ${orgId}::uuid AND station_id = ${stationId}::uuid`;
  }
}

function extractCount(rows: unknown): number {
  const first = (rows as Array<{ count?: string | number }> | undefined)?.[0];
  return Number(first?.count ?? 0);
}

async function countOrDelete(
  tx: DbTransaction,
  dryRun: boolean,
  tableName: string,
  whereClause: SQL,
): Promise<number> {
  const tableIdent = sql.raw(`"${tableName}"`);
  const rows = dryRun
    ? await tx.execute(sql`SELECT count(*)::int AS count FROM ${tableIdent} WHERE ${whereClause}`)
    : await tx.execute(
        sql`WITH deleted AS (DELETE FROM ${tableIdent} WHERE ${whereClause} RETURNING 1) SELECT count(*)::int AS count FROM deleted`,
      );
  return extractCount(rows);
}

async function countOrUpdate(
  tx: DbTransaction,
  dryRun: boolean,
  tableName: string,
  setClause: SQL,
  whereClause: SQL,
): Promise<number> {
  const tableIdent = sql.raw(`"${tableName}"`);
  const rows = dryRun
    ? await tx.execute(sql`SELECT count(*)::int AS count FROM ${tableIdent} WHERE ${whereClause}`)
    : await tx.execute(
        sql`WITH updated AS (UPDATE ${tableIdent} SET ${setClause} WHERE ${whereClause} RETURNING 1) SELECT count(*)::int AS count FROM updated`,
      );
  return extractCount(rows);
}

export async function resetStation(
  db: DrizzleDb,
  options: ResetStationOptions,
): Promise<ResetStationResult> {
  const stationId = options.stationId?.trim();
  const confirmStationCode = options.confirmStationCode?.trim();
  const dryRun = options.dryRun ?? true;
  const resetDocumentSequences = options.resetDocumentSequences ?? false;
  const resetOpeningBalances = options.resetOpeningBalances ?? true;

  if (!stationId || !isUuid(stationId)) {
    throw new Error('stationId must be a valid UUID');
  }
  if (!confirmStationCode) {
    throw new Error('confirmStationCode is required');
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL lock_timeout = '10s'`);
    await tx.execute(sql`SET LOCAL statement_timeout = '120s'`);

    if (dryRun) {
      await tx.execute(sql`SET LOCAL TRANSACTION READ ONLY`);
    } else {
      // Lock org first, then station (parent -> child) so concurrent writes or
      // second-station inserts cannot race our multi-station check and wipe.
      await tx.execute(sql`
        SELECT id
        FROM organizations
        WHERE id = (SELECT organization_id FROM stations WHERE id = ${stationId}::uuid)
        FOR UPDATE
      `);
    }

    const stationRows = (await tx.execute(
      dryRun
        ? sql`
            SELECT id, organization_id, name, code
            FROM stations
            WHERE id = ${stationId}::uuid
            LIMIT 1
          `
        : sql`
            SELECT id, organization_id, name, code
            FROM stations
            WHERE id = ${stationId}::uuid
            LIMIT 1
            FOR UPDATE
          `,
    )) as Array<{ id: string; organization_id: string; name: string; code: string }>;

    const station = stationRows[0];
    if (!station) {
      throw new Error(`Station not found: ${stationId}`);
    }
    if (station.code !== confirmStationCode) {
      throw new Error(
        `Station code mismatch: expected "${station.code}" for station ${stationId}, got "${confirmStationCode}"`,
      );
    }

    const orgId = station.organization_id;
    const countRows = await tx.execute(sql`
      SELECT count(*)::int AS count
      FROM stations
      WHERE organization_id = ${orgId}::uuid
    `);
    const organizationStationCount = extractCount(countRows);
    const isMultiStationOrg = organizationStationCount > 1;

    const tableCounts: Record<string, number> = {};
    const skippedOrgScoped: string[] = [];
    if (isMultiStationOrg) {
      skippedOrgScoped.push('shared ledger_entries (station_id IS NULL)');
    }

    // 1. Wipe / count transactional & snapshot tables in FK child -> parent order.
    for (const table of WIPE_TABLES) {
      const whereClause = whereClauseForTable(
        table,
        orgId,
        stationId,
        isMultiStationOrg,
        resetOpeningBalances,
      );
      tableCounts[table] = await countOrDelete(tx, dryRun, table, whereClause);
    }

    // 2. Fuel prices: keep the latest row per product_id for this station.
    const fuelPricesKeepCte = sql`
      SELECT id FROM (
        SELECT
          id,
          row_number() OVER (
            PARTITION BY product_id
            ORDER BY effective_from DESC, created_at DESC, id DESC
          ) AS rn
        FROM fuel_prices
        WHERE organization_id = ${orgId}::uuid AND station_id = ${stationId}::uuid
      ) ranked
      WHERE rn = 1
    `;
    const keptRows = await tx.execute(
      sql`SELECT count(*)::int AS count FROM (${fuelPricesKeepCte}) kept`,
    );
    const fuelPricesKept = extractCount(keptRows);
    tableCounts.fuel_prices = await countOrDelete(
      tx,
      dryRun,
      'fuel_prices',
      sql`organization_id = ${orgId}::uuid AND station_id = ${stationId}::uuid AND id NOT IN (${fuelPricesKeepCte})`,
    );

    // 3. Idempotency keys (org-scoped).
    if (isMultiStationOrg) {
      skippedOrgScoped.push('idempotency_keys');
    } else {
      tableCounts.idempotency_keys = await countOrDelete(
        tx,
        dryRun,
        'idempotency_keys',
        sql`organization_id = ${orgId}::uuid`,
      );
    }

    // 4. Document sequences (org-scoped, opt-in).
    let documentSequencesReset = 0;
    if (resetDocumentSequences) {
      if (isMultiStationOrg) {
        skippedOrgScoped.push('document_sequences');
      } else {
        documentSequencesReset = await countOrUpdate(
          tx,
          dryRun,
          'document_sequences',
          sql`last_number = 0`,
          sql`organization_id = ${orgId}::uuid AND last_number > 0`,
        );
      }
    }

    // 5. Reset cached/opening columns on kept tables.
    let nozzlesReset = 0;
    let customersReset = 0;
    let financialAccountsReset = 0;

    if (resetOpeningBalances) {
      const sharedAwareScope = orgOrStationScope(orgId, stationId, isMultiStationOrg);

      if (isMultiStationOrg) {
        skippedOrgScoped.push('shared customers.prepaid_balance (station_id IS NULL)');
        skippedOrgScoped.push('shared financial_accounts.opening_balance (station_id IS NULL)');
      }

      nozzlesReset = await countOrUpdate(
        tx,
        dryRun,
        'nozzles',
        sql`current_reading = 0, updated_at = now()`,
        sql`organization_id = ${orgId}::uuid AND station_id = ${stationId}::uuid AND current_reading <> 0`,
      );
      customersReset = await countOrUpdate(
        tx,
        dryRun,
        'customers',
        sql`prepaid_balance = 0, updated_at = now()`,
        sql`(${sharedAwareScope}) AND prepaid_balance <> 0`,
      );
      financialAccountsReset = await countOrUpdate(
        tx,
        dryRun,
        'financial_accounts',
        sql`opening_balance = 0, opening_date = NULL, updated_at = now()`,
        sql`(${sharedAwareScope}) AND (opening_balance <> 0 OR opening_date IS NOT NULL)`,
      );
    }

    // 6. Record a post-wipe audit event so the reset itself is traceable in-DB.
    let auditEventId: string | null = null;
    if (!dryRun) {
      auditEventId = crypto.randomUUID();
      const deletedTotal = Object.values(tableCounts).reduce((sum, n) => sum + n, 0);
      const payload = JSON.stringify({
        stationCode: station.code,
        deletedTotal,
        fuelPricesKept,
        resetOpeningBalances,
        resetDocumentSequences,
        isMultiStationOrg,
        skippedOrgScoped,
        resetColumns: {
          nozzles: nozzlesReset,
          customers: customersReset,
          financialAccounts: financialAccountsReset,
          documentSequences: documentSequencesReset,
        },
      });
      const metadata = JSON.stringify(options.actorLabel ? { actorLabel: options.actorLabel } : {});
      await tx.execute(sql`
        INSERT INTO events (
          event_id,
          event_type,
          organization_id,
          station_id,
          aggregate_type,
          aggregate_id,
          occurred_at,
          payload,
          metadata
        ) VALUES (
          ${auditEventId}::uuid,
          'STATION_TRANSACTIONAL_DATA_RESET',
          ${orgId}::uuid,
          ${stationId}::uuid,
          'station',
          ${stationId}::uuid,
          now(),
          ${payload}::jsonb,
          ${metadata}::jsonb
        )
      `);
    }

    return {
      station: {
        id: station.id,
        organizationId: orgId,
        name: station.name,
        code: station.code,
      },
      organizationStationCount,
      isMultiStationOrg,
      dryRun,
      resetDocumentSequences,
      resetOpeningBalances,
      tableCounts,
      fuelPricesKept,
      resetColumns: {
        nozzles: nozzlesReset,
        customers: customersReset,
        financialAccounts: financialAccountsReset,
        documentSequences: documentSequencesReset,
      },
      skippedOrgScoped,
      auditEventId,
    };
  });
}
