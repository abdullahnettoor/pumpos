import { z } from 'zod';
import { isValidBusinessDate, resolveBusinessDate } from '@pump/shared';
import {
  BusinessEvents,
  conflictError,
  err,
  eventFromContext,
  invariantViolation,
  notFoundError,
  ok,
  validationError,
  requireTenantReference,
} from '../../../kernel/index.js';
import type {
  DomainEvent,
  EventPublisher,
  ExecutionContext,
  Result,
  UseCase,
  TenantReferenceReader,
} from '../../../kernel/index.js';
import type { BusinessDay, BusinessDayWriteRepository } from '../business-days/index.js';
import type { ShiftPlanRepository } from '../shift-plans/ports.js';
import type { NozzleRepository } from '../../station-setup/nozzles/index.js';
import type { FuelPriceRepository } from '../../station-setup/pricing/index.js';
import type {
  NozzleReadingRepository,
  OpenShiftLockRepository,
  Shift,
  ShiftRepository,
  StaffAssignmentInput,
  TerminalLinkInput,
} from './ports.js';
import { prepareSeededNozzleReadings } from './seed-nozzle-readings.js';
import {
  findShiftResourceConflicts,
  shiftResourceConflictError,
  shiftResourceLocks,
} from './shift-resource-locks.js';

export interface OpenShiftCommand {
  stationId: string;
  shiftTemplateId: string;
  /** Business day this shift anchors to (YYYY-MM-DD). Defaults to today. */
  businessDate?: string;
  staffAssignments?: StaffAssignmentInput[];
  /** In-service dispensers explicitly turned off for this shift (#848). */
  skippedDuIds?: string[];
  terminalLinks?: TerminalLinkInput[];
  /** Optional originating shift plan id (#902). */
  planId?: string;
  initialReadings?: { nozzleId: string; openingReading: number }[];
}

const schema = z.object({
  stationId: z.string().min(1, 'stationId is required'),
  shiftTemplateId: z.string().min(1, 'shiftTemplateId is required'),
  businessDate: z
    .string()
    .refine(isValidBusinessDate, 'businessDate must be a valid YYYY-MM-DD date')
    .optional(),
  staffAssignments: z
    .array(
      z.object({
        userId: z.string().min(1),
        duId: z.string().min(1),
        openingFloat: z.coerce.number().finite().min(0, 'openingFloat must be >= 0').default(0),
      }),
    )
    .optional(),
  skippedDuIds: z.array(z.string().min(1)).optional(),
  terminalLinks: z
    .array(z.object({ terminalId: z.string().min(1), duId: z.string().nullish() }))
    .optional(),
  planId: z.string().uuid('planId must be a valid UUID').optional(),
  initialReadings: z
    .array(z.object({ nozzleId: z.string().min(1), openingReading: z.coerce.number().min(0) }))
    .optional(),
});

/**
 * The dispensers a station is actually running on.
 *
 * A dispenser out of service is not a lesser dispenser — for the length of a
 * shift it does not exist: nobody is accountable for it, and its nozzles are
 * not read. Both of those are decisions this use-case has to make, so it has
 * to be able to ask.
 */
export interface InServiceDispenserReader {
  listInServiceIds(organizationId: string, stationId: string): Promise<string[]>;
}

/**
 * Who may be put on a dispenser at this station. Must agree with the staff
 * list the shift-open form offers, or the form offers people the open refuses.
 * Returns the subset of `userIds` that are assignable.
 */
export interface StaffDirectory {
  findAssignableUserIds(
    organizationId: string,
    stationId: string,
    userIds: string[],
  ): Promise<Set<string>>;
}

/**
 * The names of fuels, to say which ones block the open (#630). Returns the
 * names it knows; an id it does not know is named by the caller's fallback.
 */
export interface FuelNameReader {
  findNames(organizationId: string, productIds: string[]): Promise<Map<string, string>>;
}

