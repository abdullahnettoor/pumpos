import { sql } from 'drizzle-orm';
import type { DbClient } from '@pump/db';
import {
  INSIGHTS_ATTENDANT_LIMIT,
  type InsightsAttendantVarianceReader,
  type InsightsAttendantVarianceRow,
  type InsightsCreditHealthAgingRow,
  type InsightsCreditHealthDailyCollectedRow,
  type InsightsCreditHealthDailyCreditRow,
  type InsightsCreditHealthReader,
  type InsightsCreditHealthSource,
  type InsightsExpenseCategorySourceRow,
  type InsightsExpenseDailyRow,
  type InsightsExpensePreviousDailyRow,
  type InsightsExpensesReader,
  type InsightsExpensesSource,
  type InsightsMarginDayRow,
  type InsightsMarginProductSourceRow,
  type InsightsMarginReader,
  type InsightsMarginSource,
  type InsightsRangeQuery,
  type InsightsStockLossReader,
  type InsightsStockLossRow,
} from '@pump/core';
import {
  CASH_VARIANCE_MODEL_TWO_LEVEL,
  num,
  QUANTITY_EPSILON,
  VARIANCE_EPSILON,
} from '@pump/shared';
import { onCustomerLedger } from '../customer-ledger-sql.js';
import {
  dssrCreditTotal,
  dssrDaySales,
  dssrNetVolumeOfRecord,
  jsonbArray,
  uuidOrNull,
} from '../dssr-snapshot-sql.js';
import {
  businessDayStatusPredicate,
  insightsClosedDaysCte,
  insightsRangeCtes,
  insightsSealedDaysCte,
} from './insights-range.js';

/**
 * The three Insights blocks of part 2 (#402). Each reader is ONE statement:
 * a fixed set of CTEs on top of the shared range window (`insightsRangeCtes`,
 * so every block covers the same period as the sales block), aggregating in
 * Postgres and handing the Worker a bounded result (at most
 * `INSIGHTS_ATTENDANT_LIMIT` Attendants, one row per tank, one summary row).
 *
 * Tenancy: every table is reached through `organization_id` + `station_id`
 * predicates (Shift Summaries and Business-Day-keyed rows through their
 * tenant-scoped Business Day / Shift).
 */

/**
 * Cash variance by Attendant, from the Drawers of closed Shift Summaries.
 *
 * Only two-level snapshots (`cashVarianceModel >= 2`) have an attendant level:
 * before #287 the single cash variance already included the attendant
 * shortage, so there is nothing to attribute and those Shifts are skipped
 * rather than guessed at. A Drawer's variance is summed per (Attendant, Shift)
 * first, and that Shift figure is classified short / over / balanced by the
 * shared balanced rule (`VARIANCE_EPSILON`, i.e. `isBalancedVariance`), so the
 * counts agree with the Drawer reconciliation. The office count variance is a
 * different level and is never read here.
 *
 * Indexes: `business_days_org_station_date_uniq`, `shifts_business_day_idx`,
 * `shift_summaries_shift_idx`, `users` primary key.
 */
export class DrizzleInsightsAttendantVarianceReader implements InsightsAttendantVarianceReader {
  constructor(private readonly db: DbClient) {}

