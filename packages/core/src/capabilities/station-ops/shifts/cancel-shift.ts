import { can, cancelShiftCommandSchema } from '@pump/shared';
import {
  actorPrincipal,
  BusinessEvents,
  err,
  eventFromContext,
  forbiddenError,
  invariantViolation,
  notFoundError,
  ok,
  validationError,
} from '../../../kernel/index.js';
import type {
  DomainEvent,
  EventPublisher,
  ExecutionContext,
  Result,
  UseCase,
} from '../../../kernel/index.js';
import type { ShiftPlanRepository } from '../shift-plans/ports.js';
import type {
  CancelShiftStateReader,
  Shift,
  CancelledShiftSetupSnapshot,
  OpenShiftLockRepository,
} from './ports.js';
import {
  lockShiftWriteParents,
  lockedShiftOf,
  type ShiftWriteDeps,
} from './resolve-shift-write.js';

export interface CancelShiftCommand {
  shiftId: string;
  reason: string;
}

export interface CancelShiftDeps extends ShiftWriteDeps {
  openShiftLocks: Pick<OpenShiftLockRepository, 'releaseForShift'>;
  cancelState: CancelShiftStateReader;
  shiftPlans?: Pick<ShiftPlanRepository, 'reopenFromCancelledShift'>;
  events: EventPublisher;
}

export interface CancelShiftResult {
  shift: Shift;
  setupSnapshot: CancelledShiftSetupSnapshot;
}

/**
 * Cancel an OPEN shift that is still in zero state (no operational activity
 * recorded yet). Marks status = 'CANCELLED' with audit metadata, releases the
 * resource locks so a corrected shift can be opened right
 * away, keeps the parent Business Day row intact, and returns the shift's setup
 * snapshot to power "Cancel & Re-open" pre-fill in the UI.
 */
export class CancelShift implements UseCase<CancelShiftCommand, CancelShiftResult> {
  constructor(private readonly deps: CancelShiftDeps) {}

  async execute(
    input: CancelShiftCommand,
    ctx: ExecutionContext,
  ): Promise<Result<CancelShiftResult>> {
    const parsed = cancelShiftCommandSchema.safeParse(input);
    if (!parsed.success) {
      return err(
        validationError(parsed.error.issues[0]?.message ?? 'Invalid cancel shift command', {
          issues: parsed.error.issues,
        }),
      );
    }
    const { shiftId, reason } = parsed.data;

    const principal = actorPrincipal(ctx);
    if (principal && !can(principal, 'shifts.open')) {
      return err(
        forbiddenError('Insufficient permissions to cancel a shift', {
          requiredPermission: 'shifts.open',
        }),
      );
    }

    const gate = this.deps.shiftWriteGate;
    // Lock Station -> Business Day -> Shift across OPEN/CLOSED days so a
    // cancelled-shift attempt on a closed day reports the lifecycle error clearly.
    const parents = await lockShiftWriteParents(gate, ctx, shiftId, ['OPEN', 'CLOSED']);
    if (!parents.success) return parents;
    const locked = lockedShiftOf(parents.data, ctx, shiftId);
    if (!locked.success) return locked;
    const shift = locked.data;
    const businessDay = parents.data.locked.businessDay;
    if (
      !businessDay ||
      businessDay.organizationId !== ctx.organizationId ||
      businessDay.stationId !== shift.stationId
    ) {
      return err(notFoundError('BusinessDay', shift.businessDayId));
    }

    if (shift.status === 'CANCELLED') {
      return err(
        invariantViolation('Shift is already cancelled', {
          shiftId: shift.id,
          status: shift.status,
        }),
      );
    }
    if (shift.status !== 'OPEN') {
      return err(
        invariantViolation('Only open shifts can be cancelled', {
          shiftId: shift.id,
          status: shift.status,
        }),
      );
    }

    const counts = await this.deps.cancelState.countActivity(
      ctx.organizationId,
      shift.stationId,
      shift.id,
    );
    const blockers = [
      counts.handovers > 0 ? `${counts.handovers} handover(s)` : null,
      counts.sales > 0 ? `${counts.sales} sale(s)` : null,
      counts.customerTransactions > 0
        ? `${counts.customerTransactions} customer transaction(s)`
        : null,
      counts.ledgerEntries > 0 ? `${counts.ledgerEntries} ledger entry(ies)` : null,
      counts.stockMovements > 0 ? `${counts.stockMovements} stock movement(s)` : null,
    ].filter((part): part is string => part !== null);

    if (blockers.length > 0) {
      return err(
        invariantViolation(
          `Cannot cancel shift because it already has recorded activity (${blockers.join(', ')}). Use Edit Shift Setup instead.`,
          { shiftId: shift.id, activityCounts: counts },
        ),
      );
    }

    const [openingCash, setup] = await Promise.all([
      gate.readOpeningCash(shift.id),
      this.deps.cancelState.loadSetupSnapshot(ctx.organizationId, shift.id),
    ]);

    const nowIso = ctx.clock.now().toISOString();
    const cancelled: Shift = {
      ...shift,
      openingCash,
      status: 'CANCELLED',
      cancelledAt: nowIso,
      cancelledBy: ctx.actorId ?? null,
      cancelReason: reason,
      updatedAt: nowIso,
    };
    await this.deps.shifts.save(cancelled);
    await this.deps.openShiftLocks.releaseForShift(ctx.organizationId, shift.stationId, shift.id);
    const reopenedPlan = this.deps.shiftPlans
      ? await this.deps.shiftPlans.reopenFromCancelledShift(
          ctx.organizationId,
          shift.id,
          ctx.actorId ?? null,
          nowIso,
        )
      : null;

    const events: DomainEvent[] = [
      eventFromContext(ctx, {
        eventType: BusinessEvents.SHIFT_CANCELLED,
        aggregateType: 'Shift',
        aggregateId: shift.id,
        stationId: shift.stationId,
        businessDayId: shift.businessDayId,
        payload: { shiftId: shift.id, businessDayId: shift.businessDayId, reason },
        presentation: {
          templateId: 'shift-cancelled.v1',
          values: { reason },
        },
      }),
    ];
    if (reopenedPlan) {
      events.push(
        eventFromContext(ctx, {
          eventType: BusinessEvents.SHIFT_PLAN_UPDATED,
          aggregateType: 'shift_plan',
          aggregateId: reopenedPlan.id,
          stationId: reopenedPlan.stationId,
          businessDayId: shift.businessDayId,
          payload: {
            planId: reopenedPlan.id,
            previousStatus: 'OPENED',
            status: 'PLANNED',
            reason: 'shift_cancelled',
            cancelledShiftId: shift.id,
          },
        }),
      );
    }
    await this.deps.events.publish(events);

    return ok({
      shift: cancelled,
      setupSnapshot: {
        shiftTemplateId: shift.shiftTemplateId,
        businessDate: businessDay.businessDate,
        staffAssignments: setup.staffAssignments,
        terminalLinks: setup.terminalLinks,
      },
    });
  }
}
