import { sql } from 'drizzle-orm';
import {
  dssrDaySales,
  dssrNetVolume,
  dssrNetVolumeOfRecord,
  dssrProductSalesValue,
  jsonbArray,
  uuidOrNull,
} from '../dssr-snapshot-sql.js';
import type { DbClient } from '@pump/db';
import {
  insightsClosedDaysCte,
  insightsRangeCtes,
  insightsSealedDaysCte,
} from './insights-range.js';
import type {
  InsightsProductBreakdownSourceRow,
  InsightsRangeQuery,
  InsightsSalesReader,
  InsightsSalesSource,
  InsightsTemplateRow,
} from '@pump/core';
import { num } from '@pump/shared';
import { shiftSummaryNetVolumeSql } from '../shift-summary-sql.js';

/**
 * Reads the Insights sales block's aggregates in ONE statement.
 *
 * Default = sealed data only (DSSR snapshots of CLOSED Business Days and their
 * Shift Summaries). When `includeDrafts` is true, non-closed (OPEN) Business
 * Days with DSSR snapshots are included and flagged with `draft = true`.
 *
 * The statement is a fixed set of CTEs whatever the range (7 days or 365 days),
 * aggregating in Postgres (`->>` for scalars, `jsonb_to_recordset` for product
 * arrays) so the Worker only maps a bounded result.
 *
 * Tenancy: every table is reached through `organization_id` + `station_id`
 * predicates (Shift Summaries through their Shift; products through
 * `organization_id`). Indexes used:
 * `business_days_org_station_date_uniq`, `dssr_snapshots_org_station_date_idx`,
 * `shifts_business_day_idx`, `shift_summaries_shift_idx`, `products` primary key.
 */
export class DrizzleInsightsSalesReader implements InsightsSalesReader {
  constructor(private readonly db: DbClient) {}

