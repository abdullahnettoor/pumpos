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
  OpenShiftLockRepository,
  Shift,
  ShiftSetupReader,
  ShiftSummaryWriter,
} from './ports.js';
import { findShiftResourceConflicts, shiftResourceLocks } from './shift-resource-locks.js';
import {
  lockShiftWriteParents,
  lockedShiftOf,
  type ShiftWriteDeps,
} from './resolve-shift-write.js';
import type { StockVarianceRepository } from '../../inventory/index.js';

export interface ReopenShiftCommand {
  shiftId: string;
}

export interface HandoverPostingReverser {
  /**
   * Reverse shift-close stock movements and void linked Cash-from-Drawer Office
   * Expenses while reopening under the shift/station write locks.
   */
  reverseForShift(shift: Shift, ctx: ExecutionContext): Promise<Result<void>>;
}

export interface ReopenShiftDeps extends ShiftWriteDeps {
  shifts: ShiftWriteDeps['shifts'] & {
    hasNewerShiftForDus(
      organizationId: string,
      stationId: string,
      duIds: string[],
      openedAt: string,
      shiftId: string,
    ): Promise<boolean>;
  };
  setup: ShiftSetupReader;
  openShiftLocks: Pick<OpenShiftLockRepository, 'listByStation' | 'acquire'>;
  summaries: ShiftSummaryWriter;
  stockVariances: StockVarianceRepository;
  handoverPosting?: HandoverPostingReverser;
  events: EventPublisher;
}

/** Reopen a CLOSED shift for correction. Clears closing cash + summary snapshot. */
export class ReopenShift implements UseCase<ReopenShiftCommand, Shift> {
  constructor(private readonly deps: ReopenShiftDeps) {}

  async execute(input: ReopenShiftCommand, ctx: ExecutionContext): Promise<Result<Shift>> {
    if (!input?.shiftId) return err(validationError('shiftId is required'));
    const gate = this.deps.shiftWriteGate;
    // Lock the Shift whatever its day's status; the closed-day refusal is below.
    const parents = await lockShiftWriteParents(gate, ctx, input.shiftId, ['OPEN', 'CLOSED']);
    if (!parents.success) return parents;
    const locked = lockedShiftOf(parents.data, ctx, input.shiftId);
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
    if (businessDay.status === 'CLOSED') {
      return err(
        invariantViolation('Cannot reopen a Shift after its Business Day is closed', {
          shiftId: shift.id,
          businessDayId: businessDay.id,
        }),
      );
    }
    if (shift.status === 'OPEN')
      return err(invariantViolation('Shift is already open', { shiftId: shift.id }));
    if (shift.status !== 'CLOSED' && shift.status !== 'LOCKED')
      return err(
        invariantViolation('Only closed shifts can be reopened', {
          shiftId: shift.id,
          status: shift.status,
        }),
      );

    const { organizationId, stationId } = shift;
    const { staffAssignments, terminalLinks } = await this.deps.setup.loadSetupSnapshot(
      organizationId,
      shift.id,
    );
    const resources = shiftResourceLocks(staffAssignments, terminalLinks);
    const existingLocks = await this.deps.openShiftLocks.listByStation(organizationId, stationId);
    const conflicts = findShiftResourceConflicts(
      resources,
      existingLocks.filter((lock) => lock.shiftId !== shift.id),
    );
    if (conflicts.length > 0) {
      return err(
        invariantViolation(
          'Cannot reopen: one or more dispensers, attendants, or payment terminals are currently in another open shift',
          { shiftId: shift.id, conflicts },
        ),
      );
    }
    const duIds = resources
      .filter((resource) => resource.resourceType === 'DU')
      .map((resource) => resource.resourceId);
    if (
      await this.deps.shifts.hasNewerShiftForDus(
        organizationId,
        stationId,
        duIds,
        shift.openedAt,
        shift.id,
      )
    ) {
      return err(
        invariantViolation(
          'Cannot reopen: a newer shift has already used one or more of these dispensers',
          { shiftId: shift.id, duIds },
        ),
      );
    }
    // A tank dip attributed to this shift pins its stock reconciliation.
    if (await this.deps.stockVariances.existsForShift(shift.id)) {
      return err(
        invariantViolation('Cannot reopen: the Shift has an attributed Tank Dip', {
          shiftId: shift.id,
        }),
      );
    }
    const nowIso = ctx.clock.now().toISOString();
    const reopened: Shift = {
      ...shift,
      openingCash: await gate.readOpeningCash(shift.id),
      status: 'OPEN',
      closedBy: null,
      closedAt: null,
      lockedAt: null,
      closingCash: null,
      updatedAt: nowIso,
    };
    await this.deps.shifts.save(reopened);
    await this.deps.openShiftLocks.acquire(shift.id, organizationId, stationId, resources);
    await this.deps.summaries.deleteForShift(shift.id);
    if (this.deps.handoverPosting) {
      const reversed = await this.deps.handoverPosting.reverseForShift(reopened, ctx);
      if (!reversed.success) return reversed;
    }

    await this.deps.events.publish([
      eventFromContext(ctx, {
        eventType: BusinessEvents.SHIFT_REOPENED,
        aggregateType: 'Shift',
        aggregateId: shift.id,
        stationId: shift.stationId,
        businessDayId: shift.businessDayId,
        payload: { shiftId: shift.id },
      }),
    ]);

    return ok(reopened);
  }
}
