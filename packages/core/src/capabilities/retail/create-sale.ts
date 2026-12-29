import { z } from 'zod';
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
  DomainEvent,
  EventPublisher,
  ExecutionContext,
  DocumentNumberGenerator,
  Result,
  UseCase,
  TenantReferenceReader,
} from '../../kernel/index.js';
import {
  resolveShiftBusinessDayWrite,
  type ShiftAssignmentReader,
  type ShiftWriteDeps,
} from '../station-ops/shifts/index.js';
import { validateShiftAttribution } from '../station-ops/shifts/validate-shift-attribution.js';
import type { StockMovement, StockMovementRepository } from '../inventory/index.js';
import type { CustomerLedgerRepository } from '../crm/collections/index.js';
import type { CustomerRepository } from '../crm/customers/index.js';
import type { ProductRepository } from '../station-setup/products/index.js';
import { splitSaleLineTax } from './sale-tax.js';
import { isInterState } from '../finance/tax/index.js';
import type {
  Sale,
  SaleBuyerDetails,
  SaleLine,
  SalePaymentMethod,
  SaleRepository,
  SaleType,
} from './ports.js';

export interface SaleLineInput {
  productId: string;
  quantity: number | string;
  unitPrice: number | string;
  discountAmount?: number | string;
  taxAmount?: number | string;
  /** Present for fuel lines: the tank stock decrements from. */
  tankId?: string | null;
}

export interface CreateSaleCommand {
  shiftId: string;
  paymentMethod: SalePaymentMethod;
  lines: SaleLineInput[];
  customerId?: string | null;
  vehicleId?: string | null;
  /** Operator who made the sale; defaults to the acting user when omitted. */
  attendantId?: string | null;
  /** Optional Dispenser attribution to verify against the target Shift. */
  duId?: string | null;
  /** Ad-hoc buyer bill-to when the sale is not linked to a saved customer. */
  buyerDetails?: SaleBuyerDetails | null;
  notes?: string;
  /** Station GST state — supplier side of place of supply (T5). */
  supplierStateCode?: string | null;
}

const lineSchema = z.object({
  productId: z.string().min(1),
  quantity: z.coerce.number().positive(),
  unitPrice: z.coerce.number().min(0),
  discountAmount: z.coerce.number().min(0).optional(),
  taxAmount: z.coerce.number().min(0).optional(),
  tankId: z.string().nullish(),
});
const schema = z.object({
  shiftId: z.string().min(1, 'shiftId is required'),
  paymentMethod: z.enum(['Cash', 'Card', 'UPI', 'Credit']),
  lines: z.array(lineSchema).min(1, 'at least one line is required'),
  customerId: z.string().min(1).nullish(),
  vehicleId: z.string().nullish(),
  attendantId: z.string().min(1).nullish(),
  duId: z.string().min(1).nullish(),
  buyerDetails: z
    .object({
      name: z.string().trim().min(1).max(255),
      phone: z.string().max(50).nullish(),
      gstin: z.string().max(20).nullish(),
      stateCode: z.string().max(2).nullish(),
    })
    .nullish(),
  notes: z.string().max(500).optional(),
  supplierStateCode: z.string().max(10).nullish(),
});

export interface CreateSaleDeps extends ShiftWriteDeps {
  sales: SaleRepository;
  stock: StockMovementRepository;
  ledger: CustomerLedgerRepository;
  customers: CustomerRepository;
  references: TenantReferenceReader;
  shiftAssignments: ShiftAssignmentReader;
  /** Optional (T5): resolves each line's tax category + rates to freeze the split. */
  products?: ProductRepository;
  docNumbers: DocumentNumberGenerator;
  events: EventPublisher;
}

export interface CreateSaleResult {
  sale: Sale;
  lines: SaleLine[];
}

/**
 * Create a retail sale (merchandise and/or fuel) in one unified model. Decrements
 * inventory for every line, records a customer-ledger debit when paid on credit,
 * and stamps the payment method so drawer reconciliation can sum cash sales.
 * A "credit sale" is simply a sale with paymentMethod = Credit. Run inside
 * runInTransaction.
 */
export class CreateSale implements UseCase<CreateSaleCommand, CreateSaleResult> {
  constructor(private readonly deps: CreateSaleDeps) {}

