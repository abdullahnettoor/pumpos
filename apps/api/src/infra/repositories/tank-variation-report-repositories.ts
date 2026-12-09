import { sql } from 'drizzle-orm';
import type { DbClient } from '@pump/db';
import { num, varianceReasonSchema } from '@pump/shared';
import type {
  TankVariationDayMovementSource,
  TankVariationReportQuery,
  TankVariationReportReader,
  TankVariationReportSource,
  TankVariationTankSource,
} from '@pump/core';

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Reads Fuel Tank Stock & Variation Register source data in ONE aggregate SQL
 * statement (#736).
 *
 * - Business days in `[from, to]` come from `business_days` (both CLOSED and
 *   OPEN; open days are tagged so the report marks them as a preview).
 * - Opening stock before `from` and daily receipts/sales/adjustments come from
 *   `stock_movements` joined to `business_days` (anchored by `business_day_id`).
 * - Daily closing dips, reasons, and notes come from the latest
 *   `stock_variances` row per `(business_day_id, tank_id)`.
 * - Tenancy: every table (`business_days`, `tanks`, `products`,
 *   `stock_movements`, `stock_variances`) is scoped to `organization_id` (and
 *   `station_id` where present).
 */
export class DrizzleTankVariationReportReader implements TankVariationReportReader {
  constructor(private readonly db: DbClient) {}

  async read(query: TankVariationReportQuery): Promise<TankVariationReportSource> {
    const { organizationId: org, stationId, from, to, tankId, productId } = query;

    const rows = await this.db.execute(sql`
      WITH days AS (
        SELECT bd.id, bd.business_date, bd.status
        FROM business_days bd
        WHERE bd.organization_id = ${org}
          AND bd.station_id = ${stationId}
          AND bd.business_date BETWEEN ${from} AND ${to}
      ),
      tank_movements_range AS (
        SELECT
          bd.business_date AS "businessDate",
          bd.status AS "dayStatus",
          sm.tank_id AS "tankId",
          COALESCE(SUM(sm.quantity) FILTER (WHERE sm.movement_type IN ('Purchase', 'Decantation')), 0) AS receipts,
          COUNT(*) FILTER (WHERE sm.movement_type IN ('Purchase', 'Decantation') AND sm.quantity > 0)::int AS loads,
          COALESCE(-SUM(sm.quantity) FILTER (WHERE sm.movement_type = 'Sale'), 0) AS sales,
          COALESCE(SUM(sm.quantity) FILTER (WHERE sm.movement_type NOT IN ('Purchase', 'Decantation', 'Sale', 'Variance')), 0) AS adjusted
        FROM stock_movements sm
        JOIN days bd ON bd.id = sm.business_day_id
        WHERE sm.organization_id = ${org}
          AND sm.station_id = ${stationId}
          AND sm.tank_id IS NOT NULL
        GROUP BY bd.business_date, bd.status, sm.tank_id
      ),
      latest_dips AS (
        SELECT DISTINCT ON (bd.business_date, sv.tank_id)
          bd.business_date AS "businessDate",
          bd.status AS "dayStatus",
          sv.tank_id AS "tankId",
          sv.actual_quantity AS "dipClosing",
          sv.reason,
          sv.note
        FROM stock_variances sv
        JOIN days bd ON bd.id = sv.business_day_id
        WHERE sv.organization_id = ${org}
          AND sv.station_id = ${stationId}
          AND sv.tank_id IS NOT NULL
        ORDER BY bd.business_date, sv.tank_id, sv.created_at DESC
      ),
      opening_before AS (
        SELECT
          sm.tank_id AS "tankId",
          COALESCE(SUM(sm.quantity), 0) AS opening
        FROM stock_movements sm
        JOIN business_days bd ON bd.id = sm.business_day_id
        WHERE sm.organization_id = ${org}
          AND sm.station_id = ${stationId}
          AND sm.tank_id IS NOT NULL
          AND bd.organization_id = ${org}
          AND bd.station_id = ${stationId}
          AND bd.business_date < ${from}
        GROUP BY sm.tank_id
      ),
      tank_activity AS (
        SELECT "tankId" FROM tank_movements_range
        UNION
        SELECT "tankId" FROM latest_dips
      ),
      all_station_tanks AS (
        SELECT
          t.id,
          t.name,
          t.capacity,
          t.product_id AS "productId",
          p.name AS "productName",
          COALESCE(p.code, p.name) AS "productCode",
          p.unit,
          p.cost_basis AS "costPrice",
          p.variance_tolerance_pct AS "varianceTolerancePct"
        FROM tanks t
        JOIN products p ON p.id = t.product_id AND p.organization_id = ${org}
        WHERE t.organization_id = ${org}
          AND t.station_id = ${stationId}
          AND (t.status = 'ACTIVE' OR t.id IN (SELECT "tankId" FROM tank_activity))
      ),
      filtered_tanks AS (
        SELECT
          t.id AS "tankId",
          t.name AS "tankName",
          t."productId",
          t."productName",
          t."productCode",
          t.capacity,
          t.unit,
          t."costPrice",
          t."varianceTolerancePct",
          COALESCE(ob.opening, 0) AS "openingBeforeRange"
        FROM all_station_tanks t
        LEFT JOIN opening_before ob ON ob."tankId" = t.id
        WHERE (${tankId ?? null}::uuid IS NULL OR t.id = ${tankId ?? null}::uuid)
          AND (${productId ?? null}::uuid IS NULL OR t."productId" = ${productId ?? null}::uuid)
      ),
      combined_movements AS (
        SELECT
          COALESCE(tm."businessDate", ld."businessDate") AS "businessDate",
          COALESCE(tm."dayStatus", ld."dayStatus") AS "dayStatus",
          COALESCE(tm."tankId", ld."tankId") AS "tankId",
          COALESCE(tm.receipts, 0) AS receipts,
          COALESCE(tm.loads, 0) AS loads,
          COALESCE(tm.sales, 0) AS sales,
          COALESCE(tm.adjusted, 0) AS adjusted,
          ld."dipClosing" AS "dipClosing",
          ld.reason,
          ld.note
        FROM tank_movements_range tm
        FULL OUTER JOIN latest_dips ld
          ON ld."businessDate" = tm."businessDate" AND ld."tankId" = tm."tankId"
        WHERE COALESCE(tm."tankId", ld."tankId") IN (SELECT "tankId" FROM filtered_tanks)
      )
      SELECT
        COALESCE(
          (SELECT json_agg(json_build_object('businessDate', d.business_date, 'status', d.status) ORDER BY d.business_date) FROM days d),
          '[]'::json
        ) AS days,
        COALESCE(
          (SELECT json_agg(row_to_json(ft) ORDER BY ft."tankName") FROM filtered_tanks ft),
          '[]'::json
        ) AS tanks,
        COALESCE(
          (SELECT json_agg(row_to_json(cm) ORDER BY cm."businessDate", cm."tankId") FROM combined_movements cm),
          '[]'::json
        ) AS movements,
        COALESCE(
          (SELECT json_agg(json_build_object('id', t.id, 'name', t.name, 'productId', t."productId", 'productName', t."productName", 'productCode', t."productCode") ORDER BY t.name) FROM all_station_tanks t),
          '[]'::json
        ) AS filter_tanks,
        COALESCE(
          (SELECT json_agg(DISTINCT jsonb_build_object('id', t."productId", 'name', t."productName", 'code', t."productCode")) FROM all_station_tanks t),
          '[]'::json
        ) AS filter_fuels
    `);

    const raw = rows[0] ?? {};

    const asArray = (value: unknown): Record<string, unknown>[] => {
      if (!Array.isArray(value)) return [];
      return value.filter(
        (item): item is Record<string, unknown> =>
          typeof item === 'object' && item !== null && !Array.isArray(item),
      );
    };

    const days = asArray(raw.days).map((d) => ({
      businessDate: String(d.businessDate),
      status: String(d.status),
    }));

    const tanks: TankVariationTankSource[] = asArray(raw.tanks).map((t) => ({
      tankId: String(t.tankId),
      tankName: String(t.tankName),
      productId: String(t.productId),
      productName: String(t.productName),
      productCode: String(t.productCode),
      capacity: num(t.capacity),
      unit: typeof t.unit === 'string' && t.unit ? t.unit : 'L',
      costPrice: numOrNull(t.costPrice),
      varianceTolerancePct: numOrNull(t.varianceTolerancePct),
      openingBeforeRange: num(t.openingBeforeRange),
    }));

    const movements: TankVariationDayMovementSource[] = asArray(raw.movements).map((m) => {
      const parsedReason = m.reason ? varianceReasonSchema.safeParse(m.reason) : null;
      return {
        businessDate: String(m.businessDate),
        dayStatus: String(m.dayStatus),
        tankId: String(m.tankId),
        receipts: num(m.receipts),
        loads: num(m.loads),
        sales: num(m.sales),
        adjusted: num(m.adjusted),
        dipClosing: numOrNull(m.dipClosing),
        reason: parsedReason?.success ? parsedReason.data : null,
        note: typeof m.note === 'string' ? m.note : null,
      };
    });

    return {
      days,
      tanks,
      movements,
      filterOptions: {
        tanks: asArray(raw.filter_tanks).map((t) => ({
          id: String(t.id),
          name: String(t.name),
          productId: String(t.productId),
          productName: String(t.productName),
          productCode: String(t.productCode),
        })),
        fuels: asArray(raw.filter_fuels).map((f) => ({
          id: String(f.id),
          name: String(f.name),
          code: String(f.code),
        })),
      },
    };
  }
}
