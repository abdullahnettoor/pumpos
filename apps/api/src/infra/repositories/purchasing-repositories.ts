import { schema, type DbExecutor } from '@pump/db';
import type {
  Purchase,
  PurchaseItem,
  PurchaseItemRepository,
  PurchaseRepository,
  SupplierTransaction,
  SupplierTransactionRepository,
} from '@pump/core';

export class DrizzlePurchaseRepository implements PurchaseRepository {
  constructor(private readonly db: DbExecutor) {}
  async save(p: Purchase): Promise<void> {
    await this.db.insert(schema.purchases).values({
      id: p.id,
      documentNumber: p.documentNumber,
      organizationId: p.organizationId,
      stationId: p.stationId,
      businessDayId: p.businessDayId,
      entryDate: p.entryDate,
      supplierId: p.supplierId,
      invoiceNumber: p.invoiceNumber,
      amount: p.amount,
      taxableAmount: p.taxableAmount,
      cgstTotal: p.cgstTotal,
      sgstTotal: p.sgstTotal,
      igstTotal: p.igstTotal,
      vatTotal: p.vatTotal,
      cessTotal: p.cessTotal,
      notes: p.notes,
      createdAt: new Date(p.createdAt),
    });
  }
}

export class DrizzlePurchaseItemRepository implements PurchaseItemRepository {
  constructor(private readonly db: DbExecutor) {}
  async saveMany(items: PurchaseItem[]): Promise<void> {
    if (items.length === 0) return;
    await this.db.insert(schema.purchaseItems).values(
      items.map((it) => ({
        id: it.id,
        purchaseId: it.purchaseId,
        productId: it.productId,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        taxCategory: it.taxCategory,
        gstRate: it.gstRate,
        vatRate: it.vatRate,
        cessRate: it.cessRate,
        hsnCode: it.hsnCode,
        taxableAmount: it.taxableAmount,
        cgst: it.cgst,
        sgst: it.sgst,
        igst: it.igst,
        vat: it.vat,
        cess: it.cess,
        lineTotal: it.lineTotal,
        tankAllocations: it.tankAllocations,
        invoiceDensity: it.invoiceDensity,
        createdAt: new Date(it.createdAt),
      })),
    );
  }
}

export class DrizzleSupplierTransactionRepository implements SupplierTransactionRepository {
  constructor(private readonly db: DbExecutor) {}
  async save(t: SupplierTransaction): Promise<void> {
    await this.db.insert(schema.supplierTransactions).values({
      id: t.id,
      documentNumber: t.documentNumber ?? '',
      organizationId: t.organizationId,
      stationId: t.stationId,
      entryDate: t.entryDate,
      fundingAccountId: t.fundingAccountId,
      supplierId: t.supplierId,
      transactionType: t.transactionType,
      amount: t.amount,
      // Office records never touch the Drawer (ADR 0005).
      affectsDrawer: false,
      referenceType: t.referenceType,
      referenceId: t.referenceId,
      notes: t.notes,
      metadata: t.metadata ?? {},
      createdAt: new Date(t.createdAt),
    });
  }
}
