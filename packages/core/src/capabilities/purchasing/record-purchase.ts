import { z } from 'zod';
import { isValidBusinessDate, resolveEntryDate, round2 } from '@pump/shared';
import {
  BusinessEvents,
  err,
  eventFromContext,
  invariantViolation,
  notFoundError,
  ok,
  validationError,
  requireTenantReference,
} from '../../kernel/index.js';
import type {
  DocumentNumberGenerator,
  DomainEvent,
  EventPublisher,
  ExecutionContext,
  Result,
  UseCase,
  TenantReferenceReader,
} from '../../kernel/index.js';
import type { StockMovement, StockMovementRepository } from '../inventory/index.js';
import { resolveFinancialAnchor, type ShiftWriteDeps } from '../station-ops/shifts/index.js';
import type { SupplierRepository } from '../crm/suppliers/index.js';
import type { ProductRepository } from '../station-setup/products/index.js';
import { computeLineTax, isInterState } from '../finance/tax/index.js';
import type {
  Purchase,
  PurchaseItem,
  PurchaseItemRepository,
  PurchaseRepository,
  SupplierTransaction,
  SupplierTransactionRepository,
} from './ports.js';

export interface TankAllocationInput {
  tankId: string;
  quantity: number | string;
}

export interface PurchaseLineInput {
  productId: string;
  quantity: number | string;
  unitPrice: number | string;
  tankAllocations?: TankAllocationInput[] | null;
  invoiceDensity?: number | string | null;
}

export interface RecordPurchaseCommand {
  supplierId: string;
  invoiceNumber?: string | null;
  notes?: string;
  /** Line items of the supplier invoice. */
  lines?: PurchaseLineInput[];
  stationId?: string;
  transactionDate?: string;
  // --- Legacy single-line shape (still accepted; normalised to one line) ---
  productId?: string;
  quantity?: number | string;
  unitPrice?: number | string;
  tankAllocations?: TankAllocationInput[] | null;
}

const tankAllocationSchema = z.object({
  tankId: z.string().min(1),
  quantity: z.coerce.number().nonnegative(),
});
const lineSchema = z.object({
  productId: z.string().min(1, 'productId is required'),
  quantity: z.coerce.number().positive('quantity must be positive'),
  unitPrice: z.coerce.number().positive('unitPrice must be positive'),
  tankAllocations: z.array(tankAllocationSchema).nullish(),
  invoiceDensity: z.coerce.number().positive().max(99999.99).nullish(),
});

const schema = z
  .object({
    supplierId: z.string().min(1, 'supplierId is required'),
    invoiceNumber: z.string().max(100).nullish(),
    notes: z.string().max(500).optional(),
    lines: z.array(lineSchema).min(1).optional(),
    stationId: z.string().min(1).optional(),
    transactionDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'transactionDate must be YYYY-MM-DD')
      .optional(),
    // Legacy single-line fields
    productId: z.string().min(1).optional(),
    quantity: z.coerce.number().positive().optional(),
    unitPrice: z.coerce.number().positive().optional(),
    tankAllocations: z.array(tankAllocationSchema).nullish(),
  })
  .refine(
    (c) =>
      (c.lines && c.lines.length > 0) || (c.productId && c.quantity != null && c.unitPrice != null),
    {
      message: 'Provide at least one line item (lines[] or legacy productId/quantity/unitPrice)',
      path: ['lines'],
    },
  );

export interface RecordPurchaseDeps extends ShiftWriteDeps {
  references: TenantReferenceReader;
  purchases: PurchaseRepository;
  purchaseItems: PurchaseItemRepository;
  stock: StockMovementRepository;
  supplierTxns: SupplierTransactionRepository;
  suppliers: SupplierRepository;
  products: ProductRepository;
  stationLegal: PurchaseStationLegalReader;
  docNumbers: DocumentNumberGenerator;
  events: EventPublisher;
}

/** Purpose-specific, scoped read; independent of the Station setup repository. */
export interface PurchaseStationLegalReader {
  findStateCode(
    organizationId: string,
    stationId: string,
  ): Promise<{ stateCode: string | null } | null>;
}

export interface RecordPurchaseResult {
  purchase: Purchase;
  items: PurchaseItem[];
  movements: StockMovement[];
  payable: SupplierTransaction;
}

const round4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;
const numOrNull = (n: number | null | undefined): string | null => (n == null ? null : String(n));

/**
 * Record a supplier tax invoice. Fuel invoices are Office Records on the Entry
 * Date and never move stock; product invoices remain Business-Day stock events.
 * Payment is a separate RecordSupplierPayment. The header amount is the
 * tax-inclusive grand total (the payable).
 */
