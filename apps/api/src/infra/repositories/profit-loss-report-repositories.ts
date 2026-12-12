import { and, eq, gte, lte, ne, sql } from 'drizzle-orm';
import { schema, type DbClient } from '@pump/db';
import {
  composeDssr,
  type ProfitLossStatementReader,
  type ProfitLossStatementReadQuery,
  type ProfitLossStatementSource,
} from '@pump/core';
import { categoryKindOf, num, round2 } from '@pump/shared';
import { DrizzleDssrDataReader } from './reporting-repositories.js';

const FALLBACK_HEAD = 'General';

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

function nullableNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Drizzle reader for R16 Profit & Loss statement (#749).
 *
 * Reads sealed DSSR snapshots, any open Business Days (previewed via
 * `composeDssr`), non-voided Income Office Records (net of GST), non-voided
 * Expense Office Records (with live `expense_categories.kind`), and product
 * units across `[previousFrom, to]` in parallel.
 */
export class DrizzleProfitLossReportReader implements ProfitLossStatementReader {
  constructor(private readonly db: DbClient) {}

  async read(query: ProfitLossStatementReadQuery): Promise<ProfitLossStatementSource> {
    const { organizationId: org, stationId, previousFrom, to } = query;
    const gstParts = sql<
      string | number | null
    >`COALESCE(${schema.otherIncome.cgst}, 0) + COALESCE(${schema.otherIncome.sgst}, 0) + COALESCE(${schema.otherIncome.igst}, 0) + COALESCE(${schema.otherIncome.cess}, 0)`;

    const productGstParts = sql<
      string | number | null
    >`COALESCE(${schema.saleItems.cgst}, 0) + COALESCE(${schema.saleItems.sgst}, 0) + COALESCE(${schema.saleItems.igst}, 0) + COALESCE(${schema.saleItems.cess}, 0)`;

    const [stationRows, snapshots, openDays, productGstRows, incomeRows, expenseRows, productRows] =
      await Promise.all([
        this.db
          .select({ name: schema.stations.name })
          .from(schema.stations)
          .where(and(eq(schema.stations.organizationId, org), eq(schema.stations.id, stationId)))
          .limit(1),
        this.db
          .select({
            businessDate: schema.dssrSnapshots.businessDate,
            snapshotData: schema.dssrSnapshots.snapshotData,
          })
          .from(schema.dssrSnapshots)
          .where(
            and(
              eq(schema.dssrSnapshots.organizationId, org),
              eq(schema.dssrSnapshots.stationId, stationId),
              gte(schema.dssrSnapshots.businessDate, previousFrom),
              lte(schema.dssrSnapshots.businessDate, to),
            ),
          ),
        this.db
          .select({
            id: schema.businessDays.id,
            businessDate: schema.businessDays.businessDate,
          })
          .from(schema.businessDays)
          .where(
            and(
              eq(schema.businessDays.organizationId, org),
              eq(schema.businessDays.stationId, stationId),
              eq(schema.businessDays.status, 'OPEN'),
              gte(schema.businessDays.businessDate, previousFrom),
              lte(schema.businessDays.businessDate, to),
            ),
          ),
        this.db
          .select({
            date: schema.businessDays.businessDate,
            productId: schema.saleItems.productId,
            gst: productGstParts,
          })
          .from(schema.saleItems)
          .innerJoin(schema.sales, eq(schema.sales.id, schema.saleItems.saleId))
          .innerJoin(
            schema.businessDays,
            and(
              eq(schema.businessDays.id, schema.sales.businessDayId),
              eq(schema.businessDays.organizationId, org),
              eq(schema.businessDays.stationId, stationId),
            ),
          )
          .where(
            and(
              gte(schema.businessDays.businessDate, previousFrom),
              lte(schema.businessDays.businessDate, to),
            ),
          ),
        this.db
          .select({
            date: schema.otherIncome.entryDate,
            headId: schema.otherIncome.categoryId,
            headName: schema.incomeCategories.name,
            amount: schema.otherIncome.amount,
            taxableAmount: schema.otherIncome.taxableAmount,
            gst: gstParts,
          })
          .from(schema.otherIncome)
          .leftJoin(
            schema.incomeCategories,
            and(
              eq(schema.incomeCategories.id, schema.otherIncome.categoryId),
              eq(schema.incomeCategories.organizationId, org),
            ),
          )
          .where(
            and(
              eq(schema.otherIncome.organizationId, org),
              eq(schema.otherIncome.stationId, stationId),
              gte(schema.otherIncome.entryDate, previousFrom),
              lte(schema.otherIncome.entryDate, to),
              ne(schema.otherIncome.status, 'VOIDED'),
            ),
          ),
        this.db
          .select({
            date: schema.expenses.entryDate,
            headId: schema.expenses.categoryId,
            headName: schema.expenseCategories.name,
            kind: schema.expenseCategories.kind,
            legacyKind: schema.expenseCategories.nature,
            amount: schema.expenses.amount,
          })
          .from(schema.expenses)
          .leftJoin(
            schema.expenseCategories,
            and(
              eq(schema.expenseCategories.id, schema.expenses.categoryId),
              eq(schema.expenseCategories.organizationId, org),
            ),
          )
          .where(
            and(
              eq(schema.expenses.organizationId, org),
              eq(schema.expenses.stationId, stationId),
              gte(schema.expenses.entryDate, previousFrom),
              lte(schema.expenses.entryDate, to),
              ne(schema.expenses.status, 'VOIDED'),
            ),
          ),
        this.db
          .select({
            id: schema.products.id,
            unit: schema.products.unit,
          })
          .from(schema.products)
          .where(eq(schema.products.organizationId, org)),
      ]);

    const dssrReader = openDays.length > 0 ? new DrizzleDssrDataReader(this.db) : null;
    const liveSalesDays =
      dssrReader && openDays.length > 0
        ? await Promise.all(
            openDays.map(async (bd) => {
              const source = await dssrReader.readBusinessDay(bd.id);
              const composed = composeDssr(source);
              return {
                date: bd.businessDate,
                live: true,
                pnl: composed.pnl as Record<string, unknown>,
              };
            }),
          )
        : [];

    const salesDays = [
      ...snapshots.map((s) => ({
        date: s.businessDate,
        live: false,
        pnl: (s.snapshotData as { pnl?: Record<string, unknown> } | null)?.pnl,
      })),
      ...liveSalesDays,
    ];

    const incomeLines = incomeRows.map((row) => {
      const amount = round2(num(row.amount));
      const gst = round2(num(row.gst));
      const rawTaxable = nullableNumber(row.taxableAmount);
      const netOfGst = rawTaxable !== null ? round2(rawTaxable) : round2(amount - gst);
      return {
        date: row.date,
        headId: row.headId,
        headName: text(row.headName, FALLBACK_HEAD),
        amount: netOfGst,
      };
    });

    const expenseLines = expenseRows.map((row) => ({
      date: row.date,
      headId: row.headId,
      headName: text(row.headName, FALLBACK_HEAD),
      kind: categoryKindOf(row.kind ?? row.legacyKind),
      amount: round2(num(row.amount)),
    }));

    const productUnits: Record<string, string> = {};
    for (const p of productRows) {
      if (p.id && p.unit) productUnits[p.id] = p.unit;
    }

    const productGstLines = productGstRows
      .map((row) => ({
        date: row.date,
        productId: row.productId,
        gst: round2(num(row.gst)),
      }))
      .filter((row) => row.gst !== 0);

    return {
      stationName: text(stationRows[0]?.name, 'Station'),
      salesDays,
      productGstLines,
      incomeLines,
      expenseLines,
      productUnits,
    };
  }
}