  async read(q: InsightsRangeQuery): Promise<InsightsAttendantVarianceRow[]> {
    const org = q.organizationId;
    const st = q.stationId;

    const rows = await this.db.execute(sql`
      WITH ${insightsRangeCtes(org, st, q)},
      ${insightsClosedDaysCte(org, st, Boolean(q.includeDrafts))},
      drawers AS (
        SELECT s.id AS shift_id, ${uuidOrNull('d."attendantId"')} AS attendant_id,
               d."attendantName" AS snapshot_name, d.variance
        FROM closed_days cd
        JOIN shifts s
          ON s.business_day_id = cd.id AND s.organization_id = ${org} AND s.station_id = ${st}
         AND s.status IN ('CLOSED', 'LOCKED')
        JOIN shift_summaries ss ON ss.shift_id = s.id
        CROSS JOIN LATERAL jsonb_to_recordset(
          CASE WHEN COALESCE((ss.snapshot_data ->> 'cashVarianceModel')::numeric, 0) >= ${CASH_VARIANCE_MODEL_TWO_LEVEL}
               THEN ${jsonbArray(sql`ss.snapshot_data -> 'drawers'`)}
               ELSE '[]'::jsonb END
        ) AS d("attendantId" text, "attendantName" text, variance numeric)
        WHERE d.variance IS NOT NULL
      ),
      per_shift AS (
        SELECT attendant_id, shift_id, MAX(snapshot_name) AS snapshot_name,
               ROUND(SUM(variance), 2) AS variance
        FROM drawers
        WHERE attendant_id IS NOT NULL
        GROUP BY attendant_id, shift_id
      ),
      per_attendant AS (
        SELECT attendant_id, MAX(snapshot_name) AS snapshot_name,
               COUNT(*)::int AS shifts,
               COUNT(*) FILTER (WHERE variance < 0 AND ABS(variance) >= ${VARIANCE_EPSILON})::int AS "shortShifts",
               COUNT(*) FILTER (WHERE variance > 0 AND ABS(variance) >= ${VARIANCE_EPSILON})::int AS "overShifts",
               SUM(variance) AS "netVariance"
        FROM per_shift
        GROUP BY attendant_id
      )
      SELECT pa.attendant_id AS "attendantId",
             COALESCE(NULLIF(u.full_name, ''), NULLIF(pa.snapshot_name, ''), 'Unknown') AS name,
             pa.shifts, pa."shortShifts", pa."overShifts", pa."netVariance"
      FROM per_attendant pa
      LEFT JOIN users u ON u.id = pa.attendant_id AND u.organization_id = ${org}
      ORDER BY ABS(pa."netVariance") DESC, name
      LIMIT ${INSIGHTS_ATTENDANT_LIMIT}
    `);

    return (rows as unknown as Record<string, unknown>[]).map((r) => ({
      attendantId: String(r.attendantId),
      name: String(r.name),
      shifts: num(r.shifts),
      shortShifts: num(r.shortShifts),
      overShifts: num(r.overShifts),
      netVariance: num(r.netVariance),
    }));
  }
}

/**
 * Stock loss per tank, from the SEALED DSSR snapshots of the range's closed
 * Business Days: each snapshot's `fuelStockVariance` rows (Tank Dip actual
 * minus book, plus the tank, product and cost per litre frozen at close), beside
 * the litres each tank sold (the net volume its Nozzles metered, from the same
 * snapshots).
 *
 * Sourcing from the snapshot, not from `stock_variances`, is what makes the
 * figure the DSSR's own: the block's total equals the sum of the days' DSSR
 * stock variances (and /inventory/variances), dips taken while a Shift was open
 * included, and the rupee value cannot move after the day closed (it is
 * variance x the unit cost frozen in the snapshot, never the live
 * `products.cost_basis`). A row whose snapshot predates the frozen cost leaves
 * the tank's value null rather than guessing; one whose snapshot predates the
 * frozen tank id is matched by tank name when that name is unique at the Station.
 *
 * Every active tank is listed (zero litres and zero dips when nothing was
 * recorded), plus any inactive tank that has a dip or sales in the range.
 *
 * Indexes: `business_days_org_station_date_uniq`,
 * `dssr_snapshots_org_station_date_idx`, primary keys of nozzles / tanks /
 * products. No `stock_variances` read at all.
 */
export class DrizzleInsightsStockLossReader implements InsightsStockLossReader {
  constructor(private readonly db: DbClient) {}