export class RecordPurchase implements UseCase<RecordPurchaseCommand, RecordPurchaseResult> {
  constructor(private readonly deps: RecordPurchaseDeps) {}

  async execute(
    input: RecordPurchaseCommand,
    ctx: ExecutionContext,
  ): Promise<Result<RecordPurchaseResult>> {
    const p = schema.safeParse(input);
    if (!p.success)
      return err(validationError('Invalid RecordPurchase command', { issues: p.error.flatten() }));
    const cmd = p.data;

    const supplier = await this.deps.suppliers.findById(cmd.supplierId, ctx.organizationId);
    if (!supplier || supplier.organizationId !== ctx.organizationId)
      return err(notFoundError('Supplier', cmd.supplierId));

    // Normalise to a list of lines (legacy single-line shape → one line).
    const rawLines: PurchaseLineInput[] =
      cmd.lines && cmd.lines.length > 0
        ? cmd.lines
        : [
            {
              productId: cmd.productId!,
              quantity: cmd.quantity!,
              unitPrice: cmd.unitPrice!,
              tankAllocations: cmd.tankAllocations,
            },
          ];

    const lineProducts = await Promise.all(
      rawLines.map((line) => this.deps.products.findById(line.productId, ctx.organizationId)),
    );
    for (let i = 0; i < rawLines.length; i += 1) {
      const product = lineProducts[i];
      if (!product || product.organizationId !== ctx.organizationId)
        return err(notFoundError('Product', rawLines[i].productId));
    }
    const fuelLines = lineProducts.map((product) => product!.productType === 'FUEL');
    const fuelPurchase = fuelLines.some(Boolean);
    if (fuelPurchase && fuelLines.some((isFuel) => !isFuel))
      return err(validationError('Record fuel and products as separate purchases'));

    const requestedStationId = cmd.stationId ?? ctx.stationId ?? null;
    if (!requestedStationId) return err(validationError('stationId is required'));
    const station = await this.deps.stationLegal.findStateCode(
      ctx.organizationId,
      requestedStationId,
    );
    if (!station || (ctx.stationId && ctx.stationId !== requestedStationId))
      return err(notFoundError('Station', requestedStationId));

    // Validate every retained allocation (and its sum) BEFORE resolving a day:
    // the anchor can write a lazily opened Business Day, even on a later refusal.
    const lineAllocations = rawLines.map((line) =>
      (fuelPurchase ? [] : (line.tankAllocations ?? []))
        .map((a) => ({ tankId: a.tankId, quantity: Number(a.quantity) }))
        .filter((a) => a.quantity > 0),
    );
    for (const [i, allocations] of lineAllocations.entries()) {
      const line = rawLines[i];
      for (const allocation of allocations) {
        const tank = await requireTenantReference(
          this.deps.references,
          ctx.organizationId,
          'Tank',
          allocation.tankId,
          { stationId: requestedStationId, productId: line.productId },
        );
        if (!tank.success) return tank;
      }
      const allocatedTotal = allocations.reduce((sum, a) => sum + a.quantity, 0);
      if (allocations.length > 0 && Math.abs(allocatedTotal - Number(line.quantity)) > 0.001)
        return err(
          invariantViolation('Tank allocations must sum to the line quantity', {
            productId: line.productId,
            quantity: Number(line.quantity),
            allocatedTotal,
          }),
        );
    }
    // Purchases never carry a Shift (ADR 0005, #308): fuel is an Office Record
    // on the Entry Date, products resolve the business day by station + date.
    let businessDayId: string | null = null;
    let entryDate: string | null = null;
    let payableDate: string;
    let stationId = requestedStationId;
    if (fuelPurchase) {
      const today = resolveEntryDate({ now: ctx.clock.now(), timeZone: ctx.timeZone });
      entryDate = cmd.transactionDate ?? today;
      if (!isValidBusinessDate(entryDate))
        return err(validationError('entryDate must be a valid YYYY-MM-DD date'));
      if (entryDate > today)
        return err(validationError('entryDate cannot be in the future', { entryDate, today }));
      payableDate = entryDate;
    } else {
      // Product purchases are day-sealed stock events, never a Shift.
      const anchor = await resolveFinancialAnchor(
        this.deps,
        ctx,
        { stationId: requestedStationId, transactionDate: cmd.transactionDate },
        { kind: 'STOCK' },
      );
      if (!anchor.success) return anchor;
      businessDayId = anchor.data.businessDayId;
      stationId = anchor.data.stationId;
      payableDate = anchor.data.businessDate;
    }

    // Resolve inter-state status from supplier state vs buyer (station) state.
    const supplierStateCode = supplier.metadata?.stateCode as string | undefined;
    const buyerStateCode = station.stateCode ?? undefined;
    const interState = isInterState({ supplierStateCode, buyerStateCode });

    const now = ctx.clock.now().toISOString();
    const purchaseId = ctx.ids.newId();

    const items: PurchaseItem[] = [];
    const movements: StockMovement[] = [];
    const productNames = new Map<string, string>();
    const headerTotals = { taxable: 0, cgst: 0, sgst: 0, igst: 0, vat: 0, cess: 0, grand: 0 };
    // Per-product accumulator for the weighted-average cost recompute (FB1).
    // Keyed by productId; value = current cost basis + purchased qty & pre-tax
    // value across this invoice's lines (a product may span multiple lines).
    const costAgg = new Map<string, { oldCost: number; qty: number; value: number }>();

    for (const [lineIndex, line] of rawLines.entries()) {
      const product = lineProducts[lineIndex]!;
      productNames.set(product.id, product.name);

      const quantity = Number(line.quantity);
      const unitPrice = Number(line.unitPrice);
      const taxableAmount = round2(quantity * unitPrice);

      // Accumulate cost-basis inputs. unitPrice is the per-unit landed cost:
      // pre-tax for GST items (input tax is creditable), tax-inclusive for fuel
      // (VAT is baked into the entered price). Both are the correct cost basis.
      if (!fuelPurchase) {
        const agg = costAgg.get(line.productId) ?? {
          oldCost: Number(product.costBasis ?? 0),
          qty: 0,
          value: 0,
        };
        agg.qty += quantity;
        agg.value += quantity * unitPrice;
        costAgg.set(line.productId, agg);
      }

      const gstRate = product.taxConfig?.gst_rate ?? null;
      const vatRate = product.taxConfig?.vat_rate ?? null;
      const cessRate = product.taxConfig?.cess ?? null;
      // Only GST lines add tax on our side (input GST credit). Fuel is VAT —
      // that VAT is the supplier's output tax baked into the price, not our
      // input credit — so a fuel purchase is recorded tax-inclusive (the entered
      // amount IS the cost). EXEMPT / NON_TAXABLE likewise carry no tax.
      const tax =
        product.taxCategory === 'GST'
          ? computeLineTax(
              { taxCategory: 'GST', taxableAmount, gstRatePct: gstRate, cessPct: cessRate },
              interState,
            )
          : {
              taxableAmount,
              cgst: 0,
              sgst: 0,
              igst: 0,
              vat: 0,
              cess: 0,
              taxTotal: 0,
              total: taxableAmount,
            };

      const allocations = lineAllocations[lineIndex];

      items.push({
        id: ctx.ids.newId(),
        purchaseId,
        productId: line.productId,
        quantity: String(quantity),
        unitPrice: String(unitPrice),
        taxCategory: product.taxCategory,
        gstRate: numOrNull(gstRate),
        vatRate: numOrNull(vatRate),
        cessRate: numOrNull(cessRate),
        hsnCode: product.taxConfig?.hsn_code ?? null,
        taxableAmount: String(tax.taxableAmount),
        cgst: String(tax.cgst),
        sgst: String(tax.sgst),
        igst: String(tax.igst),
        vat: String(tax.vat),
        cess: String(tax.cess),
        lineTotal: String(tax.total),
        tankAllocations: allocations.length > 0 ? allocations : null,
        invoiceDensity:
          fuelPurchase && line.invoiceDensity != null ? String(line.invoiceDensity) : null,
        createdAt: now,
      });

      const lineMovements: StockMovement[] = fuelPurchase
        ? []
        : allocations.length > 0
          ? allocations.map((a) => ({
              id: ctx.ids.newId(),
              shiftId: null,
              businessDayId: businessDayId!,
              productId: line.productId,
              tankId: a.tankId,
              movementType: 'Purchase',
              quantity: String(a.quantity),
              referenceType: 'PURCHASE',
              referenceId: purchaseId,
              notes: null,
              createdAt: now,
            }))
          : [
              {
                id: ctx.ids.newId(),
                shiftId: null,
                businessDayId: businessDayId!,
                productId: line.productId,
                tankId: null,
                movementType: 'Purchase',
                quantity: String(quantity),
                referenceType: 'PURCHASE',
                referenceId: purchaseId,
                notes: null,
                createdAt: now,
              },
            ];
      movements.push(...lineMovements);

      headerTotals.taxable = round2(headerTotals.taxable + tax.taxableAmount);
      headerTotals.cgst = round2(headerTotals.cgst + tax.cgst);
      headerTotals.sgst = round2(headerTotals.sgst + tax.sgst);
      headerTotals.igst = round2(headerTotals.igst + tax.igst);
      headerTotals.vat = round2(headerTotals.vat + tax.vat);
      headerTotals.cess = round2(headerTotals.cess + tax.cess);
      headerTotals.grand = round2(headerTotals.grand + tax.total);
    }

    const documentNumber = await this.deps.docNumbers.next('PURCHASE');
    const purchase: Purchase = {
      id: purchaseId,
      documentNumber,
      organizationId: ctx.organizationId,
      stationId,
      businessDayId,
      entryDate,
      supplierId: supplier.id,
      invoiceNumber: cmd.invoiceNumber ?? null,
      amount: String(headerTotals.grand),
      taxableAmount: String(headerTotals.taxable),
      cgstTotal: String(headerTotals.cgst),
      sgstTotal: String(headerTotals.sgst),
      igstTotal: String(headerTotals.igst),
      vatTotal: String(headerTotals.vat),
      cessTotal: String(headerTotals.cess),
      notes: cmd.notes ?? null,
      createdAt: now,
    };
    await this.deps.purchases.save(purchase);
    await this.deps.purchaseItems.saveMany(items);

    // Recompute each product's rolling weighted-average cost BEFORE persisting the
    // new stock movements, so on-hand quantity reflects the pre-purchase state:
    //   newCost = (onHandQty × oldCost + Σ purchased value) / (onHandQty + purchased qty)
    // A negative on-hand (oversold) is floored to 0 so it can't distort the blend;
    // when the resulting quantity is 0 we keep the prior cost. (FB1 → COGS.)
    for (const [productId, agg] of costAgg) {
      const onHand = await this.deps.stock.currentQuantityForProduct(ctx.organizationId, productId);
      const baseQty = Math.max(onHand, 0);
      const newQty = baseQty + agg.qty;
      const newCost = newQty > 0 ? (baseQty * agg.oldCost + agg.value) / newQty : agg.oldCost;
      await this.deps.products.updateCostBasis(
        productId,
        String(round4(newCost)),
        ctx.organizationId,
      );
    }

    if (movements.length > 0) await this.deps.stock.saveMany(movements);

    // The payable moves no money (no Funding Account); it is dated on the
    // purchase's anchor date: Entry Date for fuel Office Records, Business Date
    // for product stock purchases.
    const payable: SupplierTransaction = {
      id: ctx.ids.newId(),
      organizationId: ctx.organizationId,
      stationId,
      entryDate: payableDate,
      supplierId: supplier.id,
      transactionType: 'Purchase',
      amount: String(headerTotals.grand),
      fundingAccountId: null,
      referenceType: 'PURCHASE',
      referenceId: purchase.id,
      notes: cmd.invoiceNumber ?? null,
      createdAt: now,
    };
    await this.deps.supplierTxns.save(payable);

    const events: DomainEvent[] = [
      eventFromContext(ctx, {
        eventType: BusinessEvents.PURCHASE_CREATED,
        aggregateType: 'Purchase',
        aggregateId: purchase.id,
        stationId,
        businessDayId,
        payload: {
          purchaseId: purchase.id,
          supplierId: supplier.id,
          amount: purchase.amount,
          entryDate,
          lineCount: items.length,
        },
        presentation: {
          templateId: 'purchase.v1',
          values: {
            supplierName: supplier.name,
            lineCount: items.length,
            amount: Number(purchase.amount),
          },
        },
      }),
      ...(!fuelPurchase
        ? items.map((it) =>
            eventFromContext(ctx, {
              eventType: BusinessEvents.GOODS_RECEIVED,
              aggregateType: 'Purchase',
              aggregateId: purchase.id,
              stationId,
              businessDayId,
              payload: {
                purchaseId: purchase.id,
                productId: it.productId,
                quantity: Number(it.quantity),
              },
              presentation: {
                templateId: 'goods-received.v1',
                values: {
                  quantity: Number(it.quantity),
                  unit: 'units',
                  productName: productNames.get(it.productId) ?? 'product',
                  supplierName: supplier.name,
                },
              },
            }),
          )
        : []),
      eventFromContext(ctx, {
        eventType: BusinessEvents.SUPPLIER_INVOICE_CREATED,
        aggregateType: 'Supplier',
        aggregateId: supplier.id,
        stationId,
        businessDayId,
        payload: {
          purchaseId: purchase.id,
          supplierId: supplier.id,
          amount: purchase.amount,
          entryDate,
        },
        presentation: {
          templateId: 'supplier-invoice.v1',
          values: {
            invoiceNumber: purchase.invoiceNumber ?? purchase.documentNumber,
            supplierName: supplier.name,
            amount: Number(purchase.amount),
          },
        },
      }),
    ];
    await this.deps.events.publish(events);

    return ok({ purchase, items, movements, payable });
  }
}
