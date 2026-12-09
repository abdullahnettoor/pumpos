import { sql } from 'drizzle-orm';
import type { DbClient } from '@pump/db';
import type {
  StockStatementDailyMovementSource,
  StockStatementMovementAggSource,
  StockStatementProductSource,
  StockStatementReasonSource,
  StockStatementReportQuery,
  StockStatementReportReader,
  StockStatementReportSource,
} from '@pump/core';

function toArray<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Reads the Stock Statement (period) report (R03, #737) in ONE SQL round-trip.
 *
 * Uses `business_days` for station/org scoping on `stock_movements` and
 * `stock_variances`, and checks `tanks` to scope Fuel products to the station.
 */
export class DrizzleStockStatementReportReader implements StockStatementReportReader {
  constructor(private readonly db: DbClient) {}

  async read(query: StockStatementReportQuery): Promise<StockStatementReportSource> {
    const rows = (await this.db.execute(sql`
      WITH period_days AS (
        SELECT bd.business_date AS "businessDate", bd.status AS status
        FROM business_days bd
        WHERE bd.organization_id = ${query.organizationId}
          AND bd.station_id = ${query.stationId}
          AND bd.business_date >= ${query.from}
          AND bd.business_date <= ${query.to}
        ORDER BY bd.business_date
      ),
      station_tank_products AS (
        SELECT DISTINCT t.product_id AS "productId"
        FROM tanks t
        WHERE t.organization_id = ${query.organizationId}
          AND t.station_id = ${query.stationId}
          AND t.status = 'ACTIVE'
      ),
      tracked_products AS (
        SELECT
          p.id,
          p.name,
          p.code,
          p.product_type AS "productType",
          p.inventory_type AS "inventoryType",
          p.category,
          p.unit,
          COALESCE(p.cost_basis, 0)::float8 AS "costBasis",
          CASE WHEN p.reorder_level IS NULL THEN NULL ELSE p.reorder_level::float8 END AS "reorderLevel",
          p.variance_tolerance_pct::float8 AS "varianceTolerancePct",
          EXISTS (
            SELECT 1 FROM station_tank_products stp WHERE stp."productId" = p.id
          ) AS "hasTankAtStation"
        FROM products p
        WHERE p.organization_id = ${query.organizationId}
          AND p.is_active = true
          AND p.stock_tracked = true
          AND p.inventory_type <> 'NONE'
      ),
      movement_aggs AS (
        SELECT
          sm.product_id AS "productId",
          COALESCE(SUM(sm.quantity) FILTER (WHERE bd.business_date < ${query.from}), 0)::float8 AS opening,
          COALESCE(SUM(sm.quantity) FILTER (
            WHERE bd.business_date >= ${query.from}
              AND bd.business_date <= ${query.to}
              AND sm.movement_type IN ('Purchase', 'Decantation')
          ), 0)::float8 AS "inQty",
          COALESCE(-SUM(sm.quantity) FILTER (
            WHERE bd.business_date >= ${query.from}
              AND bd.business_date <= ${query.to}
              AND sm.movement_type = 'Sale'
          ), 0)::float8 AS "outQty",
          COALESCE(SUM(sm.quantity) FILTER (
            WHERE bd.business_date >= ${query.from}
              AND bd.business_date <= ${query.to}
              AND sm.movement_type NOT IN ('Purchase', 'Decantation', 'Sale', 'Variance')
          ), 0)::float8 AS "adjustedQty",
          COALESCE(SUM(sm.quantity) FILTER (
            WHERE bd.business_date >= ${query.from}
              AND bd.business_date <= ${query.to}
              AND sm.movement_type = 'Variance'
          ), 0)::float8 AS "varianceQty"
        FROM stock_movements sm
        INNER JOIN business_days bd ON bd.id = sm.business_day_id
        WHERE bd.organization_id = ${query.organizationId}
          AND bd.station_id = ${query.stationId}
          AND bd.business_date <= ${query.to}
        GROUP BY sm.product_id
      ),
      daily_movements AS (
        SELECT
          sm.product_id AS "productId",
          bd.business_date AS "businessDate",
          COALESCE(-SUM(sm.quantity) FILTER (WHERE sm.movement_type = 'Sale'), 0)::float8 AS "salesQty",
          COALESCE(SUM(sm.quantity) FILTER (WHERE sm.movement_type = 'Variance'), 0)::float8 AS "varianceQty"
        FROM stock_movements sm
        INNER JOIN business_days bd ON bd.id = sm.business_day_id
        WHERE bd.organization_id = ${query.organizationId}
          AND bd.station_id = ${query.stationId}
          AND bd.business_date >= ${query.from}
          AND bd.business_date <= ${query.to}
        GROUP BY sm.product_id, bd.business_date
      ),
      latest_reasons AS (
        SELECT DISTINCT ON (sv.product_id)
          sv.product_id AS "productId",
          sv.reason AS reason
        FROM stock_variances sv
        INNER JOIN business_days bd ON bd.id = sv.business_day_id
        WHERE sv.organization_id = ${query.organizationId}
          AND sv.station_id = ${query.stationId}
          AND bd.organization_id = ${query.organizationId}
          AND bd.station_id = ${query.stationId}
          AND bd.business_date >= ${query.from}
          AND bd.business_date <= ${query.to}
          AND sv.reason IS NOT NULL
        ORDER BY sv.product_id, bd.business_date DESC, sv.created_at DESC
      )
      SELECT
        COALESCE((SELECT json_agg(d) FROM period_days d), '[]'::json) AS days,
        COALESCE((SELECT json_agg(p) FROM tracked_products p), '[]'::json) AS products,
        COALESCE((SELECT json_agg(m) FROM movement_aggs m), '[]'::json) AS movement_aggs,
        COALESCE((SELECT json_agg(dm) FROM daily_movements dm), '[]'::json) AS daily_movements,
        COALESCE((SELECT json_agg(r) FROM latest_reasons r), '[]'::json) AS reasons
    `)) as unknown as Array<Record<string, unknown>>;

    const row = rows[0] ?? {};
    return {
      days: toArray<{ businessDate: string; status: string }>(row.days),
      products: toArray<StockStatementProductSource>(row.products),
      movementAggs: toArray<StockStatementMovementAggSource>(row.movement_aggs),
      dailyMovements: toArray<StockStatementDailyMovementSource>(row.daily_movements),
      reasons: toArray<StockStatementReasonSource>(row.reasons),
    };
  }
}