  async read(q: InsightsRangeQuery): Promise<InsightsStockLossRow[]> {
    const org = q.organizationId;
    const st = q.stationId;

    const rows = await this.db.execute(sql`
      WITH ${insightsRangeCtes(org, st, q)},
      ${insightsClosedDaysCte(org, st, Boolean(q.includeDrafts))},
      tank_names AS (
        SELECT t.name, (array_agg(t.id))[1] AS id
        FROM tanks t
        WHERE t.organization_id = ${org} AND t.station_id = ${st}
        GROUP BY t.name
        HAVING COUNT(*) = 1
      ),
      dip_rows AS (
        SELECT COALESCE(${uuidOrNull('v."tankId"')}, tn.id) AS tank_id,
               v."varianceQuantity" AS variance,
               NULLIF(v."unitCost", 0) AS unit_cost
        FROM closed_days cd
        JOIN dssr_snapshots ds
          ON ds.organization_id = ${org} AND ds.station_id = ${st}
         AND ds.business_date = cd.business_date
        CROSS JOIN LATERAL jsonb_to_recordset(
          ${jsonbArray(sql`ds.snapshot_data -> 'fuelStockVariance'`)}
        ) AS v("tankId" text, "tankName" text, "varianceQuantity" numeric, "unitCost" numeric)
        LEFT JOIN tank_names tn ON tn.name = v."tankName"
        WHERE v."varianceQuantity" IS NOT NULL
      ),
      dips AS (
        SELECT tank_id,
               SUM(variance) AS variance,
               COUNT(*)::int AS dips,
               -- A balanced dip (isBalancedQuantity, #556) needs no cost to value it.
               CASE WHEN COUNT(*) FILTER (WHERE ABS(variance) >= ${QUANTITY_EPSILON} AND unit_cost IS NULL) > 0 THEN NULL
                    ELSE SUM(variance * COALESCE(unit_cost, 0)) END AS worth
        FROM dip_rows
        WHERE tank_id IS NOT NULL
        GROUP BY tank_id
      ),
      sold AS (
        SELECT n.tank_id, SUM(${dssrNetVolumeOfRecord('f')}) AS litres
        FROM closed_days cd
        JOIN dssr_snapshots ds
          ON ds.organization_id = ${org} AND ds.station_id = ${st}
         AND ds.business_date = cd.business_date
        CROSS JOIN LATERAL jsonb_to_recordset(
          ${jsonbArray(sql`ds.snapshot_data -> 'fuel' -> 'nozzles'`)}
        ) AS f("nozzleId" text, "netVolume" numeric, "grossVolume" numeric, "testingVolume" numeric)
        JOIN nozzles n
          ON n.id = ${uuidOrNull('f."nozzleId"')} AND n.organization_id = ${org} AND n.station_id = ${st}
        GROUP BY n.tank_id
      )
      SELECT t.id AS "tankId", t.name AS "tankName", p.code AS "productCode",
             p.variance_tolerance_pct AS "varianceTolerancePct",
             COALESCE(dips.variance, 0) AS "varianceLitres",
             COALESCE(sold.litres, 0) AS "soldLitres",
             COALESCE(dips.dips, 0) AS dips,
             CASE WHEN dips.tank_id IS NULL THEN 0 ELSE dips.worth END AS "valueAtCost"
      FROM tanks t
      JOIN products p ON p.id = t.product_id AND p.organization_id = ${org}
      LEFT JOIN dips ON dips.tank_id = t.id
      LEFT JOIN sold ON sold.tank_id = t.id
      WHERE t.organization_id = ${org} AND t.station_id = ${st}
        AND (t.status = 'ACTIVE' OR dips.tank_id IS NOT NULL OR sold.tank_id IS NOT NULL)
      ORDER BY COALESCE(dips.variance, 0), t.name
    `);

    return (rows as unknown as Record<string, unknown>[]).map((r) => ({
      tankId: String(r.tankId),
      tankName: String(r.tankName),
      productCode: String(r.productCode),
      varianceLitres: num(r.varianceLitres),
      soldLitres: num(r.soldLitres),
      dips: num(r.dips),
      valueAtCost: r.valueAtCost === null ? null : num(r.valueAtCost),
      varianceTolerancePct: r.varianceTolerancePct == null ? null : num(r.varianceTolerancePct),
    }));
  }
}

/**
 * Credit health. The two halves have different anchors (ADR 0005):
 *
 * - Credit Sales are forecourt records, placed by Business Date: the day's
 *   sealed DSSR snapshot (`credit.total`) for each CLOSED day of the range, and
 *   the same days' fuel + product sales for the credit share.
 * - Collections are Office Records, placed by Entry Date: `collections` rows
 *   whose station-timezone `entry_date` is in the range, whatever Business Day
 *   (or none) was running, and whatever method or terminal took them.
 *
 * Indexes: `business_days_org_station_date_uniq`,
 * `dssr_snapshots_org_station_date_idx`, `collections_org_station_entry_date_idx`.
 */
export class DrizzleInsightsCreditHealthReader implements InsightsCreditHealthReader {
  constructor(private readonly db: DbClient) {}

