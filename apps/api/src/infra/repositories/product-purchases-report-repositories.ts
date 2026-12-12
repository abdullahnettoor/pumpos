import { and, eq, gte, lte, sql } from 'drizzle-orm';
import type { DbClient } from '@pump/db';
import * as schema from '@pump/db';
import type {
  ProductPurchasesReader,
  ProductPurchasesReadQuery,
  ProductPurchasesSource,
} from '@pump/core';

const n = (value: unknown) => Number(value ?? 0);
export class DrizzleProductPurchasesReportReader implements ProductPurchasesReader {
  constructor(private readonly db: DbClient) {}

  async read(query: ProductPurchasesReadQuery): Promise<ProductPurchasesSource> {
    const { organizationId, stationId, from, to, supplierId, productId } = query;
    const dateExpr = sql<string>`COALESCE(${schema.businessDays.businessDate}, ${schema.purchases.entryDate})`;
    const conditions = [
      eq(schema.purchases.organizationId, organizationId),
      eq(schema.purchases.stationId, stationId),
      gte(dateExpr, from),
      lte(dateExpr, to),
    ];
    if (supplierId) conditions.push(eq(schema.purchases.supplierId, supplierId));
    if (productId) conditions.push(eq(schema.purchaseItems.productId, productId));

    const rows = await this.db
      .select({
        purchase: schema.purchases,
        item: schema.purchaseItems,
        supplierName: schema.suppliers.name,
        supplierGstin: schema.suppliers.metadata,
        businessDate: schema.businessDays.businessDate,
        productName: schema.products.name,
        productUnit: schema.products.unit,
        productCategory: schema.products.category,
        productType: schema.products.productType,
        taxCategory: schema.products.taxCategory,
      })
      .from(schema.purchaseItems)
      .innerJoin(schema.purchases, eq(schema.purchaseItems.purchaseId, schema.purchases.id))
      .leftJoin(schema.businessDays, eq(schema.purchases.businessDayId, schema.businessDays.id))
      .leftJoin(
        schema.suppliers,
        and(
          eq(schema.purchases.supplierId, schema.suppliers.id),
          eq(schema.suppliers.organizationId, organizationId),
        ),
      )
      .leftJoin(
        schema.products,
        and(
          eq(schema.purchaseItems.productId, schema.products.id),
          eq(schema.products.organizationId, organizationId),
        ),
      )
      .where(and(...conditions));

    return {
      lines: rows.map((r) => {
        const fuel =
          r.productType === 'FUEL' || r.taxCategory === 'FUEL_VAT' || r.item.taxCategory === 'VAT';
        const date =
          r.businessDate ?? r.purchase.entryDate ?? r.purchase.createdAt.toISOString().slice(0, 10);
        const gstin = (r.supplierGstin as Record<string, unknown> | null)?.gstin;
        return {
          date: fuel ? (r.purchase.entryDate ?? date) : date,
          supplierId: r.purchase.supplierId,
          supplier: r.supplierName ?? 'Unknown Supplier',
          gstin: typeof gstin === 'string' ? gstin : '',
          billNo: r.purchase.invoiceNumber ?? r.purchase.documentNumber ?? r.purchase.id,
          billDate: r.purchase.entryDate ?? date,
          productId: r.item.productId,
          product: r.productName ?? 'Product',
          category: r.productCategory ?? (fuel ? 'Fuel' : 'Uncategorized'),
          type: fuel ? 'Fuel' : 'Product',
          unit: r.productUnit === 'L' ? 'L' : 'Nos',
          qty: n(r.item.quantity),
          rate: n(r.item.unitPrice),
          taxable: n(r.item.taxableAmount),
          cgst: fuel ? 0 : n(r.item.cgst),
          sgst: fuel ? 0 : n(r.item.sgst),
          igst: fuel ? 0 : n(r.item.igst),
          vat: fuel ? n(r.item.vat) : 0,
          total:
            n(r.item.taxableAmount) +
            (fuel ? n(r.item.vat) : n(r.item.cgst) + n(r.item.sgst) + n(r.item.igst)),
        };
      }),
    };
  }
}