  /** Also used before the route's optional Customer creation in this transaction. */
  async validateReferences(
    input: CreateSaleCommand,
    ctx: ExecutionContext,
    stationId: string,
  ): Promise<Result<void>> {
    const parsed = schema.safeParse(input);
    if (!parsed.success)
      return err(validationError('Invalid CreateSale command', { issues: parsed.error.flatten() }));
    const cmd = parsed.data;
    for (const line of cmd.lines) {
      const product = await requireTenantReference(
        this.deps.references,
        ctx.organizationId,
        'Product',
        line.productId,
      );
      if (!product.success) return product;
      const tank = await requireTenantReference(
        this.deps.references,
        ctx.organizationId,
        'Tank',
        line.tankId,
        { stationId, productId: line.productId },
      );
      if (!tank.success) return tank;
    }
    for (const [kind, id] of [
      ['Vehicle', cmd.vehicleId],
      ['Attendant', cmd.attendantId ?? ctx.actorId],
      ['Dispenser', cmd.duId],
    ] as const) {
      const check = await requireTenantReference(
        this.deps.references,
        ctx.organizationId,
        kind,
        id,
        { customerId: cmd.customerId, stationId },
      );
      if (!check.success) return check;
    }
    return ok(undefined);
  }

  async execute(
    input: CreateSaleCommand,
    ctx: ExecutionContext,
  ): Promise<Result<CreateSaleResult>> {
    const p = schema.safeParse(input);
    if (!p.success)
      return err(validationError('Invalid CreateSale command', { issues: p.error.flatten() }));
    const cmd = p.data;

    if (cmd.paymentMethod === 'Credit' && !cmd.customerId) {
      return err(validationError('A credit sale requires a customerId'));
    }

    const eligibility = await resolveShiftBusinessDayWrite(
      this.deps.shiftWriteGate,
      ctx,
      cmd.shiftId,
      'STOCK',
    );
    if (!eligibility.success) return eligibility;
    const shift = eligibility.data.shift;
    if (shift.status !== 'OPEN')
      return err(
        invariantViolation('Shift is not open', { shiftId: shift.id, status: shift.status }),
      );

    let buyerStateCode: string | null = cmd.buyerDetails?.stateCode ?? null;
    if (cmd.customerId) {
      const customer = await this.deps.customers.findById(cmd.customerId, ctx.organizationId);
      if (!customer || customer.organizationId !== ctx.organizationId)
        return err(notFoundError('Customer', cmd.customerId));
      buyerStateCode =
        ((customer.metadata as Record<string, any> | null)?.stateCode as string | undefined) ??
        null;
    }

    const references = await this.validateReferences(cmd, ctx, shift.stationId);
    if (!references.success) return references;

    const attribution = await validateShiftAttribution(
      this.deps.shiftAssignments,
      shift,
      {
        duId: cmd.duId,
        attendantId:
          cmd.attendantId ?? (ctx.actorSnapshot?.role === 'Attendant' ? ctx.actorId : undefined),
      },
      cmd.lines.every((line) => !line.tankId),
    );
    if (!attribution.success) return attribution;

    const now = ctx.clock.now().toISOString();
    const saleId = ctx.ids.newId();

    let subtotal = 0;
    let taxTotal = 0;
    let total = 0;
    let hasFuel = false;
    let hasItem = false;
    const lines: SaleLine[] = [];
    const movements: StockMovement[] = [];

    // T5 — place of supply. A saved customer's state makes the sale inter-state;
    // a walk-in has none, so it stays intra-state (CGST+SGST).
    const interState = isInterState({
      supplierStateCode: cmd.supplierStateCode,
      buyerStateCode: buyerStateCode,
    });

    for (const line of cmd.lines) {
      const qty = line.quantity;
      const discount = line.discountAmount ?? 0;
      const tax = line.taxAmount ?? 0;
      const lineSubtotal = qty * line.unitPrice - discount;
      const lineTotal = lineSubtotal + tax;
      subtotal += lineSubtotal;
      taxTotal += tax;
      total += lineTotal;

      // The gross is what the customer pays for this line; the split is
      // extracted from it, so the line total is never altered by taxing.
      const product = this.deps.products
        ? await this.deps.products.findById(line.productId, ctx.organizationId)
        : null;
      const split = splitSaleLineTax(
        lineTotal,
        product && product.organizationId === ctx.organizationId ? product : null,
        interState,
      );

      lines.push({
        id: ctx.ids.newId(),
        saleId,
        productId: line.productId,
        quantity: String(qty),
        unitPrice: String(line.unitPrice),
        discountAmount: String(discount),
        taxAmount: String(tax),
        lineTotal: String(lineTotal),
        ...split,
        createdAt: now,
      });

      if (line.tankId) hasFuel = true;
      else hasItem = true;

      movements.push({
        id: ctx.ids.newId(),
        shiftId: shift.id,
        businessDayId: shift.businessDayId,
        productId: line.productId,
        tankId: line.tankId ?? null,
        movementType: 'Sale',
        quantity: String(-qty),
        referenceType: 'SALE',
        referenceId: saleId,
        notes: null,
        createdAt: now,
      });
    }

    const saleType: SaleType = hasFuel && hasItem ? 'Mixed' : hasFuel ? 'Fuel' : 'Product';
    const attendantId = cmd.attendantId ?? ctx.actorId ?? null;
    const documentNumber = await this.deps.docNumbers.next('SALE');
    const sale: Sale = {
      id: saleId,
      documentNumber,
      shiftId: shift.id,
      businessDayId: shift.businessDayId,
      saleType,
      captureMechanism: 'POS',
      paymentMethod: cmd.paymentMethod,
      customerId: cmd.customerId ?? null,
      vehicleId: cmd.vehicleId ?? null,
      attendantId,
      subtotalAmount: String(subtotal),
      taxAmount: String(taxTotal),
      totalAmount: String(total),
      nonCashAmount: '0',
      buyerDetails: !cmd.customerId && cmd.buyerDetails ? cmd.buyerDetails : null,
      notes: cmd.notes ?? null,
      createdAt: now,
      updatedAt: now,
    };

    await this.deps.sales.save(sale, lines);
    await this.deps.stock.saveMany(movements);

    if (cmd.paymentMethod === 'Credit' && cmd.customerId) {
      await this.deps.ledger.save({
        id: ctx.ids.newId(),
        shiftId: shift.id,
        businessDayId: shift.businessDayId,
        customerId: cmd.customerId,
        vehicleId: cmd.vehicleId ?? null,
        productId: null,
        attendantId,
        transactionType: 'Credit Sale',
        amount: String(total),
        quantity: null,
        unitPrice: null,
        referenceType: 'SALE',
        referenceId: saleId,
        notes: cmd.notes ?? null,
        createdAt: now,
      });
    }

    const events: DomainEvent[] = [
      eventFromContext(ctx, {
        eventType: BusinessEvents.RETAIL_SALE_CREATED,
        aggregateType: 'Sale',
        aggregateId: saleId,
        stationId: shift.stationId,
        businessDayId: shift.businessDayId,
        payload: {
          saleId,
          saleType,
          paymentMethod: cmd.paymentMethod,
          totalAmount: sale.totalAmount,
          customerId: sale.customerId,
        },
        presentation: {
          templateId: 'retail-sale.amount.v1',
          values: { amount: Number(sale.totalAmount), paymentMethod: cmd.paymentMethod },
        },
        groupingRole: cmd.paymentMethod === 'Credit' ? 'related' : 'primary',
      }),
    ];
    if (hasFuel) {
      events.push(
        eventFromContext(ctx, {
          eventType: BusinessEvents.FUEL_SALE_RECORDED,
          aggregateType: 'Sale',
          aggregateId: saleId,
          stationId: shift.stationId,
          businessDayId: shift.businessDayId,
          payload: { saleId },
          groupingRole: 'related',
        }),
      );
    }
    if (cmd.paymentMethod === 'Credit') {
      events.push(
        eventFromContext(ctx, {
          eventType: BusinessEvents.CREDIT_SALE_CREATED,
          aggregateType: 'Customer',
          aggregateId: cmd.customerId as string,
          stationId: shift.stationId,
          businessDayId: shift.businessDayId,
          payload: { saleId, customerId: cmd.customerId, amount: sale.totalAmount },
          groupingRole: 'primary',
        }),
      );
    }
    await this.deps.events.publish(events);

    return ok({ sale, lines });
  }
}