  async read(q: InsightsRangeQuery): Promise<InsightsCreditHealthSource> {
    const org = q.organizationId;
    const st = q.stationId;
    const includeDrafts = Boolean(q.includeDrafts);
    const statusPredicate = businessDayStatusPredicate(includeDrafts);

    const result = await this.db.execute(sql`
      WITH ${insightsRangeCtes(org, st, q)},
      ${insightsSealedDaysCte(
        org,
        st,
        sql`${dssrCreditTotal('ds.snapshot_data')} AS credit,
               ${dssrDaySales('ds.snapshot_data')} AS sales`,
        includeDrafts,
      )},
      collected_daily AS (
        SELECT c.entry_date AS date, SUM(c.amount) AS total
        FROM bounds b
        JOIN collections c
          ON c.organization_id = ${org} AND c.station_id = ${st}
         AND c.entry_date BETWEEN b."from" AND b."to"
        GROUP BY c.entry_date
      ),
      previous_collected AS (
        SELECT COALESCE(SUM(c.amount), 0) AS total
        FROM bounds b
        JOIN collections c
          ON c.organization_id = ${org} AND c.station_id = ${st}
         AND c.entry_date BETWEEN b."previousFrom" AND b."previousTo"
      ),
      checkpoints AS (
        SELECT DISTINCT
          to_char(
            b."from"::date + ROUND(
              i * (b."to"::date - b."from"::date)::numeric
                / GREATEST(LEAST(b."to"::date - b."from"::date, 11), 1)
            )::int,
            'YYYY-MM-DD'
          ) AS as_of
        FROM bounds b
        CROSS JOIN generate_series(0, LEAST(b."to"::date - b."from"::date, 11)) AS i
      ),
      ledger_debits AS (
        SELECT ct.id, ct.customer_id, bd.business_date AS date, ct.created_at, ct.amount AS signed,
          SUM(ct.amount) OVER (
            PARTITION BY ct.customer_id ORDER BY bd.business_date, ct.created_at, ct.id
            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
          ) AS cum_debit
        FROM bounds b
        JOIN business_days bd
          ON bd.organization_id = ${org} AND bd.station_id = ${st}
         AND bd.business_date <= b."to"
         AND ${statusPredicate}
        JOIN customer_transactions ct ON ct.business_day_id = bd.id
        JOIN customers cu ON cu.id = ct.customer_id AND cu.organization_id = ${org}
        WHERE ${onCustomerLedger('ct')} AND ct.amount > 0
      ),
      credit_collections AS (
        SELECT co.customer_id, co.entry_date AS date, co.amount AS credit_amount
        FROM bounds b
        JOIN collections co
          ON co.organization_id = ${org} AND co.station_id = ${st}
         AND co.entry_date <= b."to"
        JOIN customers cu ON cu.id = co.customer_id AND cu.organization_id = ${org}
      ),
      credit_adjustments AS (
        SELECT ct.customer_id, bd.business_date AS date, -ct.amount AS credit_amount
        FROM bounds b
        JOIN business_days bd
          ON bd.organization_id = ${org} AND bd.station_id = ${st}
         AND bd.business_date <= b."to"
         AND ${statusPredicate}
        JOIN customer_transactions ct ON ct.business_day_id = bd.id
        JOIN customers cu ON cu.id = ct.customer_id AND cu.organization_id = ${org}
        WHERE ${onCustomerLedger('ct')} AND ct.amount < 0
      ),
      ledger_credits AS (
        SELECT customer_id, date, credit_amount FROM credit_collections
        UNION ALL
        SELECT customer_id, date, credit_amount FROM credit_adjustments
      ),
      credit_at_cp AS (
        SELECT cp.as_of, lc.customer_id, SUM(lc.credit_amount) AS total
        FROM checkpoints cp
        JOIN ledger_credits lc ON lc.date <= cp.as_of
        GROUP BY cp.as_of, lc.customer_id
      ),
      open_at_cp AS (
        SELECT
          cp.as_of,
          GREATEST(0, cp.as_of::date - ld.date::date) AS age,
          LEAST(ld.signed, GREATEST(0, ld.cum_debit - COALESCE(cc.total, 0))) AS open_amount
        FROM checkpoints cp
        JOIN ledger_debits ld ON ld.date <= cp.as_of
        LEFT JOIN credit_at_cp cc ON cc.as_of = cp.as_of AND cc.customer_id = ld.customer_id
      ),
      aging_over_time AS (
        SELECT
          cp.as_of AS "asOf",
          COALESCE(SUM(o.open_amount), 0) AS total,
          COALESCE(SUM(o.open_amount) FILTER (WHERE o.age <= 30), 0) AS "bucket0To30",
          COALESCE(SUM(o.open_amount) FILTER (WHERE o.age > 30 AND o.age <= 60), 0) AS "bucket31To60",
          COALESCE(SUM(o.open_amount) FILTER (WHERE o.age > 60 AND o.age <= 90), 0) AS "bucket61To90",
          COALESCE(SUM(o.open_amount) FILTER (WHERE o.age > 90), 0) AS "bucket90Plus"
        FROM checkpoints cp
        LEFT JOIN open_at_cp o ON o.as_of = cp.as_of
        GROUP BY cp.as_of
        ORDER BY cp.as_of
      )
      SELECT
        (SELECT row_to_json(bounds) FROM bounds) AS bounds,
        COALESCE((SELECT json_build_object(
          'creditGiven', COALESCE(SUM(credit), 0),
          'sales', COALESCE(SUM(sales), 0),
          'closedDays', COUNT(*) FILTER (WHERE NOT draft),
          'draftDays', COUNT(*) FILTER (WHERE draft))
          FROM sealed_days WHERE current_period),
          '{"creditGiven":0,"sales":0,"closedDays":0,"draftDays":0}'::json) AS current,
        COALESCE((SELECT json_build_object(
          'creditGiven', COALESCE(SUM(credit), 0),
          'closedDays', COUNT(*) FILTER (WHERE NOT draft),
          'draftDays', COUNT(*) FILTER (WHERE draft))
          FROM sealed_days WHERE NOT current_period),
          '{"creditGiven":0,"closedDays":0,"draftDays":0}'::json) AS previous,
        COALESCE((SELECT SUM(total) FROM collected_daily), 0) AS collected,
        COALESCE((SELECT total FROM previous_collected), 0) AS previous_collected,
        COALESCE((SELECT json_agg(json_build_object('date', date, 'creditGiven', credit) ORDER BY date)
          FROM sealed_days WHERE current_period), '[]'::json) AS daily_credit,
        COALESCE((SELECT json_agg(json_build_object('date', date, 'collected', total) ORDER BY date)
          FROM collected_daily), '[]'::json) AS daily_collected,
        COALESCE((SELECT json_agg(row_to_json(aging_over_time) ORDER BY "asOf")
          FROM aging_over_time), '[]'::json) AS aging_over_time
    `);

    const row = (result as unknown as Record<string, any>[])[0] ?? {};
    const bounds = row.bounds as Record<string, string> | null;
    return {
      range: bounds ? { from: bounds.from, to: bounds.to } : null,
      previousRange: bounds ? { from: bounds.previousFrom, to: bounds.previousTo } : null,
      closedDays: num(row.current?.closedDays),
      draftDays: num(row.current?.draftDays),
      creditGiven: num(row.current?.creditGiven),
      sales: num(row.current?.sales),
      collected: num(row.collected),
      previous: {
        creditGiven: num(row.previous?.creditGiven),
        collected: num(row.previous_collected),
        closedDays: num(row.previous?.closedDays),
        draftDays: num(row.previous?.draftDays),
      },
      dailyCredit: ((row.daily_credit ?? []) as any[]).map(
        (d): InsightsCreditHealthDailyCreditRow => ({
          date: String(d.date),
          creditGiven: num(d.creditGiven),
        }),
      ),
      dailyCollected: ((row.daily_collected ?? []) as any[]).map(
        (d): InsightsCreditHealthDailyCollectedRow => ({
          date: String(d.date),
          collected: num(d.collected),
        }),
      ),
      agingOverTime: ((row.aging_over_time ?? []) as any[]).map(
        (a): InsightsCreditHealthAgingRow => ({
          asOf: String(a.asOf),
          total: num(a.total),
          bucket0To30: num(a.bucket0To30),
          bucket31To60: num(a.bucket31To60),
          bucket61To90: num(a.bucket61To90),
          bucket90Plus: num(a.bucket90Plus),
        }),
      ),
    };
  }
}

