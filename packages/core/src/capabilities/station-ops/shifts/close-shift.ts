import { z } from 'zod';
import {
  RecordExpense,
  type Expense,
  type RecordExpenseDeps,
} from '../../finance/expenses/index.js';
import {
  BusinessEvents,
  err,
  eventFromContext,
  invariantViolation,
  notFoundError,
  ok,
  validationError,
} from '../../../kernel/index.js';
import type { EventPublisher, ExecutionContext, Result, UseCase } from '../../../kernel/index.js';
import type {
  CloseShiftContextReader,
  NozzleReadingRepository,
  Shift,
  ShiftReconciliationTotals,
  ShiftRepository,
  ShiftSummaryProjector,
  ShiftSummaryWriter,
  StockMovementInput,
  StockMovementWriter,
  OpenShiftLockRepository,
} from './ports.js';
import {
  CASH_VARIANCE_MODEL_TWO_LEVEL,
  denominationCountSchema,
  computeShiftCloseCash,
  drawerKey,
  HANDOVER_CASH_DRAWER_SOURCE,
  round2,
  roundQty,
  resolveEntryDate,
} from '@pump/shared';
import type { CloseCashDrop } from '@pump/shared';

/**
 * The office's expected cash at shift close (#287, ADR 0005). It is built from
 * the cash each Drawer **declared** at Handover (Σ Opening Floats + received
 * cash sales − Handover drops), less any drop at close that names no Drawer.
 * Attendant shortages are judged separately at Handover (attendant variance),
 * so this measures office counting only. One formula for close and live status.
 */
export function expectedShiftDrawerCash(
  totals: Pick<ShiftReconciliationTotals, 'openingFloat' | 'cashSales' | 'handoverCashDrops'>,
  unassignedCloseCashDrops = 0,
): number {
  return (
    totals.openingFloat + totals.cashSales - totals.handoverCashDrops - unassignedCloseCashDrops
  );
}

export { computeShiftCloseCash } from '@pump/shared';
export type { CloseCashDrop, ShiftCloseCash } from '@pump/shared';

export interface CloseShiftCommand {
  shiftId: string;
  closingCash: number | string;
  /** Note and coin counts behind the office safe count. */
  denominationCount?: Record<string, number> | null;
  nozzleReadings?: { nozzleId: string; closingReading: number }[];
  /** @deprecated drop at close naming no Drawer; use closeCashDrops. */
  cashDrops?: number | string;
  closeCashDrops?: CloseCashDrop[];
  notes?: string;
}

const schema = z
  .object({
    shiftId: z.string().min(1, 'shiftId is required'),
    closingCash: z.coerce.number().min(0, 'closingCash must be >= 0'),
    denominationCount: denominationCountSchema.nullable().optional(),
    nozzleReadings: z
      .array(z.object({ nozzleId: z.string().min(1), closingReading: z.coerce.number().min(0) }))
      .optional(),
    cashDrops: z.coerce.number().min(0).optional(),
    closeCashDrops: z
      .array(
        z
          .object({
            attendantId: z.string().min(1).nullish(),
            duId: z.string().min(1).nullish(),
            amount: z.coerce.number().positive(),
          })
          .refine((d) => !d.attendantId === !d.duId, {
            message: 'A drop names a Drawer with both attendantId and duId, or neither',
          }),
      )
      .max(50)
      .optional(),
    notes: z.string().max(500).optional(),
  })
  .strict();

export interface CloseShiftDeps {
  drawerExpenses?: Omit<RecordExpenseDeps, 'events'> & {
    cashAccount(organizationId: string, stationId: string): Promise<string>;
    postAndLink(handoverExpenseId: string, expense: Expense): Promise<void>;
  };
  /** One consolidated read for shift + readings + nozzles + totals + credit sales (#229). */
  context: CloseShiftContextReader;
  shifts: ShiftRepository;
  openShiftLocks: Pick<OpenShiftLockRepository, 'releaseForShift'>;
  nozzleReadings: NozzleReadingRepository;
  stockMovements: StockMovementWriter;
  summaries: ShiftSummaryWriter;
  /**
   * Optional presentation projector: when provided, the persisted summary is the
   * FULL projected snapshot, written ONCE — instead of the caller re-projecting
   * and re-saving after the fact (two extra statements on the close path, #229).
   */
  projector?: ShiftSummaryProjector;
  events: EventPublisher;
}