export interface OpenShiftDeps {
  references: TenantReferenceReader;
  shifts: ShiftRepository;
  openShiftLocks: Pick<OpenShiftLockRepository, 'listByStation' | 'acquire'>;
  businessDays: BusinessDayWriteRepository;
  nozzles: NozzleRepository;
  nozzleReadings: NozzleReadingRepository;
  fuelPrices: FuelPriceRepository;
  dispensers: InServiceDispenserReader;
  staff: StaffDirectory;
  fuels: FuelNameReader;
  shiftPlans?: Pick<ShiftPlanRepository, 'findById' | 'markOpened'>;
  events: EventPublisher;
}

export interface OpenShiftResult {
  shift: Shift;
  businessDay: BusinessDay;
}

/**
 * Open an operating shift for a station. Ensures an OPEN business day exists
 * (opening the first shift of the day opens the day), reserves its DUs,
 * Attendants and Payment Terminals, and seeds each nozzle's opening
 * reading from its last closing reading (or the provided initial reading).
 *
 * Run inside a transaction (runInTransaction) so all writes + events are atomic.
 */
export class OpenShift implements UseCase<OpenShiftCommand, OpenShiftResult> {
  constructor(private readonly deps: OpenShiftDeps) {}

  async execute(input: OpenShiftCommand, ctx: ExecutionContext): Promise<Result<OpenShiftResult>> {
    const p = schema.safeParse(input);
    if (!p.success)
      return err(validationError('Invalid OpenShift command', { issues: p.error.flatten() }));
    const cmd = p.data;

    for (const [kind, id] of [
      ['Station', cmd.stationId],
      ['Shift Template', cmd.shiftTemplateId],
    ] as const) {
      const check = await requireTenantReference(
        this.deps.references,
        ctx.organizationId,
        kind,
        id,
      );
      if (!check.success) return check;
    }
    // Templates are Organization-wide; Terminals and DUs belong to this Station.
    for (const link of cmd.terminalLinks ?? []) {
      for (const [kind, id] of [
        ['Payment Terminal', link.terminalId],
        ['Dispenser', link.duId],
      ] as const) {
        const check = await requireTenantReference(
          this.deps.references,
          ctx.organizationId,
          kind,
          id,
          { stationId: cmd.stationId },
        );
        if (!check.success) return check;
      }
    }

    await this.deps.businessDays.lockStation(ctx.organizationId, cmd.stationId);
    if (cmd.planId) {
      if (!this.deps.shiftPlans) {
        return err(invariantViolation('Shift plan repository is not configured'));
      }
      const plan = await this.deps.shiftPlans.findById(ctx.organizationId, cmd.planId, {
        forUpdate: true,
      });
      if (!plan || plan.stationId !== cmd.stationId) {
        return err(notFoundError('ShiftPlan', cmd.planId));
      }
      if (plan.archivedAt !== null || plan.status !== 'PLANNED') {
        return err(
          conflictError('Shift plan is no longer available to open', {
            planId: plan.id,
            status: plan.status,
            archived: plan.archivedAt !== null,
          }),
        );
      }
    }
    const existingLocks = await this.deps.openShiftLocks.listByStation(
      ctx.organizationId,
      cmd.stationId,
    );

    /*
     * Every dispenser in service must be explicitly accounted for: either
     * running in another open shift, assigned to an attendant in this shift,
     * or listed in `skippedDuIds` (off this shift, #848).
     *
     * At least one in-service dispenser must be assigned in this shift. Only
     * idle in-service dispensers at this station may be skipped.
     *
     * Read after `lockStation`, and used for BOTH this check and the nozzle
     * seeding below, so the two can never disagree about which pumps are
     * running.
     */
    const inServiceDuIds = new Set(
      await this.deps.dispensers.listInServiceIds(ctx.organizationId, cmd.stationId),
    );
    const assignedDuIds = new Set((cmd.staffAssignments ?? []).map((a) => a.duId));
    const skippedDuIds = unique(cmd.skippedDuIds ?? []);
    const skippedDuIdSet = new Set(skippedDuIds);
    const busyDuIds = new Set(
      existingLocks.filter((lock) => lock.resourceType === 'DU').map((lock) => lock.resourceId),
    );

    const resources = shiftResourceLocks(cmd.staffAssignments ?? [], cmd.terminalLinks ?? []);
    const conflicts = findShiftResourceConflicts(resources, existingLocks);
    const conflictMessages = {
      DU: 'Dispenser is already running in another open shift',
      ATTENDANT: 'Attendant is already assigned to another open shift',
      TERMINAL: 'Payment terminal is already in use by another open shift',
    };
    for (const type of ['DU', 'ATTENDANT', 'TERMINAL'] as const) {
      const byType = conflicts.filter((lock) => lock.resourceType === type);
      if (byType.length > 0) {
        return err(shiftResourceConflictError(conflictMessages[type], byType));
      }
    }

    const unknownSkippedDuIds = skippedDuIds.filter((duId) => !inServiceDuIds.has(duId));
    if (unknownSkippedDuIds.length > 0) {
      return err(
        validationError('Skipped dispensers must be dispensers in service at this station', {
          duIds: unknownSkippedDuIds,
        }),
      );
    }

    const busySkippedDuIds = skippedDuIds.filter((duId) => busyDuIds.has(duId));
    if (busySkippedDuIds.length > 0) {
      return err(
        validationError('Dispensers already running in another open shift cannot be skipped', {
          duIds: busySkippedDuIds,
        }),
      );
    }

    const overlappingDuIds = skippedDuIds.filter((duId) => assignedDuIds.has(duId));
    if (overlappingDuIds.length > 0) {
      return err(
        validationError('A dispenser cannot be both assigned and skipped in the same shift', {
          duIds: overlappingDuIds,
        }),
      );
    }

    const unattendedDuIds = [...inServiceDuIds].filter(
      (duId) => !busyDuIds.has(duId) && !assignedDuIds.has(duId) && !skippedDuIdSet.has(duId),
    );
    if (unattendedDuIds.length > 0) {
      return err(
        validationError('Every dispenser in service needs an attendant before the shift can open', {
          duIds: unattendedDuIds,
        }),
      );
    }

    if (assignedDuIds.size === 0) {
      return err(
        validationError('At least one dispenser must be active to open a shift', {
          skippedDuIds,
        }),
      );
    }

    /*
     * And the reverse: every assignment must be to a Drawer that can be
     * reconciled (#286). Each Opening Float lands in Σ Opening Float and so in
     * `expectedDrawerCash`; a float nobody can hand over — issued to a pump out
     * of service or unknown, counted twice, or held by someone who is not
     * staff here — closes the shift with a permanent shortage of that float.
     */
    const assignmentError = await this.validateAssignments(
      cmd.staffAssignments ?? [],
      inServiceDuIds,
      ctx.organizationId,
      cmd.stationId,
    );
    if (assignmentError) return err(assignmentError);

    const invalidTerminalLinks = (cmd.terminalLinks ?? []).filter(
      (link) => link.duId && !assignedDuIds.has(link.duId),
    );
    if (invalidTerminalLinks.length > 0) {
      return err(
        validationError('Payment terminals can only link to dispensers running in this shift', {
          terminalIds: invalidTerminalLinks.map((link) => link.terminalId),
        }),
      );
    }

    const now = ctx.clock.now();
    const nowIso = now.toISOString();
    if (!ctx.actorId) {
      return err(invariantViolation('A user actorId is required to open a shift'));
    }
    const actorId = ctx.actorId;

    // The nozzles this shift reads: only those on active (assigned) dispensers.
    // Skipped DUs get no readings rows so the next shift that turns them back
    // ON picks up their last prior closing reading cleanly (#848).
    const allNozzles = await this.deps.nozzles.listByStation(ctx.organizationId, cmd.stationId);
    const nozzles = allNozzles.filter((n) => assignedDuIds.has(n.duId));

    const initialByNozzle = new Map<string, number>();
    for (const ir of cmd.initialReadings ?? []) {
      initialByNozzle.set(ir.nozzleId, ir.openingReading);
    }

    // Reserve shift id so seeded readings can be validated (incl. rate check, #630)
    // before any Business Day or Shift rows are written.
    const shiftId = ctx.ids.newId();
    const readingsResult = await prepareSeededNozzleReadings({
      organizationId: ctx.organizationId,
      stationId: cmd.stationId,
      shiftId,
      nozzles,
      now,
      ids: ctx.ids,
      initialReadings: initialByNozzle,
      deps: {
        nozzleReadings: this.deps.nozzleReadings,
        fuelPrices: this.deps.fuelPrices,
        fuels: this.deps.fuels,
      },
    });
    if (!readingsResult.success) return readingsResult;
    const readings = readingsResult.data;

    const events: DomainEvent[] = [];

    // Anchor to TODAY's business day (calendar-date model): find it for this
    // date, or lazily open it. Business days are per (station, date); several
    // may stay open at once — an earlier day can be closed later (e.g. close
    // day 1 while on day 5) without blocking today's day from being opened.
    // The operator may back-date (e.g. forgot to open yesterday); future dates
    // are rejected.
    const today = resolveBusinessDate({
      now,
      timeZone: ctx.timeZone,
      dayStartsAt: ctx.businessDayStartsAt,
    });
    if (cmd.businessDate && cmd.businessDate > today) {
      return err(
        validationError('Business date cannot be in the future', {
          businessDate: cmd.businessDate,
        }),
      );
    }
    const businessDate = cmd.businessDate ?? today;
    await this.deps.businessDays.lockByStationAndDate(
      ctx.organizationId,
      cmd.stationId,
      businessDate,
    );
    let businessDay = await this.deps.businessDays.findByStationAndDate(
      ctx.organizationId,
      cmd.stationId,
      businessDate,
    );
    if (businessDay?.status === 'CLOSED') {
      return err(
        invariantViolation(
          `Cannot open a Shift for ${businessDate} because that Business Day is closed. Choose the Current Business Date, a Past Open Business Day, or a Business Date that has not yet been created.`,
          { businessDayId: businessDay.id, businessDate, status: businessDay.status },
        ),
      );
    }
    if (!businessDay) {
      businessDay = {
        id: ctx.ids.newId(),
        organizationId: ctx.organizationId,
        stationId: cmd.stationId,
        businessDate,
        status: 'OPEN',
        openedBy: actorId,
        openedAt: nowIso,
        closedBy: null,
        closedAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await this.deps.businessDays.save(businessDay);
      events.push(
        eventFromContext(ctx, {
          eventType: BusinessEvents.BUSINESS_DAY_OPENED,
          aggregateType: 'BusinessDay',
          aggregateId: businessDay.id,
          stationId: businessDay.stationId,
          businessDayId: businessDay.id,
          payload: { businessDayId: businessDay.id, businessDate: businessDay.businessDate },
          groupingRole: 'related',
        }),
      );
    }

    // Create the shift.
    const shift: Shift = {
      id: shiftId,
      organizationId: ctx.organizationId,
      stationId: cmd.stationId,
      businessDayId: businessDay.id,
      shiftTemplateId: cmd.shiftTemplateId,
      status: 'OPEN',
      openedBy: actorId,
      openedAt: nowIso,
      closedBy: null,
      closedAt: null,
      lockedAt: null,
      // The Shift's opening cash is the sum of its Drawers' Opening Floats.
      openingCash: String((cmd.staffAssignments ?? []).reduce((sum, a) => sum + a.openingFloat, 0)),
      closingCash: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await this.deps.shifts.save(shift);
    if (cmd.planId && this.deps.shiftPlans) {
      const marked = await this.deps.shiftPlans.markOpened(
        ctx.organizationId,
        cmd.stationId,
        cmd.planId,
        shift.id,
        actorId,
        nowIso,
      );
      if (!marked) {
        return err(
          conflictError('Shift plan is no longer available to open', {
            planId: cmd.planId,
          }),
        );
      }
    }
    await this.deps.openShiftLocks.acquire(shift.id, ctx.organizationId, cmd.stationId, resources);

    if (cmd.staffAssignments && cmd.staffAssignments.length > 0) {
      await this.deps.shifts.addStaffAssignments(shift.id, cmd.staffAssignments);
    }
    if (cmd.terminalLinks && cmd.terminalLinks.length > 0) {
      await this.deps.shifts.addTerminalLinks(shift.id, cmd.terminalLinks);
    }

    // Seed nozzle opening readings, for the active (assigned) dispensers.
    if (readings.length > 0) {
      await this.deps.nozzleReadings.saveMany(readings);
    }

    events.push(
      eventFromContext(ctx, {
        eventType: BusinessEvents.SHIFT_OPENED,
        aggregateType: 'Shift',
        aggregateId: shift.id,
        stationId: shift.stationId,
        businessDayId: businessDay.id,
        payload: {
          shiftId: shift.id,
          openingCash: shift.openingCash,
          openedBy: shift.openedBy,
          openingFloats: (cmd.staffAssignments ?? []).map((a) => ({
            attendantId: a.userId,
            duId: a.duId,
            openingFloat: a.openingFloat,
          })),
          skippedDuIds,
          ...(cmd.planId ? { planId: cmd.planId } : {}),
        },
        presentation: {
          templateId: 'shift-opened.v2',
          values: {
            openingCash: Number(shift.openingCash),
            drawerCount: (cmd.staffAssignments ?? []).length,
          },
        },
        groupingRole: 'primary',
      }),
    );

    await this.deps.events.publish(events);

    return ok({ shift, businessDay });
  }

  private async validateAssignments(
    assignments: { userId: string; duId: string }[],
    inServiceDuIds: Set<string>,
    organizationId: string,
    stationId: string,
  ) {
    const unknownDuIds = unique(
      assignments.map((a) => a.duId).filter((duId) => !inServiceDuIds.has(duId)),
    );
    if (unknownDuIds.length > 0) {
      return validationError('Attendants can only be assigned to dispensers in service', {
        duIds: unknownDuIds,
      });
    }

    const seenPairs = new Set<string>();
    const duplicates: { userId: string; duId: string }[] = [];
    for (const a of assignments) {
      const key = `${a.userId}\u0000${a.duId}`;
      if (seenPairs.has(key)) {
        if (!duplicates.some((d) => d.userId === a.userId && d.duId === a.duId))
          duplicates.push({ userId: a.userId, duId: a.duId });
      } else seenPairs.add(key);
    }
    if (duplicates.length > 0) {
      return validationError('The same attendant is assigned to the same dispenser twice', {
        duplicates,
      });
    }

    // A Drawer is one per Attendant per DU, never shared, and Handover
    // reconciles a DU's cash sales against exactly one Drawer. One attendant
    // may cover several pumps; one pump may not have several attendants.
    const usersByDu = new Map<string, Set<string>>();
    for (const a of assignments) {
      const users = usersByDu.get(a.duId) ?? new Set<string>();
      users.add(a.userId);
      usersByDu.set(a.duId, users);
    }
    const sharedDuIds = [...usersByDu].filter(([, u]) => u.size > 1).map(([duId]) => duId);
    if (sharedDuIds.length > 0) {
      return validationError('A dispenser can have only one attendant per shift', {
        duIds: sharedDuIds,
      });
    }

    const userIds = unique(assignments.map((a) => a.userId));
    if (userIds.length === 0) return null;
    const assignable = await this.deps.staff.findAssignableUserIds(
      organizationId,
      stationId,
      userIds,
    );
    const ineligible = userIds.filter((id) => !assignable.has(id));
    if (ineligible.length > 0) {
      return validationError('Only active users of this station can be assigned', {
        userIds: ineligible,
      });
    }
    return null;
  }
}

const unique = <T>(xs: T[]): T[] => [...new Set(xs)];
