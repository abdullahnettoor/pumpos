import { and, eq, gte, isNull, lte, ne, or, sql } from 'drizzle-orm';
import type { DbClient } from '@pump/db';
import * as schema from '@pump/db';
import { num } from '@pump/shared';
import type {
  Gstr1IncomeLine,
  Gstr1Reader,
  Gstr1ReadQuery,
  Gstr1Source,
  Gstr1SourceLine,
} from '@pump/core';

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const firstTwo = (value: unknown): string => {
  const trimmed = text(value);
  return /^\d{2}/.test(trimmed) ? trimmed.slice(0, 2) : '';
};

const isoDateTime = (value: unknown): string => {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
  return '';
};

function taxConfigHsn(value: unknown): string {
  const cfg = record(value);
  return text(cfg.hsn_code ?? cfg.hsnCode ?? cfg.hsn);
}

function placeOfSupply(
  customerMetadata: unknown,
  buyerDetails: unknown,
  customerGstin: string,
  stationStateCode: string,
  invoiceStateCode?: string,
  invoicePlaceOfSupply?: string,
): string {
  const customer = record(customerMetadata);
  const buyer = record(buyerDetails);
  return (
    invoicePlaceOfSupply ||
    invoiceStateCode ||
    text(customer.stateCode) ||
    text(buyer.stateCode) ||
    firstTwo(customerGstin) ||
    stationStateCode
  );
}

/** Frozen GST sale lines for GSTR-1. Bounded station-scoped reads; no writes; no fuel. */
export class DrizzleGstr1ReportReader implements Gstr1Reader {
  constructor(private readonly db: DbClient) {}