export interface CloseShiftResult {
  shift: Shift;
  snapshot: Record<string, unknown>;
  /** Drawer cash sales from the reconciliation — typed for downstream ledger
   *  posting, so callers need not dig through the (projected) snapshot. */
  cashSales: number;
}

/**
 * Close an open shift: finalize nozzle readings (volume = closing - opening),
 * record fuel SALE stock movements, run the two-level cash reconciliation
 * (attendant variance at Handover + office count variance, #287; office money
 * never enters a Drawer, ADR 0005), persist an immutable shift summary,
 * and mark the shift CLOSED. Every Drawer must be handed over first.
 * Run inside runInTransaction.
 */
export class CloseShift implements UseCase<CloseShiftCommand, CloseShiftResult> {
  constructor(private readonly deps: CloseShiftDeps) {}

  async execute(
    input: CloseShiftCommand,
    ctx: ExecutionContext,
  ): Promise<Result<CloseShiftResult>> {
    const p = schema.safeParse(input);
    if (!p.success)
      return err(validationError('Invalid CloseShift command', { issues: p.error.flatten() }));
    const cmd = p.data;

    const context = await this.deps.context.load(ctx.organizationId, cmd.shiftId);
    const shift = context.shift;
    if (!shift || shift.organizationId !== ctx.organizationId)
      return err(notFoundError('Shift', cmd.shiftId));
    if (shift.status !== 'OPEN')
      return err(
        invariantViolation('Shift is not open', { shiftId: shift.id, status: shift.status }),
      );

    const unknownDrop = (cmd.closeCashDrops ?? []).find(
      (d) =>
        drawerKey(d) !== '' && !context.totals.drawers.some((dr) => drawerKey(dr) === drawerKey(d)),
    );
    if (unknownDrop)
      return err(
        validationError('Cash drop names a drawer not on this shift', { drop: unknownDrop }),
      );

    const pending = context.totals.drawers.filter((d) => d.cashHandedOver === null);
    if (pending.length > 0)
      return err(
        invariantViolation('Every drawer must be handed over before closing the shift', {
          shiftId: shift.id,
          pendingDrawers: pending.map((d) => ({ attendantId: d.attendantId, duId: d.duId })),
        }),
      );

    const dbReadings = context.readings;
    const closingByNozzle = new Map(
      (cmd.nozzleReadings ?? []).map((r) => [r.nozzleId, r.closingReading]),
    );

    // Apply any provided closing readings — batched into ONE statement (#229).
    const closingUpdates: { id: string; closingReading: string; volumeSold: string }[] = [];
    for (const reading of dbReadings) {
      const provided = closingByNozzle.get(reading.nozzleId);
      if (provided === undefined) continue;
      const opening = Number(reading.openingReading);
      if (provided < opening) {
        return err(
          validationError(`Closing reading (${provided}) is below opening (${opening})`, {
            nozzleId: reading.nozzleId,
          }),
        );
      }
      const volume = provided - opening;
      closingUpdates.push({
        id: reading.id,
        closingReading: String(provided),
        volumeSold: String(volume),
      });
      reading.closingReading = String(provided);
      reading.volumeSold = String(volume);
    }
    if (closingUpdates.length > 0) {
      await this.deps.nozzleReadings.updateClosingMany(closingUpdates);
    }

    const nozzleMap = new Map(context.nozzles.map((n) => [n.id, n]));

    // Enriched readings + fuel sale stock movements.
    const enriched: Record<string, unknown>[] = [];
    const movements: StockMovementInput[] = [];
    const expenses = context.expenses ?? [];
    const cashDrawerExpenses = expenses.filter((e) => e.mode === 'CASH_DRAWER');
    const drawerExpenseTotal = round2(cashDrawerExpenses.reduce((s, e) => s + e.amount, 0));
    const ownUse = new Map<string, { volume: number; amount: number }>();
    let ownUseAmount = 0;
    let ownUseVolume = 0;
    for (const e of expenses) {
      if (e.mode !== 'STOCK_OWN_USE') continue;
      const nozzle = e.nozzleId ? nozzleMap.get(e.nozzleId) : null;
      if (
        !e.quantity ||
        !e.productId ||
        (e.nozzleId &&
          (!nozzle ||
            nozzle.productId !== e.productId ||
            !dbReadings.some((r) => r.nozzleId === e.nozzleId)))
      )
        return err(validationError('Invalid own use product or nozzle'));
      if (e.nozzleId) {
        const bucket = ownUse.get(e.nozzleId) ?? { volume: 0, amount: 0 };
        bucket.volume += e.quantity;
        bucket.amount += e.amount;
        ownUse.set(e.nozzleId, bucket);
        ownUseVolume += e.quantity;
      }
      ownUseAmount += e.amount;
      movements.push({
        shiftId: shift.id,
        businessDayId: shift.businessDayId,
        productId: e.productId,
        tankId: nozzle?.tankId ?? null,
        movementType: 'OWN_CONSUMPTION',
        quantity: String(-e.quantity),
        referenceType: 'handover_expense',
        referenceId: e.id,
        notes: e.note,
      });
    }
    let totalVolume = 0;
    let totalTesting = 0;
    let totalNetVolume = 0;
    let totalFuelSalesValue = 0;
    for (const reading of dbReadings) {
      const grossVolume = Number(reading.volumeSold);
      // Testing/calibration fuel is dispensed then returned to the tank: it is
      // neither a sale nor a stock loss, so net it out of sales value and stock.
      const testing = Math.min(Math.max(Number(reading.testingVolume ?? 0), 0), grossVolume);
      const own = ownUse.get(reading.nozzleId);
      const netVolume = roundQty(grossVolume - testing - (own?.volume ?? 0));
      if (netVolume < 0)
        return err(
          validationError('Own use exceeds net metered volume', { nozzleId: reading.nozzleId }),
        );
      const unitPrice = Number(reading.unitPrice ?? 0);
      const salesValue = netVolume * unitPrice;
      totalVolume += grossVolume;
      totalTesting += testing;
      totalNetVolume += netVolume;
      totalFuelSalesValue += salesValue;
      const nz = nozzleMap.get(reading.nozzleId);
      enriched.push({
        nozzleId: reading.nozzleId,
        productId: nz?.productId ?? null,
        openingReading: Number(reading.openingReading),
        closingReading: Number(reading.closingReading),
        volumeSold: grossVolume,
        grossVolume,
        ownUseVolume: roundQty(own?.volume ?? 0),
        ownUseAmount: round2(own?.amount ?? 0),
        testingVolume: testing,
        netVolume,
        unitPrice,
        salesValue,
      });
      if (netVolume > 0 && nz) {
        movements.push({
          shiftId: shift.id,
          businessDayId: shift.businessDayId,
          productId: nz.productId,
          tankId: nz.tankId,
          movementType: 'Sale',
          quantity: String(-netVolume),
          referenceType: 'reading',
          referenceId: reading.id,
          notes: 'Metered fuel sale',
        });
      }
    }
    if (movements.length > 0) {
      await this.deps.stockMovements.saveMany(movements);
    }

    // Drawer reconciliation (totals preloaded in the consolidated context read;
    // they aggregate money rows this use case never mutates).
    const totals = { ...context.totals, drawerExpenseTotal };
    // Two-level variance (#287, ADR 0005): opening cash is Σ Opening Floats;
    // the office expects what Drawers declared at Handover.
    const openingCash = totals.openingFloat;
    const closingCash = cmd.closingCash;
    const closeCash = computeShiftCloseCash(
      totals,
      closingCash,
      cmd.closeCashDrops ?? [],
      Number(cmd.cashDrops ?? 0),
    );
    const { expectedDrawerCash, cashVariance, attendantVariance } = closeCash;
    const closeCashDrops = closeCash.drawerCloseCashDrops + closeCash.unassignedCloseCashDrops;
    const cashDrops = totals.handoverCashDrops + closeCashDrops;

    // Credit sales with vehicle information for the immutable snapshot.
    const creditSalesRecords = context.creditSales;
    const creditSalesTotal = creditSalesRecords.reduce((sum, r) => sum + Number(r.amount), 0);

    const now = ctx.clock.now();
    const nowIso = now.toISOString();
    const unposted = cashDrawerExpenses.filter((e) => !e.postedExpenseId);
    if (unposted.length) {
      const deps = this.deps.drawerExpenses;
      if (!deps) return err(invariantViolation('Drawer expense posting unavailable'));
      const record = new RecordExpense({ ...deps, events: this.deps.events });
      const fundingAccountId = await deps.cashAccount(ctx.organizationId, shift.stationId);
      const timeZone = context.timeZone ?? ctx.timeZone;
      const entryDate = resolveEntryDate({ now, timeZone });
      for (const e of unposted) {
        const result = await record.execute(
          {
            stationId: shift.stationId,
            entryDate,
            fundingAccountId,
            categoryId: e.categoryId,
            amount: e.amount,
            description: e.note ?? 'Paid from drawer',
          },
          { ...ctx, timeZone, stationId: shift.stationId, businessDayId: null },
          { source: HANDOVER_CASH_DRAWER_SOURCE, shiftId: shift.id, handoverExpenseId: e.id },
        );
        if (!result.success) return result;
        await deps.postAndLink(e.id, result.data);
      }
    }
    const baseSnapshot: Record<string, unknown> = {
      generatedAt: nowIso,
      drawerExpenseTotal,
      ownUseVolume: roundQty(ownUseVolume),
      ownUseAmount: round2(ownUseAmount),
      cashVarianceModel: CASH_VARIANCE_MODEL_TWO_LEVEL,
      shiftId: shift.id,
      businessDayId: shift.businessDayId,
      openingCash,
      closingCash,
      cashDrops,
      handoverCashDrops: totals.handoverCashDrops,
      closeCashDrops,
      closeCashDropEntries: cmd.closeCashDrops ?? [],
      unassignedCloseCashDrops: closeCash.unassignedCloseCashDrops,
      drawers: closeCash.drawers,
      reconciliation: { ...totals, cashSales: closeCash.cashSales, drawers: closeCash.drawers },
      expectedDrawerCash,
      cashVariance,
      officeCountVariance: cashVariance,
      attendantVariance,
      readings: enriched,
      totalVolume,
      totalTesting,
      totalNetVolume,
      totalFuelSalesValue,
      creditSales: creditSalesRecords.map((r) => ({
        id: r.id,
        amount: r.amount,
        quantity: r.quantity,
        unitPrice: r.unitPrice,
        notes: r.notes,
        duId: r.duId,
        attendantId: r.attendantId,
        customerId: r.customerId,
        vehicleId: r.vehicleId,
        productId: r.productId,
        customerName: r.customerName,
        productName: r.productName,
        productCode: r.productCode,
        vehicleNumber: r.vehicleNumber,
      })),
      creditSalesTotal,
      notes: cmd.notes ?? null,
    };

    const closed: Shift = {
      ...shift,
      status: 'CLOSED',
      closedBy: ctx.actorId ?? 'system',
      closedAt: nowIso,
      closingCash: String(closingCash),
      denominationCount: cmd.denominationCount ?? null,
      updatedAt: nowIso,
    };

    // Project BEFORE persisting so the summary is written exactly once with its
    // final (presentation-enriched) content. projectShiftSummary is idempotent
    // over its own output, so downstream refreshes remain safe.
    const snapshot = this.deps.projector
      ? await this.deps.projector.project(closed, baseSnapshot)
      : baseSnapshot;
    await this.deps.summaries.save(shift.id, snapshot);
    await this.deps.shifts.save(closed);
    await this.deps.openShiftLocks.releaseForShift(ctx.organizationId, shift.stationId, shift.id);

    await this.deps.events.publish([
      eventFromContext(ctx, {
        eventType: BusinessEvents.CASH_DECLARED,
        aggregateType: 'Shift',
        aggregateId: shift.id,
        stationId: shift.stationId,
        businessDayId: shift.businessDayId,
        payload: {
          shiftId: shift.id,
          closingCash,
          expectedDrawerCash,
          cashVariance,
          attendantVariance,
        },
        presentation: {
          templateId: 'cash-declared.v1',
          values: { closingCash },
        },
        groupingRole: 'related',
      }),
      eventFromContext(ctx, {
        eventType: BusinessEvents.SHIFT_CLOSED,
        aggregateType: 'Shift',
        aggregateId: shift.id,
        stationId: shift.stationId,
        businessDayId: shift.businessDayId,
        payload: { shiftId: shift.id, totalVolume, totalFuelSalesValue, cashVariance },
        presentation: {
          templateId: 'shift-closed.v1',
          values: { cashVariance },
        },
        groupingRole: 'primary',
      }),
    ]);

    return ok({ shift: closed, snapshot, cashSales: closeCash.cashSales });
  }
}