/**
 * Owner-only gross margin reader (part 3, #831).
 *
 * Reads sealed DSSR `pnl` totals and `pnl.byProduct` across current and
 * comparison periods in ONE SQL statement. Draft (OPEN) days are included
 * only when `includeDrafts=true`.
 *
 * Tenancy: `organization_id` + `station_id` via `insightsRangeCtes` /
 * `insightsSealedDaysCte`; `products` join scoped by `organization_id`.
 * Indexes: `business_days_org_station_date_uniq`,
 * `dssr_snapshots_org_station_date_idx`, `products` primary key.
 */
export class DrizzleInsightsMarginReader implements InsightsMarginReader {
  constructor(private readonly db: DbClient) {}

  async read(q: InsightsRangeQuery): Promise<InsightsMarginSource> {
    const org = q.organizationId;
    const st = q.stationId;
    const includeDrafts = Boolean(q.includeDrafts);

    const rows = await this.db.execute(sql`
      WITH ${insightsRangeCtes(org, st, q)},
      ${insightsSealedDaysCte(
        org,
        st,
        sql`COALESCE((ds.snapshot_data -> 'pnl' ->> 'revenue')::numeric, 0) AS revenue,
          COALESCE((ds.snapshot_data -> 'pnl' ->> 'cogs')::numeric, 0) AS cogs,
          COALESCE((ds.snapshot_data -> 'pnl' ->> 'grossMargin')::numeric,
                   COALESCE((ds.snapshot_data -> 'pnl' ->> 'revenue')::numeric, 0)
                   - COALESCE((ds.snapshot_data -> 'pnl' ->> 'cogs')::numeric, 0)) AS gross_margin,
          ${jsonbArray(sql`ds.snapshot_data -> 'pnl' -> 'byProduct'`)} AS pnl_by_product`,
        includeDrafts,
      )},
      pnl_items AS (
        SELECT
          sd.current_period,
          NULLIF(p."productId", '') AS "productId",
          COALESCE(NULLIF(p.code, ''), NULLIF(pr.code, ''), '') AS "productCode",
          COALESCE(NULLIF(p.name, ''), NULLIF(pr.name, ''), 'Unknown') AS name,
          COALESCE(NULLIF(p.kind, ''), CASE WHEN pr.product_type = 'FUEL' THEN 'fuel' ELSE 'merchandise' END) AS kind,
          UPPER(COALESCE(NULLIF(p."productType", ''), CASE WHEN p.kind = 'fuel' THEN 'FUEL' END, NULLIF(pr.product_type, ''), 'OTHER')) AS category,
          COALESCE(p.revenue, 0) AS revenue,
          COALESCE(p.cogs, 0) AS cogs,
          COALESCE(p.margin, COALESCE(p.revenue, 0) - COALESCE(p.cogs, 0)) AS margin
        FROM sealed_days sd
        CROSS JOIN LATERAL jsonb_to_recordset(sd.pnl_by_product) AS p(
          "productId" text, name text, code text, kind text, "productType" text,
          revenue numeric, cogs numeric, margin numeric)
        LEFT JOIN products pr
          ON pr.id = ${uuidOrNull('p."productId"')} AND pr.organization_id = ${org}
      ),
      by_product AS (
        SELECT
          "productId",
          MAX("productCode") AS "productCode",
          MAX(name) AS name,
          MAX(kind) AS kind,
          MAX(category) AS category,
          COALESCE(SUM(revenue) FILTER (WHERE current_period), 0) AS revenue,
          COALESCE(SUM(cogs) FILTER (WHERE current_period), 0) AS cogs,
          COALESCE(SUM(margin) FILTER (WHERE current_period), 0) AS "grossMargin",
          COALESCE(SUM(margin) FILTER (WHERE NOT current_period), 0) AS "previousGrossMargin"
        FROM pnl_items
        GROUP BY "productId", CASE WHEN "productId" IS NULL THEN name ELSE '' END
      )
      SELECT
        (SELECT row_to_json(bounds) FROM bounds) AS bounds,
        COALESCE((SELECT json_agg(json_build_object(
          'date', date, 'revenue', revenue, 'cogs', cogs, 'grossMargin', gross_margin, 'draft', draft) ORDER BY date)
          FROM sealed_days WHERE current_period), '[]'::json) AS days,
        COALESCE((SELECT json_agg(json_build_object(
          'date', date, 'revenue', revenue, 'cogs', cogs, 'grossMargin', gross_margin, 'draft', draft) ORDER BY date)
          FROM sealed_days WHERE NOT current_period), '[]'::json) AS previous_days,
        COALESCE((SELECT json_build_object(
          'revenue', COALESCE(SUM(revenue), 0),
          'cogs', COALESCE(SUM(cogs), 0),
          'grossMargin', COALESCE(SUM(gross_margin), 0),
          'closedDays', COUNT(*) FILTER (WHERE NOT draft),
          'draftDays', COUNT(*) FILTER (WHERE draft))
          FROM sealed_days WHERE NOT current_period),
          '{"revenue":0,"cogs":0,"grossMargin":0,"closedDays":0,"draftDays":0}'::json) AS previous,
        COALESCE((SELECT json_agg(row_to_json(by_product) ORDER BY "grossMargin" DESC, name)
          FROM by_product), '[]'::json) AS by_product
    `);

    const row = (rows as unknown as Record<string, any>[])[0] ?? {};
    const bounds = row.bounds as Record<string, string> | null;
    const mapDay = (d: any): InsightsMarginDayRow => ({
      date: String(d.date),
      revenue: num(d.revenue),
      cogs: num(d.cogs),
      grossMargin: num(d.grossMargin),
      ...(d.draft ? { draft: true } : {}),
    });

    return {
      range: bounds ? { from: bounds.from, to: bounds.to } : null,
      previousRange: bounds ? { from: bounds.previousFrom, to: bounds.previousTo } : null,
      days: ((row.days ?? []) as any[]).map(mapDay),
      previousDays: ((row.previous_days ?? []) as any[]).map(mapDay),
      previous: {
        revenue: num(row.previous?.revenue),
        cogs: num(row.previous?.cogs),
        grossMargin: num(row.previous?.grossMargin),
        closedDays: num(row.previous?.closedDays),
        ...(row.previous?.draftDays !== undefined
          ? { draftDays: num(row.previous.draftDays) }
          : {}),
      },
      byProduct: ((row.by_product ?? []) as any[]).map((p): InsightsMarginProductSourceRow => ({
        productId: p.productId ?? null,
        productCode: String(p.productCode ?? ''),
        name: String(p.name ?? 'Unknown'),
        kind: p.kind === 'fuel' ? 'fuel' : 'merchandise',
        category: p.category ?? null,
        revenue: num(p.revenue),
        cogs: num(p.cogs),
        grossMargin: num(p.grossMargin),
        previousGrossMargin: num(p.previousGrossMargin),
      })),
    };
  }
}