  async read(query: Gstr1ReadQuery): Promise<Gstr1Source> {
    const organizationId = query.organizationId;
    const stationId = query.stationId;

    const [stationRows, saleRows, incomeRows, fuelRows] = await Promise.all([
      this.db
        .select({
          name: schema.stations.name,
          settings: schema.stations.settings,
        })
        .from(schema.stations)
        .where(
          and(
            eq(schema.stations.organizationId, organizationId),
            eq(schema.stations.id, stationId),
          ),
        )
        .limit(1),
      this.db
        .select({
          saleId: schema.sales.id,
          documentNumber: schema.sales.documentNumber,
          invoiceNumber: schema.invoices.invoiceNumber,
          invoiceBuyerGstin: schema.invoices.buyerGstin,
          invoiceBuyerName: schema.invoices.buyerName,
          invoiceBuyerStateCode: schema.invoices.buyerStateCode,
          invoiceSnapshot: schema.invoices.snapshotData,
          createdAt: schema.sales.createdAt,
          date: schema.businessDays.businessDate,
          saleType: schema.sales.saleType,
          productType: schema.products.productType,
          customerMetadata: schema.customers.metadata,
          customerName: schema.customers.name,
          buyerDetails: schema.sales.buyerDetails,
          productName: schema.products.name,
          productUnit: schema.products.unit,
          productTaxConfig: schema.products.taxConfig,
          quantity: schema.saleItems.quantity,
          hsnCode: schema.saleItems.hsnCode,
          taxCategory: schema.saleItems.taxCategory,
          gstRate: schema.saleItems.gstRate,
          taxable: schema.saleItems.taxableAmount,
          cgst: schema.saleItems.cgst,
          sgst: schema.saleItems.sgst,
          igst: schema.saleItems.igst,
          cess: schema.saleItems.cess,
          lineTotal: schema.saleItems.lineTotal,
        })
        .from(schema.saleItems)
        .innerJoin(schema.sales, eq(schema.saleItems.saleId, schema.sales.id))
        .innerJoin(schema.shifts, eq(schema.sales.shiftId, schema.shifts.id))
        .innerJoin(schema.businessDays, eq(schema.sales.businessDayId, schema.businessDays.id))
        .innerJoin(schema.products, eq(schema.saleItems.productId, schema.products.id))
        .leftJoin(
          schema.customers,
          and(
            eq(schema.sales.customerId, schema.customers.id),
            eq(schema.customers.organizationId, organizationId),
            or(isNull(schema.customers.stationId), eq(schema.customers.stationId, stationId)),
          ),
        )
        .leftJoin(
          schema.invoices,
          and(
            eq(schema.invoices.saleId, schema.sales.id),
            eq(schema.invoices.organizationId, organizationId),
            or(isNull(schema.invoices.stationId), eq(schema.invoices.stationId, stationId)),
          ),
        )
        .where(
          and(
            eq(schema.shifts.organizationId, organizationId),
            eq(schema.shifts.stationId, stationId),
            eq(schema.businessDays.organizationId, organizationId),
            eq(schema.businessDays.stationId, stationId),
            eq(schema.products.organizationId, organizationId),
            eq(schema.saleItems.taxCategory, 'GST'),
            gte(schema.businessDays.businessDate, query.from),
            lte(schema.businessDays.businessDate, query.to),
          ),
        )
        .orderBy(schema.businessDays.businessDate, schema.sales.documentNumber),
      this.db
        .select({
          incomeId: schema.otherIncome.id,
          date: schema.otherIncome.entryDate,
          taxCategory: schema.otherIncome.taxCategory,
          categoryName: schema.incomeCategories.name,
          description: schema.otherIncome.description,
          hsnCode: schema.otherIncome.hsnCode,
          gstRate: schema.otherIncome.gstRate,
          taxable: schema.otherIncome.taxableAmount,
          cgst: schema.otherIncome.cgst,
          sgst: schema.otherIncome.sgst,
          igst: schema.otherIncome.igst,
          cess: schema.otherIncome.cess,
          taxSnapshot: schema.otherIncome.taxSnapshot,
        })
        .from(schema.otherIncome)
        .leftJoin(
          schema.incomeCategories,
          and(
            eq(schema.incomeCategories.id, schema.otherIncome.categoryId),
            eq(schema.incomeCategories.organizationId, organizationId),
          ),
        )
        .where(
          and(
            eq(schema.otherIncome.organizationId, organizationId),
            eq(schema.otherIncome.stationId, stationId),
            eq(schema.otherIncome.taxCategory, 'GST'),
            ne(schema.otherIncome.status, 'VOIDED'),
            gte(schema.otherIncome.entryDate, query.from),
            lte(schema.otherIncome.entryDate, query.to),
          ),
        )
        .orderBy(schema.otherIncome.entryDate),
      this.db
        .select({
          fuelTotal: sql<string>`coalesce(sum(${schema.saleItems.lineTotal}), 0)`,
        })
        .from(schema.saleItems)
        .innerJoin(schema.sales, eq(schema.saleItems.saleId, schema.sales.id))
        .innerJoin(schema.shifts, eq(schema.sales.shiftId, schema.shifts.id))
        .innerJoin(schema.businessDays, eq(schema.sales.businessDayId, schema.businessDays.id))
        .innerJoin(schema.products, eq(schema.saleItems.productId, schema.products.id))
        .where(
          and(
            eq(schema.shifts.organizationId, organizationId),
            eq(schema.shifts.stationId, stationId),
            eq(schema.businessDays.organizationId, organizationId),
            eq(schema.businessDays.stationId, stationId),
            eq(schema.products.organizationId, organizationId),
            or(eq(schema.products.productType, 'FUEL'), eq(schema.sales.saleType, 'fuel')),
            gte(schema.businessDays.businessDate, query.from),
            lte(schema.businessDays.businessDate, query.to),
          ),
        ),
    ]);

    const station = stationRows[0];
    const settings = record(station?.settings);
    const legal = record(settings.legal);
    const stationStateCode =
      text(legal.stateCode) || firstTwo(text(legal.gstin)) || text(settings.stateCode);

    const lines: Gstr1SourceLine[] = saleRows.map((row) => {
      const customerMetadata = record(row.customerMetadata);
      const buyerDetails = record(row.buyerDetails);
      const invoiceSnapshot = record(row.invoiceSnapshot);
      const customerGstin =
        text(row.invoiceBuyerGstin) || text(customerMetadata.gstin) || text(buyerDetails.gstin);
      const customerName =
        text(row.invoiceBuyerName) ||
        text(row.customerName) ||
        text(buyerDetails.name) ||
        (customerGstin ? 'Customer' : 'Walk-in');
      const productName = text(row.productName) || 'Product';
      const saleDocumentNumber = text(row.documentNumber) || row.saleId;

      return {
        saleId: row.saleId,
        documentNumber: saleDocumentNumber,
        invoiceNumber: text(row.invoiceNumber) || undefined,
        createdAt: isoDateTime(row.createdAt),
        date: text(row.date),
        taxCategory: text(row.taxCategory),
        productType: text(row.productType),
        saleType: text(row.saleType),
        productName,
        productUnit: text(row.productUnit),
        quantity: num(row.quantity),
        hsnCode: text(row.hsnCode) || taxConfigHsn(row.productTaxConfig),
        description: productName,
        uqc: text(row.productUnit) || 'NOS',
        gstRate: num(row.gstRate),
        taxable: num(row.taxable),
        cgst: num(row.cgst),
        sgst: num(row.sgst),
        igst: num(row.igst),
        cess: num(row.cess),
        lineTotal: num(row.lineTotal),
        customerGstin,
        customerName,
        placeOfSupply: placeOfSupply(
          row.customerMetadata,
          row.buyerDetails,
          customerGstin,
          stationStateCode,
          text(row.invoiceBuyerStateCode),
          text(invoiceSnapshot.placeOfSupply),
        ),
      };
    });

    const incomeLines: Gstr1IncomeLine[] = incomeRows.map((row) => {
      const snap = record(row.taxSnapshot);
      return {
        incomeId: row.incomeId,
        date: text(row.date),
        taxCategory: text(row.taxCategory),
        categoryName: text(row.categoryName) || 'Other Income',
        description: text(row.description) || undefined,
        hsnCode: text(row.hsnCode),
        gstRate: num(row.gstRate),
        taxable: num(row.taxable),
        cgst: num(row.cgst),
        sgst: num(row.sgst),
        igst: num(row.igst),
        cess: num(row.cess),
        placeOfSupply: text(snap.buyer_state) || text(snap.supplier_state) || stationStateCode,
      };
    });

    return {
      lines,
      incomeLines,
      fuelExcluded: num(fuelRows[0]?.fuelTotal),
      stationName: text(station?.name) || 'Station',
      stationGstin: text(legal.gstin),
    };
  }
}
