import { and, eq, gte, isNull, lte, ne, or, sql } from 'drizzle-orm';
import type { DbClient } from '@pump/db';
import * as schema from '@pump/db';
import { num, round2, type Gstr3bItcSource } from '@pump/shared';
import type { Gstr3bReader, Gstr3bReadQuery, Gstr3bSource } from '@pump/core';
import { DrizzleGstr1ReportReader } from './gstr-1-report-repositories.js';

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

function supplierGstin(value: unknown): string {
  const metadata = record(value);
  return text(
    metadata.gstin ?? metadata.GSTIN ?? metadata.supplierGstin ?? metadata.supplier_gstin ?? '',
  );
}

interface PurchaseLineRow {
  purchaseId: string;
  date: string;
  supplier: string;
  gstin: string;
  invoiceNo: string;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
}

function addRounded(
  target: PurchaseLineRow,
  key: 'taxable' | 'cgst' | 'sgst' | 'igst' | 'cess',
  value: unknown,
): void {
  target[key] = round2(target[key] + num(value));
}

/** GST product-purchase ITC source, bounded station-scoped reads; no writes. */
export class DrizzleGstr3bReportReader implements Gstr3bReader {
  constructor(private readonly db: DbClient) {}

  async read(query: Gstr3bReadQuery): Promise<Gstr3bSource> {
    const [gstr1, itcSources] = await Promise.all([
      new DrizzleGstr1ReportReader(this.db).read(query),
      this.readItcSources(query),
    ]);
    return { gstr1, itcSources };
  }

  private async readItcSources(query: Gstr3bReadQuery): Promise<Gstr3bItcSource[]> {
    const organizationId = query.organizationId;
    const stationId = query.stationId;
    const purchaseDate = sql<string>`coalesce(${schema.businessDays.businessDate}, ${schema.purchases.entryDate})`;

    const rows = await this.db
      .select({
        purchaseId: schema.purchases.id,
        date: purchaseDate,
        supplier: schema.suppliers.name,
        supplierMetadata: schema.suppliers.metadata,
        invoiceNo: schema.purchases.invoiceNumber,
        documentNumber: schema.purchases.documentNumber,
        taxable: schema.purchaseItems.taxableAmount,
        cgst: schema.purchaseItems.cgst,
        sgst: schema.purchaseItems.sgst,
        igst: schema.purchaseItems.igst,
        cess: schema.purchaseItems.cess,
      })
      .from(schema.purchaseItems)
      .innerJoin(schema.purchases, eq(schema.purchaseItems.purchaseId, schema.purchases.id))
      .innerJoin(
        schema.products,
        and(
          eq(schema.purchaseItems.productId, schema.products.id),
          eq(schema.products.organizationId, organizationId),
        ),
      )
      .leftJoin(
        schema.suppliers,
        and(
          eq(schema.suppliers.id, schema.purchases.supplierId),
          eq(schema.suppliers.organizationId, organizationId),
          or(isNull(schema.suppliers.stationId), eq(schema.suppliers.stationId, stationId)),
        ),
      )
      .leftJoin(
        schema.businessDays,
        and(
          eq(schema.businessDays.id, schema.purchases.businessDayId),
          eq(schema.businessDays.organizationId, organizationId),
          eq(schema.businessDays.stationId, stationId),
        ),
      )
      .where(
        and(
          eq(schema.purchases.organizationId, organizationId),
          eq(schema.purchases.stationId, stationId),
          eq(schema.purchaseItems.taxCategory, 'GST'),
          ne(schema.products.productType, 'FUEL'),
          gte(purchaseDate, query.from),
          lte(purchaseDate, query.to),
        ),
      )
      .orderBy(purchaseDate);

    const byPurchase = new Map<string, PurchaseLineRow>();
    for (const row of rows) {
      let invoice = byPurchase.get(row.purchaseId);
      if (!invoice) {
        invoice = {
          purchaseId: row.purchaseId,
          date: text(row.date),
          supplier: text(row.supplier) || 'Unknown Supplier',
          gstin: supplierGstin(row.supplierMetadata),
          invoiceNo: text(row.invoiceNo) || text(row.documentNumber) || row.purchaseId,
          taxable: 0,
          cgst: 0,
          sgst: 0,
          igst: 0,
          cess: 0,
        };
        byPurchase.set(row.purchaseId, invoice);
      }
      addRounded(invoice, 'taxable', row.taxable);
      addRounded(invoice, 'cgst', row.cgst);
      addRounded(invoice, 'sgst', row.sgst);
      addRounded(invoice, 'igst', row.igst);
      addRounded(invoice, 'cess', row.cess);
    }

    return [...byPurchase.values()]
      .map((invoice) => ({
        date: invoice.date,
        supplier: invoice.supplier,
        gstin: invoice.gstin,
        invoiceNo: invoice.invoiceNo,
        taxable: round2(invoice.taxable),
        cgst: round2(invoice.cgst),
        sgst: round2(invoice.sgst),
        igst: round2(invoice.igst),
        cess: round2(invoice.cess),
      }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.invoiceNo.localeCompare(b.invoiceNo));
  }
}