/**
 * Expenses by category & expense ratio reader (part 3, #831).
 *
 * Expenses are Office Records anchored ONLY by `entry_date` (ADR 0005),
 * filtering out `status = 'VOIDED'` (matching `expense-report-repositories.ts`
 * and `profit-loss-report-repositories.ts`). Sales for the expense ratio come
 * from sealed DSSR snapshots of closed Business Days (or draft days when
 * `includeDrafts=true`).
 *
 * Tenancy: `organization_id` + `station_id` on `expenses`, `business_days`,
 * `dssr_snapshots`; `organization_id` on `expense_categories`.
 * Indexes: `expenses_org_station_entry_date_idx`,
 * `business_days_org_station_date_uniq`, `dssr_snapshots_org_station_date_idx`.
 */
export class DrizzleInsightsExpensesReader implements InsightsExpensesReader {
  constructor(private readonly db: DbClient) {}

  async read(q: InsightsRangeQuery): Promise<InsightsExpensesSource> {
    const org = q.organizationId;
    const st = q.stationId;
    const includeDrafts = Boolean(q.includeDrafts);

    const rows = await this.db.execute(sql`
      WITH ${insightsRangeCtes(org, st, q)},
      ${insightsSealedDaysCte(org, st, sql`${dssrDaySales('ds.snapshot_data')} AS sales`, includeDrafts)},
      expense_rows AS (
        SELECT
          p.current_period,
          e.entry_date AS date,
          e.category_id::text AS category_id,
          COALESCE(NULLIF(ec.name, ''), 'General') AS category_name,
          COALESCE(NULLIF(ec.kind, ''), NULLIF(ec.nature, ''), 'INDIRECT') AS kind,
          e.amount
        FROM bounds b
        CROSS JOIN LATERAL (
          VALUES (true, b."from", b."to"), (false, b."previousFrom", b."previousTo")
        ) AS p(current_period, p_from, p_to)
        JOIN expenses e
          ON e.organization_id = ${org} AND e.station_id = ${st}
         AND e.status <> 'VOIDED'
         AND e.entry_date BETWEEN p.p_from AND p.p_to
        LEFT JOIN expense_categories ec
          ON ec.id = e.category_id AND ec.organization_id = ${org}
      ),
      daily_by_cat AS (
        SELECT date, category_id, SUM(amount) AS total
        FROM expense_rows
        WHERE current_period
        GROUP BY date, category_id
      ),
      daily_totals AS (
        SELECT date, SUM(total) AS total, json_object_agg(category_id, total) AS "byCategory"
        FROM daily_by_cat
        GROUP BY date
      ),
      previous_daily AS (
        SELECT date, SUM(amount) AS total
        FROM expense_rows
        WHERE NOT current_period
        GROUP BY date
      ),
      by_category AS (
        SELECT
          category_id AS "categoryId",
          MAX(category_name) AS "categoryName",
          MAX(kind) AS kind,
          COALESCE(SUM(amount) FILTER (WHERE current_period), 0) AS total,
          COALESCE(SUM(amount) FILTER (WHERE NOT current_period), 0) AS "previousTotal"
        FROM expense_rows
        GROUP BY category_id
      )
      SELECT
        (SELECT row_to_json(bounds) FROM bounds) AS bounds,
        COALESCE((SELECT json_build_object(
          'sales', COALESCE(SUM(sales), 0),
          'closedDays', COUNT(*) FILTER (WHERE NOT draft),
          'draftDays', COUNT(*) FILTER (WHERE draft))
          FROM sealed_days WHERE current_period),
          '{"sales":0,"closedDays":0,"draftDays":0}'::json) AS current,
        COALESCE((SELECT json_build_object(
          'sales', COALESCE(SUM(sales), 0),
          'closedDays', COUNT(*) FILTER (WHERE NOT draft),
          'draftDays', COUNT(*) FILTER (WHERE draft))
          FROM sealed_days WHERE NOT current_period),
          '{"sales":0,"closedDays":0,"draftDays":0}'::json) AS previous,
        COALESCE((SELECT json_agg(row_to_json(daily_totals) ORDER BY date)
          FROM daily_totals), '[]'::json) AS daily,
        COALESCE((SELECT json_agg(row_to_json(previous_daily) ORDER BY date)
          FROM previous_daily), '[]'::json) AS previous_daily,
        COALESCE((SELECT json_agg(row_to_json(by_category) ORDER BY total DESC, "categoryName")
          FROM by_category), '[]'::json) AS by_category
    `);

    const row = (rows as unknown as Record<string, any>[])[0] ?? {};
    const bounds = row.bounds as Record<string, string> | null;

    return {
      range: bounds ? { from: bounds.from, to: bounds.to } : null,
      previousRange: bounds ? { from: bounds.previousFrom, to: bounds.previousTo } : null,
      closedDays: num(row.current?.closedDays),
      previousClosedDays: num(row.previous?.closedDays),
      draftDays: num(row.current?.draftDays),
      previousDraftDays: num(row.previous?.draftDays),
      totalSales: num(row.current?.sales),
      previousTotalSales: num(row.previous?.sales),
      daily: ((row.daily ?? []) as any[]).map((d): InsightsExpenseDailyRow => {
        const byCategory: Record<string, number> = {};
        if (d.byCategory && typeof d.byCategory === 'object') {
          for (const [k, v] of Object.entries(d.byCategory)) {
            byCategory[k] = num(v);
          }
        }
        return { date: String(d.date), total: num(d.total), byCategory };
      }),
      previousDaily: ((row.previous_daily ?? []) as any[]).map(
        (d): InsightsExpensePreviousDailyRow => ({
          date: String(d.date),
          total: num(d.total),
        }),
      ),
      byCategory: ((row.by_category ?? []) as any[]).map((c): InsightsExpenseCategorySourceRow => ({
        categoryId: c.categoryId ?? null,
        categoryName: String(c.categoryName ?? 'General'),
        kind: c.kind ?? null,
        total: num(c.total),
        previousTotal: num(c.previousTotal),
      })),
    };
  }
}
