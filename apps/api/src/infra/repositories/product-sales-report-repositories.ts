import { sql } from 'drizzle-orm';
import type { DbClient } from '@pump/db';
import { FUEL_CATEGORY, UNCATEGORISED, categoryKey, num, type TaxCategory } from '@pump/shared';
import type {
  ProductSalesFuelReadingSourceRow,
  ProductSalesItemSourceRow,
  ProductSalesReportQuery,
  ProductSalesReportReader,
  ProductSalesReportSource,
} from '@pump/core';
import { jsonbArray, uuidOrNull } from '../dssr-snapshot-sql.js';
import { shiftSequenceSql } from '../shift-sequence-sql.js';

const TAX_CATEGORIES = new Set<TaxCategory>(['FUEL_VAT', 'GST', 'EXEMPT', 'NON_TAXABLE']);
function asTaxCategory(v: unknown): TaxCategory {
  return typeof v === 'string' && TAX_CATEGORIES.has(v as TaxCategory)
    ? (v as TaxCategory)
    : 'NON_TAXABLE';
}

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Reads Product-wise Sales source data in ONE aggregate SQL statement (#735).
 *
 * - Fuel lines come from `shift_summaries.snapshot_data -> 'readings'` for
 *   closed Shifts (covering both CLOSED and OPEN Business Days; open days are
 *   tagged so the report prints them as a preview).
 * - Product lines come from non-fuel `sale_items` (`sa.sale_type <> 'Fuel'`
 *   and `p.product_type <> 'FUEL'`), pre-grouped per day/shift/attendant/product/rate
 *   in SQL so high-volume POS days stay bounded in Worker memory.
 * - Previous-period totals (`[previousFrom, previousTo]`) are summed directly in
 *   SQL under the active filters so no previous-period rows leave Postgres.
 *
 * Tenancy: every table (`business_days`, `shifts`, `nozzles`, `dispenser_units`,
 * `products`, `attendant_handovers`, `users`, `shift_templates`) is scoped to
 * `organization_id` (and `station_id` where present).
 */
export class DrizzleProductSalesReportReader implements ProductSalesReportReader {
  constructor(private readonly db: DbClient) {}

  async read(query: ProductSalesReportQuery): Promise<ProductSalesReportSource> {
    const {
      organizationId: org,
      stationId,
      from,
      to,
      previousFrom,
      previousTo,
      category,
      productId,
      shiftId,
      nozzleId,
      attendantId,
    } = query;

    const catKey = category ? categoryKey(category) : null;
    const isFuelCat = catKey === categoryKey(FUEL_CATEGORY);
    const isUncat = catKey === categoryKey(UNCATEGORISED);

    const fuelMatchesCategory = catKey === null || isFuelCat ? sql`TRUE` : sql`FALSE`;
    const itemMatchesCategory =
      catKey === null
        ? sql`TRUE`
        : isFuelCat
          ? sql`FALSE`
          : isUncat
            ? sql`(p.category IS NULL OR btrim(p.category) = '' OR lower(btrim(p.category)) = 'fuel')`
            : sql`lower(btrim(COALESCE(p.category, ''))) = ${catKey}`;

    const fuelFilterSql = sql`
      ${fuelMatchesCategory}
      AND (${productId ?? null}::uuid IS NULL OR r_product_id = ${productId ?? null}::uuid)
      AND (${shiftId ?? null}::uuid IS NULL OR shift_id = ${shiftId ?? null}::uuid)
      AND (${nozzleId ?? null}::uuid IS NULL OR r_nozzle_id = ${nozzleId ?? null}::uuid)
      AND (${attendantId ?? null}::uuid IS NULL OR attendant_id = ${attendantId ?? null}::uuid)
    `;

    const itemFilterSql = sql`
      ${itemMatchesCategory}
      AND (${nozzleId ?? null}::uuid IS NULL)
      AND (${productId ?? null}::uuid IS NULL OR si.product_id = ${productId ?? null}::uuid)
      AND (${shiftId ?? null}::uuid IS NULL OR sa.shift_id = ${shiftId ?? null}::uuid)
      AND (${attendantId ?? null}::uuid IS NULL OR sa.attendant_id = ${attendantId ?? null}::uuid)
    `;

    const rows = await this.db.execute(sql`
      WITH days AS (
        SELECT bd.id, bd.business_date, bd.status
        FROM business_days bd
        WHERE bd.organization_id = ${org}
          AND bd.station_id = ${stationId}
          AND bd.business_date BETWEEN ${previousFrom} AND ${to}
      ),
      closed_shifts AS (
        SELECT
          s.id AS shift_id,
          s.business_day_id,
          d.business_date,
          d.status AS day_status,
          ${shiftSequenceSql('s')} AS shift_sequence,
          t.name AS template_name,
          ss.snapshot_data
        FROM shifts s
        JOIN days d ON d.id = s.business_day_id
        JOIN shift_summaries ss ON ss.shift_id = s.id
        LEFT JOIN shift_templates t
          ON t.id = s.shift_template_id AND t.organization_id = ${org}
        WHERE s.organization_id = ${org}
          AND s.station_id = ${stationId}
          AND s.status IN ('CLOSED', 'LOCKED')
      ),
      du_attendants AS (
        SELECT DISTINCT ON (src.shift_id, src.du_id)
          src.shift_id,
          src.du_id,
          src.user_id AS attendant_id,
          u.full_name AS attendant_name
        FROM (
          SELECT ah.shift_id, ah.du_id, ah.user_id, 1 AS prio, ah.created_at, ah.id
          FROM attendant_handovers ah
          JOIN closed_shifts cs ON cs.shift_id = ah.shift_id
          WHERE ah.organization_id = ${org} AND ah.station_id = ${stationId}
          UNION ALL
          SELECT ssa.shift_id, ssa.du_id, ssa.user_id, 2 AS prio, ssa.assigned_at AS created_at, ssa.id
          FROM shift_staff_assignments ssa
          JOIN closed_shifts cs ON cs.shift_id = ssa.shift_id
        ) src
        LEFT JOIN users u ON u.id = src.user_id AND u.organization_id = ${org}
        ORDER BY src.shift_id, src.du_id, src.prio ASC, src.created_at DESC, src.id DESC
      ),
      raw_readings AS (
        SELECT
          cs.business_date,
          cs.day_status,
          cs.shift_id,
          cs.shift_sequence,
          cs.template_name AS shift_template_name,
          nz.id AS r_nozzle_id,
          COALESCE(nz.name, 'Unknown') AS nozzle_name,
          nz.du_id,
          COALESCE(du.name, 'Unknown') AS du_name,
          p.id AS r_product_id,
          COALESCE(p.name, 'Unknown') AS product_name,
          COALESCE(p.code, '') AS product_code,
          COALESCE(p.unit, 'L') AS product_unit,
          COALESCE(p.tax_category, 'FUEL_VAT') AS tax_category,
          CASE
            WHEN btrim(COALESCE(p.tax_config ->> 'vat_rate', '')) ~ '^-?[0-9]+([.][0-9]+)?$'
              THEN (btrim(p.tax_config ->> 'vat_rate'))::numeric
            ELSE NULL
          END AS vat_rate,
          da.attendant_id,
          da.attendant_name,
          COALESCE(r."openingReading", 0) AS opening_reading,
          COALESCE(r."closingReading", r."openingReading", 0) AS closing_reading,
          LEAST(
            GREATEST(COALESCE(r."testingVolume", 0), 0),
            GREATEST(COALESCE(r."grossVolume", r."volumeSold", 0), 0)
          ) AS testing_volume,
          COALESCE(
            r."netVolume",
            GREATEST(
              0,
              COALESCE(r."grossVolume", r."volumeSold", 0)
                - LEAST(
                  GREATEST(COALESCE(r."grossVolume", r."volumeSold", 0), 0),
                  GREATEST(COALESCE(r."testingVolume", 0), 0)
                )
            )
          ) AS net_volume,
          COALESCE(r."unitPrice", 0) AS unit_price,
          COALESCE(
            r."salesValue",
            COALESCE(
              r."netVolume",
              GREATEST(
                0,
                COALESCE(r."grossVolume", r."volumeSold", 0)
                  - LEAST(
                    GREATEST(COALESCE(r."grossVolume", r."volumeSold", 0), 0),
                    GREATEST(COALESCE(r."testingVolume", 0), 0)
                  )
              )
            ) * COALESCE(r."unitPrice", 0)
          ) AS sales_value
        FROM closed_shifts cs
        CROSS JOIN LATERAL jsonb_to_recordset(${jsonbArray(sql`cs.snapshot_data -> 'readings'`)}) AS r(
          "nozzleId" text,
          "productId" text,
          "openingReading" numeric,
          "closingReading" numeric,
          "volumeSold" numeric,
          "grossVolume" numeric,
          "testingVolume" numeric,
          "netVolume" numeric,
          "unitPrice" numeric,
          "salesValue" numeric
        )
        JOIN nozzles nz
          ON nz.id = ${uuidOrNull('r."nozzleId"')}
         AND nz.organization_id = ${org}
         AND nz.station_id = ${stationId}
        LEFT JOIN dispenser_units du
          ON du.id = nz.du_id
         AND du.organization_id = ${org}
         AND du.station_id = ${stationId}
        JOIN products p
          ON p.id = COALESCE(${uuidOrNull('r."productId"')}, nz.product_id)
         AND p.organization_id = ${org}
        LEFT JOIN du_attendants da
          ON da.shift_id = cs.shift_id AND da.du_id = nz.du_id
      ),
      filtered_readings AS (
        SELECT *
        FROM raw_readings
        WHERE business_date >= ${from}
          AND ${fuelFilterSql}
      ),
      filtered_items AS (
        SELECT
          d.business_date,
          d.status AS day_status,
          sa.shift_id,
          sa.attendant_id,
          si.product_id,
          p.name AS product_name,
          COALESCE(p.code, '') AS product_code,
          p.product_type,
          p.category AS product_category,
          COALESCE(p.unit, 'Nos') AS unit,
          si.unit_price,
          SUM(si.quantity) AS qty,
          SUM(COALESCE(si.taxable_amount, si.line_total)) AS taxable,
          SUM(COALESCE(si.cgst, 0)) AS cgst,
          SUM(COALESCE(si.sgst, 0)) AS sgst,
          SUM(COALESCE(si.igst, 0)) AS igst,
          SUM(COALESCE(si.cess, 0)) AS cess,
          SUM(COALESCE(si.vat, 0)) AS vat,
          SUM(si.line_total) AS total
        FROM days d
        JOIN sales sa ON sa.business_day_id = d.id AND sa.sale_type <> 'Fuel'
        JOIN shifts s
          ON s.id = sa.shift_id
         AND s.organization_id = ${org}
         AND s.station_id = ${stationId}
        JOIN sale_items si ON si.sale_id = sa.id
        JOIN products p
          ON p.id = si.product_id
         AND p.organization_id = ${org}
         AND p.product_type <> 'FUEL'
        WHERE d.business_date >= ${from}
          AND ${itemFilterSql}
        GROUP BY
          d.business_date, d.status, sa.shift_id, sa.attendant_id,
          si.product_id, p.name, p.code, p.product_type, p.category, p.unit, si.unit_price
      ),
      prev_fuel AS (
        SELECT
          COALESCE(SUM(net_volume), 0) AS fuel_l,
          COALESCE(SUM(sales_value), 0) AS fuel_value
        FROM raw_readings
        WHERE business_date BETWEEN ${previousFrom} AND ${previousTo}
          AND ${shiftId ?? null}::uuid IS NULL
          AND ${fuelFilterSql}
      ),
      prev_items AS (
        SELECT COALESCE(SUM(si.line_total), 0) AS product_value
        FROM days d
        JOIN sales sa ON sa.business_day_id = d.id AND sa.sale_type <> 'Fuel'
        JOIN shifts s
          ON s.id = sa.shift_id
         AND s.organization_id = ${org}
         AND s.station_id = ${stationId}
        JOIN sale_items si ON si.sale_id = sa.id
        JOIN products p
          ON p.id = si.product_id
         AND p.organization_id = ${org}
         AND p.product_type <> 'FUEL'
        WHERE d.business_date BETWEEN ${previousFrom} AND ${previousTo}
          AND ${shiftId ?? null}::uuid IS NULL
          AND ${itemFilterSql}
      ),
      opt_products AS (
        SELECT DISTINCT id, name, product_type, category FROM (
          SELECT p.id, p.name, p.product_type, p.category
          FROM raw_readings rr
          JOIN products p ON p.id = rr.r_product_id AND p.organization_id = ${org}
          WHERE rr.business_date >= ${from}
          UNION
          SELECT p.id, p.name, p.product_type, p.category
          FROM days d
          JOIN sales sa ON sa.business_day_id = d.id AND sa.sale_type <> 'Fuel'
          JOIN sale_items si ON si.sale_id = sa.id
          JOIN products p
            ON p.id = si.product_id AND p.organization_id = ${org} AND p.product_type <> 'FUEL'
          WHERE d.business_date >= ${from}
        ) prod_u
      ),
      opt_nozzles AS (
        SELECT DISTINCT rr.r_nozzle_id AS id, rr.nozzle_name AS name, rr.du_name AS "duName", rr.r_product_id AS "productId"
        FROM raw_readings rr
        WHERE rr.business_date >= ${from}
      ),
      opt_attendants AS (
        SELECT DISTINCT id, name FROM (
          SELECT rr.attendant_id AS id, COALESCE(rr.attendant_name, 'Unknown') AS name
          FROM raw_readings rr
          WHERE rr.business_date >= ${from} AND rr.attendant_id IS NOT NULL
          UNION
          SELECT sa.attendant_id AS id, COALESCE(u.full_name, 'Unknown') AS name
          FROM days d
          JOIN sales sa ON sa.business_day_id = d.id AND sa.sale_type <> 'Fuel'
          LEFT JOIN users u ON u.id = sa.attendant_id AND u.organization_id = ${org}
          WHERE d.business_date >= ${from} AND sa.attendant_id IS NOT NULL
        ) att_u
      ),
      opt_shifts AS (
        SELECT
          cs.shift_id AS id,
          cs.business_date,
          cs.shift_sequence,
          cs.template_name
        FROM closed_shifts cs
        WHERE cs.business_date >= ${from}
        UNION
        SELECT
          s.id,
          d.business_date,
          ${shiftSequenceSql('s')} AS shift_sequence,
          t.name AS template_name
        FROM days d
        JOIN shifts s
          ON s.business_day_id = d.id
         AND s.organization_id = ${org}
         AND s.station_id = ${stationId}
        LEFT JOIN shift_templates t
          ON t.id = s.shift_template_id AND t.organization_id = ${org}
        WHERE d.business_date >= ${from}
          AND s.status = 'OPEN'
          AND EXISTS (
            SELECT 1
            FROM sales sa
            WHERE sa.business_day_id = d.id
              AND sa.shift_id = s.id
              AND sa.sale_type <> 'Fuel'
          )
      )
      SELECT
        COALESCE((
          SELECT json_agg(json_build_object('businessDate', d.business_date, 'status', d.status) ORDER BY d.business_date)
          FROM days d WHERE d.business_date >= ${from}
        ), '[]'::json) AS days,
        COALESCE((
          SELECT json_agg(json_build_object(
            'businessDate', fr.business_date,
            'dayStatus', fr.day_status,
            'shiftId', fr.shift_id,
            'shiftSequence', fr.shift_sequence,
            'shiftTemplateName', fr.shift_template_name,
            'nozzleId', fr.r_nozzle_id,
            'nozzleName', fr.nozzle_name,
            'duId', fr.du_id,
            'duName', fr.du_name,
            'productId', fr.r_product_id,
            'productName', fr.product_name,
            'productCode', fr.product_code,
            'productUnit', fr.product_unit,
            'taxCategory', fr.tax_category,
            'vatRate', fr.vat_rate,
            'attendantId', fr.attendant_id,
            'attendantName', fr.attendant_name,
            'openingReading', fr.opening_reading,
            'closingReading', fr.closing_reading,
            'testingVolume', fr.testing_volume,
            'netVolume', fr.net_volume,
            'unitPrice', fr.unit_price,
            'salesValue', fr.sales_value
          ))
          FROM filtered_readings fr
        ), '[]'::json) AS fuel_readings,
        COALESCE((
          SELECT json_agg(json_build_object(
            'businessDate', fi.business_date,
            'dayStatus', fi.day_status,
            'shiftId', fi.shift_id,
            'attendantId', fi.attendant_id,
            'productId', fi.product_id,
            'productName', fi.product_name,
            'productCode', fi.product_code,
            'productType', fi.product_type,
            'productCategory', fi.product_category,
            'unit', fi.unit,
            'unitPrice', fi.unit_price,
            'qty', fi.qty,
            'taxable', fi.taxable,
            'cgst', fi.cgst,
            'sgst', fi.sgst,
            'igst', fi.igst,
            'cess', fi.cess,
            'vat', fi.vat,
            'total', fi.total
          ))
          FROM filtered_items fi
        ), '[]'::json) AS product_sales,
        CASE
          WHEN ${shiftId ?? null}::uuid IS NOT NULL THEN NULL::json
          ELSE json_build_object(
            'total', (SELECT fuel_value FROM prev_fuel) + (SELECT product_value FROM prev_items),
            'fuelL', (SELECT fuel_l FROM prev_fuel),
            'productValue', (SELECT product_value FROM prev_items)
          )
        END AS previous,
        json_build_object(
          'products', COALESCE((
            SELECT json_agg(json_build_object(
              'id', op.id, 'name', op.name, 'productType', op.product_type, 'category', op.category
            )) FROM opt_products op
          ), '[]'::json),
          'shifts', COALESCE((
            SELECT json_agg(json_build_object(
              'id', os.id,
              'businessDate', os.business_date,
              'shiftSequence', os.shift_sequence,
              'templateName', os.template_name
            )) FROM opt_shifts os
          ), '[]'::json),
          'nozzles', COALESCE((
            SELECT json_agg(row_to_json(onoz)) FROM opt_nozzles onoz
          ), '[]'::json),
          'attendants', COALESCE((
            SELECT json_agg(row_to_json(oatt)) FROM opt_attendants oatt
          ), '[]'::json)
        ) AS filter_options
    `);

    const row = (rows as unknown as Record<string, any>[])[0] ?? {};
    const days = ((row.days ?? []) as any[]).map((d) => ({
      businessDate: String(d.businessDate),
      status: String(d.status),
    }));

    const fuelReadings: ProductSalesFuelReadingSourceRow[] = (
      (row.fuel_readings ?? []) as any[]
    ).map((r) => ({
      businessDate: String(r.businessDate),
      dayStatus: String(r.dayStatus),
      shiftId: String(r.shiftId),
      shiftSequence: numOrNull(r.shiftSequence),
      shiftTemplateName: r.shiftTemplateName ?? null,
      nozzleId: String(r.nozzleId),
      nozzleName: String(r.nozzleName ?? 'Unknown'),
      duId: String(r.duId ?? ''),
      duName: String(r.duName ?? 'Unknown'),
      productId: String(r.productId),
      productName: String(r.productName ?? 'Unknown'),
      productCode: String(r.productCode ?? ''),
      productUnit: String(r.productUnit ?? 'L'),
      taxCategory: asTaxCategory(r.taxCategory),
      vatRate: numOrNull(r.vatRate),
      attendantId: r.attendantId ? String(r.attendantId) : null,
      attendantName: r.attendantName ? String(r.attendantName) : null,
      openingReading: num(r.openingReading),
      closingReading: num(r.closingReading),
      testingVolume: num(r.testingVolume),
      netVolume: num(r.netVolume),
      unitPrice: num(r.unitPrice),
      salesValue: num(r.salesValue),
    }));

    const productSales: ProductSalesItemSourceRow[] = ((row.product_sales ?? []) as any[]).map(
      (r) => ({
        businessDate: String(r.businessDate),
        dayStatus: String(r.dayStatus),
        shiftId: String(r.shiftId),
        attendantId: r.attendantId ? String(r.attendantId) : null,
        productId: String(r.productId),
        productName: String(r.productName ?? 'Unknown'),
        productCode: String(r.productCode ?? ''),
        productType: String(r.productType ?? 'OTHER'),
        productCategory: r.productCategory ?? null,
        unit: String(r.unit ?? 'Nos'),
        unitPrice: num(r.unitPrice),
        qty: num(r.qty),
        taxable: num(r.taxable),
        cgst: num(r.cgst),
        sgst: num(r.sgst),
        igst: num(r.igst),
        cess: num(r.cess),
        vat: num(r.vat),
        total: num(r.total),
      }),
    );

    const opts = row.filter_options ?? {};
    return {
      days,
      fuelReadings,
      productSales,
      previous: row.previous
        ? {
            total: num(row.previous.total),
            fuelL: num(row.previous.fuelL),
            productValue: num(row.previous.productValue),
          }
        : null,
      filterOptions: {
        products: ((opts.products ?? []) as any[]).map((p) => ({
          id: String(p.id),
          name: String(p.name),
          productType: String(p.productType),
          category: p.category ?? null,
        })),
        shifts: ((opts.shifts ?? []) as any[]).map((s) => ({
          id: String(s.id),
          businessDate: String(s.businessDate),
          shiftSequence: numOrNull(s.shiftSequence),
          templateName: s.templateName ?? null,
        })),
        nozzles: ((opts.nozzles ?? []) as any[]).map((n) => ({
          id: String(n.id),
          name: String(n.name),
          duName: String(n.duName ?? 'Unknown'),
          productId: String(n.productId),
        })),
        attendants: ((opts.attendants ?? []) as any[]).map((a) => ({
          id: String(a.id),
          name: String(a.name),
        })),
      },
    };
  }
}