  async read(q: InsightsRangeQuery): Promise<InsightsSalesSource> {
    const org = q.organizationId;
    const st = q.stationId;
    const includeDrafts = Boolean(q.includeDrafts);
    const isFiltered = Boolean(q.productId || q.category);

    const pnlCategoryExpr = sql`UPPER(COALESCE(NULLIF(p."productType", ''), CASE WHEN p.kind = 'fuel' THEN 'FUEL' END, NULLIF(pr.product_type, ''), 'OTHER'))`;
    const pnlProductFilter = q.productId ? sql`AND p."productId" = ${q.productId}` : sql``;
    const pnlCategoryFilter = q.category ? sql`AND ${pnlCategoryExpr} = ${q.category}` : sql``;

    const fuelProductFilter = q.productId ? sql`AND f."productId" = ${q.productId}` : sql``;
    const fuelCategoryFilter = q.category && q.category !== 'FUEL' ? sql`AND false` : sql``;

    const dayRowsCte = isFiltered
      ? sql`day_rows AS (
        SELECT
          sd.date,
          sd.current_period,
          sd.draft,
          COALESCE(SUM(pi.revenue), 0) AS sales,
          COALESCE(SUM(pi.revenue) FILTER (WHERE pi.kind = 'merchandise'), 0) AS other_sales,
          COALESCE(SUM(pi.quantity) FILTER (WHERE pi.kind = 'fuel'), 0) AS volume
        FROM sealed_days sd
        LEFT JOIN pnl_items pi
          ON pi.date = sd.date AND pi.current_period = sd.current_period
        GROUP BY sd.date, sd.current_period, sd.draft
      )`
      : sql`day_rows AS (
        SELECT date, current_period, draft, sales, other_sales, volume
        FROM sealed_days
      )`;

    const rows = await this.db.execute(sql`
      WITH ${insightsRangeCtes(org, st, q)},
      ${insightsSealedDaysCte(
        org,
        st,
        sql`${dssrDaySales('ds.snapshot_data')} AS sales,
          ${dssrProductSalesValue('ds.snapshot_data')} AS other_sales,
          ${dssrNetVolume('ds.snapshot_data')} AS volume,
          ${jsonbArray(sql`ds.snapshot_data -> 'fuel' -> 'byProduct'`)} AS fuel_by_product,
          ${jsonbArray(sql`ds.snapshot_data -> 'pnl' -> 'byProduct'`)} AS pnl_by_product`,
        includeDrafts,
      )},
      pnl_items AS (
        SELECT
          sd.date,
          sd.current_period,
          sd.draft,
          NULLIF(p."productId", '') AS "productId",
          COALESCE(NULLIF(p.code, ''), NULLIF(pr.code, ''), '') AS "productCode",
          COALESCE(NULLIF(p.name, ''), NULLIF(pr.name, ''), 'Unknown') AS name,
          COALESCE(NULLIF(p.kind, ''), CASE WHEN pr.product_type = 'FUEL' THEN 'fuel' ELSE 'merchandise' END) AS kind,
          ${pnlCategoryExpr} AS category,
          COALESCE(NULLIF(pr.unit, ''), CASE WHEN p.kind = 'fuel' THEN 'L' ELSE 'unit' END) AS unit,
          COALESCE(p.quantity, 0) AS quantity,
          COALESCE(p.revenue, 0) AS revenue
        FROM sealed_days sd
        CROSS JOIN LATERAL jsonb_to_recordset(sd.pnl_by_product) AS p(
          "productId" text, name text, code text, kind text, "productType" text,
          quantity numeric, revenue numeric)
        LEFT JOIN products pr
          ON pr.id = ${uuidOrNull('p."productId"')} AND pr.organization_id = ${org}
        WHERE true
          ${pnlProductFilter}
          ${pnlCategoryFilter}
      ),
      ${dayRowsCte},
      fuel_mix AS (
        SELECT
          COALESCE(NULLIF(f."productCode", ''), f."productName", 'Unknown') AS "productCode",
          COALESCE(NULLIF(f.unit, ''), 'L') AS unit,
          SUM(${dssrNetVolumeOfRecord('f')}) AS quantity
        FROM sealed_days sd,
          jsonb_to_recordset(sd.fuel_by_product) AS f(
            "productId" text, "productCode" text, "productName" text, unit text,
            "netVolume" numeric, "grossVolume" numeric, "testingVolume" numeric)
        WHERE sd.current_period
          ${fuelProductFilter}
          ${fuelCategoryFilter}
        GROUP BY 1, 2
      ),
      top_other AS (
        -- Best seller by REVENUE: units are not comparable across products (1 L vs a 5 L can).
        SELECT name, SUM(quantity) AS quantity, SUM(revenue) AS revenue
        FROM pnl_items
        WHERE current_period AND kind = 'merchandise'
        GROUP BY "productId", name
        ORDER BY SUM(revenue) DESC, name
        LIMIT 1
      ),
      product_breakdown AS (
        SELECT
          "productId",
          MAX("productCode") AS "productCode",
          MAX(name) AS name,
          MAX(kind) AS kind,
          MAX(category) AS category,
          MAX(unit) AS unit,
          COALESCE(SUM(revenue) FILTER (WHERE current_period), 0) AS revenue,
          COALESCE(SUM(revenue) FILTER (WHERE NOT current_period), 0) AS "previousRevenue",
          COALESCE(SUM(quantity) FILTER (WHERE current_period), 0) AS quantity,
          COALESCE(SUM(quantity) FILTER (WHERE NOT current_period), 0) AS "previousQuantity"
        FROM pnl_items
        GROUP BY "productId", CASE WHEN "productId" IS NULL THEN name ELSE '' END
      ),
      ${insightsClosedDaysCte(org, st, includeDrafts)},
      templates AS (
        SELECT
          s.shift_template_id AS "templateId",
          COALESCE(t.name, 'Custom') AS name,
          COUNT(*)::int AS shifts,
          SUM(COALESCE((ss.snapshot_data ->> 'totalFuelSalesValue')::numeric, 0)) AS "totalSales",
          SUM(${shiftSummaryNetVolumeSql('ss.snapshot_data')}) AS "totalVolume",
          SUM(COALESCE((ss.snapshot_data ->> 'cashVariance')::numeric, 0)) AS "totalCashVariance",
          MIN(t.start_time) AS start_time
        FROM closed_days cd
        JOIN shifts s
          ON s.business_day_id = cd.id AND s.organization_id = ${org} AND s.station_id = ${st}
         AND s.status IN ('CLOSED', 'LOCKED')
        JOIN shift_summaries ss ON ss.shift_id = s.id
        LEFT JOIN shift_templates t ON t.id = s.shift_template_id
        GROUP BY s.shift_template_id, t.name
      )
      SELECT
        (SELECT row_to_json(bounds) FROM bounds) AS bounds,
        COALESCE((SELECT json_agg(json_build_object(
          'date', date, 'sales', sales, 'volume', volume, 'draft', draft) ORDER BY date)
          FROM day_rows WHERE current_period), '[]'::json) AS days,
        COALESCE((SELECT json_agg(json_build_object(
          'date', date, 'sales', sales, 'volume', volume, 'draft', draft) ORDER BY date)
          FROM day_rows WHERE NOT current_period), '[]'::json) AS previous_days,
        COALESCE((SELECT json_build_object(
          'sales', COALESCE(SUM(sales), 0),
          'otherSales', COALESCE(SUM(other_sales), 0),
          'volume', COALESCE(SUM(volume), 0),
          'closedDays', COUNT(*) FILTER (WHERE NOT draft),
          'draftDays', COUNT(*) FILTER (WHERE draft))
          FROM day_rows WHERE NOT current_period),
          '{"sales":0,"otherSales":0,"volume":0,"closedDays":0,"draftDays":0}'::json) AS previous,
        COALESCE((SELECT json_agg(fuel_mix) FROM fuel_mix), '[]'::json) AS fuel_volumes,
        COALESCE((SELECT SUM(other_sales) FROM day_rows WHERE current_period), 0) AS other_total,
        (SELECT row_to_json(top_other) FROM top_other) AS top_other,
        COALESCE((SELECT json_agg(row_to_json(product_breakdown) ORDER BY revenue DESC, name)
          FROM product_breakdown), '[]'::json) AS product_breakdown,
        COALESCE((SELECT json_agg(row_to_json(templates) ORDER BY start_time NULLS LAST, name)
          FROM templates), '[]'::json) AS templates
    `);

    const row = (rows as unknown as Record<string, any>[])[0] ?? {};
    const bounds = row.bounds as Record<string, string> | null;

    const mapDay = (d: any) => ({
      date: String(d.date),
      sales: num(d.sales),
      volume: num(d.volume),
      ...(d.draft ? { draft: true } : {}),
    });

    return {
      range: bounds ? { from: bounds.from, to: bounds.to } : null,
      previousRange: bounds ? { from: bounds.previousFrom, to: bounds.previousTo } : null,
      days: ((row.days ?? []) as any[]).map(mapDay),
      previousDays: ((row.previous_days ?? []) as any[]).map(mapDay),
      previous: {
        sales: num(row.previous?.sales),
        closedDays: num(row.previous?.closedDays),
        otherSales: num(row.previous?.otherSales),
        ...(row.previous?.volume !== undefined ? { volume: num(row.previous.volume) } : {}),
        ...(row.previous?.draftDays !== undefined
          ? { draftDays: num(row.previous.draftDays) }
          : {}),
      },
      fuelVolumes: ((row.fuel_volumes ?? []) as any[]).map((p) => ({
        productCode: String(p.productCode),
        unit: String(p.unit),
        quantity: num(p.quantity),
      })),
      other: {
        total: num(row.other_total),
        top: row.top_other
          ? {
              name: String(row.top_other.name),
              quantity: num(row.top_other.quantity),
              revenue: num(row.top_other.revenue),
            }
          : null,
      },
      productBreakdown: ((row.product_breakdown ?? []) as any[]).map(
        (p): InsightsProductBreakdownSourceRow => ({
          productId: p.productId ?? null,
          productCode: String(p.productCode ?? ''),
          name: String(p.name ?? 'Unknown'),
          kind: p.kind === 'fuel' ? 'fuel' : 'merchandise',
          category: p.category ?? null,
          unit: String(p.unit ?? (p.kind === 'fuel' ? 'L' : 'unit')),
          revenue: num(p.revenue),
          previousRevenue: num(p.previousRevenue),
          quantity: num(p.quantity),
          previousQuantity: num(p.previousQuantity),
        }),
      ),
      templates: ((row.templates ?? []) as any[]).map((t): InsightsTemplateRow => ({
        templateId: t.templateId ?? null,
        name: String(t.name),
        shifts: num(t.shifts),
        totalSales: num(t.totalSales),
        totalVolume: num(t.totalVolume),
        totalCashVariance: num(t.totalCashVariance),
      })),
    };
  }
}
