import { and, eq, gte, lte, sql } from 'drizzle-orm';
import type { DbClient } from '@pump/db';
import * as schema from '@pump/db';
import type {
  ProductPurchasesReader,
  ProductPurchasesReadQuery,
  ProductPurchasesSource,
} from '@pump/core';
import { num, reportCategory, round2 } from '@pump/shared';
export class DrizzleProductPurchasesReportReader implements ProductPurchasesReader {
  constructor(private readonly db: DbClient) {}

  async read(query: ProductPurchasesReadQuery): Promise<ProductPurchasesSource> {
    const { organizationId, stationId, from, to, supplierId, productId } = query;
    const fuelDateExpr = schema.purchases.entryDate;
    const dateExpr = sql<string>`CASE WHEN ${schema.products.productType} = 'FUEL' THEN ${fuelDateExpr} ELSE COALESCE(${schema.businessDays.businessDate}, ${schema.purchases.entryDate}) END`;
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
      .leftJoin(
        schema.businessDays,
        and(
          eq(schema.purchases.businessDayId, schema.businessDays.id),
          eq(schema.businessDays.organizationId, organizationId),
          eq(schema.businessDays.stationId, stationId),
        ),
      )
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
      lines: rows.flatMap((r) => {
        const fuel = r.productType === 'FUEL';
        const date = fuel ? r.purchase.entryDate : (r.businessDate ?? r.purchase.entryDate);
        if (!date) return [];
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
          category: reportCategory({
            productType: r.productType ?? '',
            category: r.productCategory,
          }),
          type: fuel ? 'Fuel' : 'Product',
          unit: r.productUnit === 'L' ? 'L' : (r.productUnit ?? 'Nos'),
          qty: num(r.item.quantity),
          rate: num(r.item.unitPrice),
          taxable: num(r.item.taxableAmount),
          cgst: fuel ? 0 : num(r.item.cgst),
          sgst: fuel ? 0 : num(r.item.sgst),
          igst: fuel ? 0 : num(r.item.igst),
          vat: fuel ? num(r.item.vat) : 0,
          total: round2(
            r.item.lineTotal != null
              ? num(r.item.lineTotal)
              : num(r.item.taxableAmount) +
                  num(r.item.cess) +
                  (fuel ? num(r.item.vat) : num(r.item.cgst) + num(r.item.sgst) + num(r.item.igst)),
          ),
        };
      }),
    };
  }
}
