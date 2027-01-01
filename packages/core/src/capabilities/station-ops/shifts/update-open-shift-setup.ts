import {
  can,
  canAny,
  drawerProductCash,
  nozzleFuelSales,
  productCashDrawer,
  reconcileDrawer,
  round2,
  roundQty,
  updateOpenShiftSetupCommandSchema,
} from '@pump/shared';
import {
  actorPrincipal,
  BusinessEvents,
  conflictError,
  err,
  eventFromContext,
  forbiddenError,
  invariantViolation,
  ok,
  requireTenantReference,
  validationError,
} from '../../../kernel/index.js';
import type {
  EventPublisher,
  ExecutionContext,
  Result,
  TenantReferenceReader,
  UseCase,
} from '../../../kernel/index.js';
import type { FuelNameReader, InServiceDispenserReader, StaffDirectory } from './open-shift.js';
import type { NozzleRepository } from '../../station-setup/nozzles/index.js';
import type { FuelPriceRepository } from '../../station-setup/pricing/index.js';
import {
  isShiftInZeroState,
  type NozzleReading,
  type NozzleReadingRepository,
  type OpenShiftLockRepository,
  type ShiftActivityCounts,
} from './ports.js';
import { prepareSeededNozzleReadings } from './seed-nozzle-readings.js';
import { resolveShiftBusinessDayWrite, type ShiftWriteGateReader } from './resolve-shift-write.js';
import {
  findShiftResourceConflicts,
  shiftResourceConflictError,
  shiftResourceLocks,
} from './shift-resource-locks.js';

export interface ShiftSetupAssignmentRow {
  id: string;
  userId: string;
  duId: string;
  openingFloat: number;
  duCode: string | null;
  duName: string | null;
}

export interface ShiftSetupTerminalLinkRow {
  id: string;
  terminalId: string;
  duId: string | null;
}

export interface ShiftSetupHandoverRow {
  id: string;
  attendantId: string;
  duId: string;
  openingFloat: number;
  expectedSales: number;
  cardHandedOver: number;
  upiHandedOver: number;
  creditHandedOver: number;
  cashDrops: number;
  drawerExpenseTotal?: number;
  fuelOwnUseTotal?: number;
  cashHandedOver: number;
  expectedCash: number;
  varianceAmount: number;
  /** Live sum of OMC card sales for this (shift, du, attendant). */
  omcCardSales: number;
  /** Live sum of credit sales for this (shift, du, attendant). */
  creditSales: number;
  /** Live sum of merchandise cash for this attendant (folded onto productCashDrawer). */
  merchandiseCash: number;
}

export interface NonZeroTerminalEntryRow {
  terminalId: string;
  duId: string | null;
  cardAmount: number;
  upiAmount: number;
}

export interface ReattributionCounts {
  handovers: number;
  sales: number;
  customerTransactions: number;
}

export interface ShiftSetupNozzleReadingRow {
  id: string;
  nozzleId: string;
  duId: string;
  nozzleName: string;
  openingReading: number;
  closingReading: number;
  testingVolume: number;
  unitPrice: number;
  /** True when this nozzle has at least one reading in another CLOSED or LOCKED shift. */
  hasPriorClosedShift: boolean;
}

export interface ShiftSetupOpeningReadingUpdate {
  id: string;
  nozzleId: string;
  openingReading: string;
  /** Set only for untouched zero-state readings so closing stays equal to opening. */
  closingReading?: string;
  volumeSold: string;
}

export interface ShiftSetupSnapshot {
  activity: ShiftActivityCounts;
  staffAssignments: ShiftSetupAssignmentRow[];
  terminalLinks: ShiftSetupTerminalLinkRow[];
  handovers: ShiftSetupHandoverRow[];
  nozzleReadings: ShiftSetupNozzleReadingRow[];
  /** Rows in handover_terminal_entries for this shift with non-zero card or UPI amount. */
  nonZeroTerminalEntries: NonZeroTerminalEntryRow[];
  /** Count of sales rows grouped by attendantId for this shift. */
  salesCountsByAttendant: Map<string, number>;
  /** Count of customer_transactions rows grouped by `${attendantId}::${duId}` for this shift. */
  customerTxnCountsByUserDu: Map<string, number>;
  /** All dispenser IDs with any customer_transactions row on this shift, even when attendant_id is NULL (#848). */
  customerTxnDuIds: Set<string>;
  /** Dispenser IDs whose nozzle_readings on this shift differ from opening or have testing volume (#848). */
  dirtyNozzleReadingDuIds: Set<string>;
}

export interface ShiftSetupHandoverUpdate {
  id: string;
  openingFloat: string;
  expectedSales?: string;
  expectedCash: string;
  varianceAmount: string;
}

export interface ShiftSetupReattribution {
  duId: string;
  fromUserId: string;
  toUserId: string;
  reattributeSales: boolean;
}

export interface OpenShiftSetupRepository {
  loadSnapshot(
    organizationId: string,
    stationId: string,
    shiftId: string,
  ): Promise<ShiftSetupSnapshot>;
  replaceStaffAssignments(
    organizationId: string,
    shiftId: string,
    assignments: Array<{ userId: string; duId: string; openingFloat: string }>,
  ): Promise<void>;
  replaceTerminalLinks(
    organizationId: string,
    shiftId: string,
    links: Array<{ terminalId: string; duId: string | null }>,
  ): Promise<void>;
  updateHandoverReconciliations(
    organizationId: string,
    stationId: string,
    updates: ShiftSetupHandoverUpdate[],
  ): Promise<void>;
  reattributeRecords(
    organizationId: string,
    stationId: string,
    shiftId: string,
    moves: ShiftSetupReattribution[],
  ): Promise<ReattributionCounts>;
  deleteUntouchedNozzleReadingsForDus(
    organizationId: string,
    stationId: string,
    shiftId: string,
    duIds: string[],
  ): Promise<void>;
  updateOpeningReadings(
    organizationId: string,
    stationId: string,
    shiftId: string,
    updates: ShiftSetupOpeningReadingUpdate[],
    updatedAt: string,
  ): Promise<void>;
}

export interface UpdateOpenShiftSetupCommand {
  shiftId: string;
  /** Optional in zero state; mandatory non-empty string when the shift has activity. */
  reason?: string | null;
  /** Full replacement list of staff/DU assignments (when provided). */
  staffAssignments?: Array<{
    duId: string;
    userId: string;
    openingFloat: number;
  }>;
  /** Full replacement list of POS terminal links (when provided). */
  terminalLinks?: Array<{
    terminalId: string;
    duId?: string | null;
  }>;
  /** Required true when reassigning an attendant on a DU that already has records. */
  reattributeRecords?: boolean;
  /** First-shift opening reading corrections (no prior CLOSED/LOCKED shift for the nozzle). */
  openingReadings?: Array<{
    nozzleId: string;
    openingReading: number;
  }>;
}

export interface UpdateOpenShiftSetupDeps {
  references: TenantReferenceReader;
  shiftWriteGate: ShiftWriteGateReader;
  setup: OpenShiftSetupRepository;
  openShiftLocks: Pick<OpenShiftLockRepository, 'listByStation' | 'replaceForShift'>;
  dispensers: InServiceDispenserReader;
  staff: StaffDirectory;
  events: EventPublisher;
  nozzles: NozzleRepository;
  nozzleReadings: NozzleReadingRepository;
  fuelPrices: FuelPriceRepository;
  fuels: FuelNameReader;
}

export interface ShiftSetupStateSnapshot {
  staffAssignments: Array<{ duId: string; userId: string; openingFloat: number }>;
  terminalLinks: Array<{ terminalId: string; duId: string | null }>;
  openingReadings?: Array<{ nozzleId: string; openingReading: number }>;
}

export interface UpdatedOpeningReadingResult {
  id: string;
  nozzleId: string;
  openingReading: string;
  closingReading: string;
  volumeSold: string;
}

export interface UpdateOpenShiftSetupResult {
  shiftId: string;
  isZeroState: boolean;
  reason: string | null;
  staffAssignments: ShiftSetupStateSnapshot['staffAssignments'];
  terminalLinks: ShiftSetupStateSnapshot['terminalLinks'];
  recalculatedHandovers: ShiftSetupHandoverUpdate[];
  reattributedCounts: ReattributionCounts;
  updatedOpeningReadings: UpdatedOpeningReadingResult[];
}

/**
 * Edit an OPEN shift's setup — opening floats, POS terminal links, and
 * attendant assignments — inside the caller's transaction with canonical
 * Station -> Business Day -> Shift locks (#843).
 */
export class UpdateOpenShiftSetup implements UseCase<
  UpdateOpenShiftSetupCommand,
  UpdateOpenShiftSetupResult
> {
  constructor(private readonly deps: UpdateOpenShiftSetupDeps) {}

  async execute(
    input: UpdateOpenShiftSetupCommand,
    ctx: ExecutionContext,
  ): Promise<Result<UpdateOpenShiftSetupResult>> {
    const parsed = updateOpenShiftSetupCommandSchema.safeParse(input);
    if (!parsed.success) {
      return err(
        validationError('Invalid UpdateOpenShiftSetup command', {
          issues: parsed.error.flatten(),
        }),
      );
    }
    const cmd = parsed.data;

    const gate = await resolveShiftBusinessDayWrite(
      this.deps.shiftWriteGate,
      ctx,
      cmd.shiftId,
      'STOCK',
    );
    if (!gate.success) return gate;
    const { shift } = gate.data;

    if (shift.status !== 'OPEN') {
      return err(
        invariantViolation('Only open shifts can have their setup edited', {
          shiftId: shift.id,
          status: shift.status,
        }),
      );
    }

    const snapshot = await this.deps.setup.loadSnapshot(
      ctx.organizationId,
      shift.stationId,
      shift.id,
    );
    const isZeroState = isShiftInZeroState(snapshot.activity);

    const principal = actorPrincipal(ctx);
    if (principal) {
      const allowed = isZeroState
        ? canAny(principal, ['shifts.open', 'shifts.editActive'])
        : can(principal, 'shifts.editActive');
      if (!allowed) {
        return err(
          forbiddenError(
            isZeroState
              ? 'Insufficient permissions to edit shift setup'
              : 'Insufficient permissions to edit active shift setup',
            {
              requiredPermission: isZeroState ? 'shifts.open' : 'shifts.editActive',
              isZeroState,
            },
          ),
        );
      }
    }

    const reason = cmd.reason?.trim() ? cmd.reason.trim() : null;
    if (!isZeroState && !reason) {
      return err(
        validationError('A reason is required when editing an active shift', {
          field: 'reason',
        }),
      );
    }

    // 1. Validate staff assignments (when provided).
    if (cmd.staffAssignments !== undefined) {
      const assignmentErr = await this.validateAssignments(
        cmd.staffAssignments,
        ctx.organizationId,
        shift.stationId,
      );
      if (assignmentErr) return err(assignmentErr);
    }

    // 2. Validate terminal links + non-zero handover entry guardrail (when provided).
    const nextAssignments = cmd.staffAssignments ?? snapshot.staffAssignments;
    const nextTerminalLinks =
      cmd.terminalLinks !== undefined
        ? cmd.terminalLinks.map((l) => ({ terminalId: l.terminalId, duId: l.duId ?? null }))
        : undefined;
    if (nextTerminalLinks !== undefined) {
      const terminalErr = await this.validateTerminalLinks(
        nextTerminalLinks,
        snapshot,
        new Set(nextAssignments.map((assignment) => assignment.duId)),
        ctx.organizationId,
        shift.stationId,
      );
      if (terminalErr) return err(terminalErr);
    }

    const nextResources = shiftResourceLocks(
      nextAssignments,
      nextTerminalLinks ?? snapshot.terminalLinks,
    );
    const existingLocks = await this.deps.openShiftLocks.listByStation(
      ctx.organizationId,
      shift.stationId,
    );
    const otherLocks = existingLocks.filter((lock) => lock.shiftId !== shift.id);
    const conflicts = findShiftResourceConflicts(nextResources, otherLocks);
    if (conflicts.length > 0) {
      return err(shiftResourceConflictError('Already in use by another open shift', conflicts));
    }

    // 3. Detect activated / deactivated DUs (#848) and attendant reassignments.
    const currentByDu = new Map(snapshot.staffAssignments.map((a) => [a.duId, a]));
    const nextByDu = new Map((cmd.staffAssignments ?? []).map((a) => [a.duId, a]));
    const activatedDuIds =
      cmd.staffAssignments !== undefined
        ? cmd.staffAssignments.filter((a) => !currentByDu.has(a.duId)).map((a) => a.duId)
        : [];
    const deactivatedDuIds =
      cmd.staffAssignments !== undefined
        ? snapshot.staffAssignments.filter((a) => !nextByDu.has(a.duId)).map((a) => a.duId)
        : [];

    if (deactivatedDuIds.length > 0) {
      for (const duId of deactivatedDuIds) {
        const prev = currentByDu.get(duId);
        const reasons: string[] = [];
        if (snapshot.handovers.some((h) => h.duId === duId)) {
          reasons.push('handover');
        }
        if (snapshot.customerTxnDuIds.has(duId)) {
          reasons.push('credit/OMC sales');
        }
        if (prev) {
          const oldUserDus = snapshot.staffAssignments
            .filter((a) => a.userId === prev.userId)
            .map((a) => ({ duId: a.duId, duCode: a.duCode, duName: a.duName }));
          if (
            productCashDrawer(oldUserDus) === duId &&
            (snapshot.salesCountsByAttendant.get(prev.userId) ?? 0) > 0
          ) {
            reasons.push('product sales');
          }
        }
        if (snapshot.dirtyNozzleReadingDuIds.has(duId)) {
          reasons.push('nozzle readings');
        }
        if (reasons.length > 0) {
          const label = prev?.duCode || prev?.duName || duId;
          return err(
            conflictError(
              `Cannot turn off ${label} this shift because it already has recorded activity (${reasons.join(', ')})`,
              { duId, reasons },
            ),
          );
        }
      }

      const effectiveTerminalLinks = nextTerminalLinks ?? snapshot.terminalLinks;
      const deactivatedSet = new Set(deactivatedDuIds);
      const danglingTerminal = effectiveTerminalLinks.find(
        (l) => l.duId !== null && deactivatedSet.has(l.duId),
      );
      if (danglingTerminal) {
        return err(
          validationError('Detach payment terminals from a dispenser before turning it off', {
            terminalId: danglingTerminal.terminalId,
            duId: danglingTerminal.duId,
          }),
        );
      }
    }

    // Prepare nozzle readings for any newly activated (previously skipped) DUs (#848).
    let readingsToSeed: NozzleReading[] = [];
    if (activatedDuIds.length > 0) {
      const activatedSet = new Set(activatedDuIds);
      const allNozzles = await this.deps.nozzles.listByStation(ctx.organizationId, shift.stationId);
      const nozzlesToSeed = allNozzles.filter((n) => activatedSet.has(n.duId));
      if (nozzlesToSeed.length > 0) {
        const seeded = await prepareSeededNozzleReadings({
          organizationId: ctx.organizationId,
          stationId: shift.stationId,
          shiftId: shift.id,
          nozzles: nozzlesToSeed,
          now: ctx.clock.now(),
          ids: ctx.ids,
          deps: {
            nozzleReadings: this.deps.nozzleReadings,
            fuelPrices: this.deps.fuelPrices,
            fuels: this.deps.fuels,
          },
        });
        if (!seeded.success) return seeded;
        readingsToSeed = seeded.data;
      }
    }

    const moves: ShiftSetupReattribution[] = [];
    const pendingReattribution: ReattributionCounts = {
      handovers: 0,
      sales: 0,
      customerTransactions: 0,
    };
    const pendingDetails: Array<{
      duId: string;
      fromUserId: string;
      toUserId: string;
      counts: ReattributionCounts;
    }> = [];

    if (cmd.staffAssignments !== undefined) {
      for (const next of cmd.staffAssignments) {
        const prev = currentByDu.get(next.duId);
        if (!prev || prev.userId === next.userId) continue;

        const oldUserDus = snapshot.staffAssignments
          .filter((a) => a.userId === prev.userId)
          .map((a) => ({ duId: a.duId, duCode: a.duCode, duName: a.duName }));
        const reattributeSales = productCashDrawer(oldUserDus) === prev.duId;

        const counts: ReattributionCounts = {
          handovers: snapshot.handovers.filter(
            (h) => h.duId === prev.duId && h.attendantId === prev.userId,
          ).length,
          customerTransactions:
            snapshot.customerTxnCountsByUserDu.get(`${prev.userId}::${prev.duId}`) ?? 0,
          sales: reattributeSales ? (snapshot.salesCountsByAttendant.get(prev.userId) ?? 0) : 0,
        };
        const totalForDu = counts.handovers + counts.sales + counts.customerTransactions;
        if (totalForDu > 0) {
          pendingReattribution.handovers += counts.handovers;
          pendingReattribution.sales += counts.sales;
          pendingReattribution.customerTransactions += counts.customerTransactions;
          pendingDetails.push({
            duId: prev.duId,
            fromUserId: prev.userId,
            toUserId: next.userId,
            counts,
          });
          moves.push({
            duId: prev.duId,
            fromUserId: prev.userId,
            toUserId: next.userId,
            reattributeSales,
          });
        }
      }

      const totalPending =
        pendingReattribution.handovers +
        pendingReattribution.sales +
        pendingReattribution.customerTransactions;
      if (totalPending > 0 && cmd.reattributeRecords !== true) {
        return err(
          conflictError(
            'Attendant reassignment requires explicit confirmation to re-attribute existing records',
            {
              counts: pendingReattribution,
              reassignments: pendingDetails,
            },
          ),
        );
      }
    }

    // 3b. Validate and stage first-shift opening reading corrections.
    const deactivatedSet = new Set(deactivatedDuIds);
    const preparedOpenings = this.prepareOpeningReadingUpdates(
      cmd.openingReadings,
      snapshot,
      deactivatedSet,
    );
    if (!preparedOpenings.success) return preparedOpenings;
    const {
      updates: openingReadingUpdates,
      results: updatedOpeningReadings,
      affectedDuIds: affectedOpeningDuIds,
      nextOpeningByNozzle,
      before: beforeOpeningReadings,
      after: afterOpeningReadings,
    } = preparedOpenings.data;

    // 4. Compute atomic handover recalculations for any DU whose opening float or
    // first-shift opening reading changed. Use post-edit DU ownership so simultaneous
    // reassignment + float edit reflects the updated productCashDrawer assignment.
    const handoverUpdates: ShiftSetupHandoverUpdate[] = [];
    const nextAssignByDu = new Map(nextAssignments.map((a) => [a.duId, a]));
    const handledHandoverIds = new Set<string>();
    const recalculateHandover = (
      handover: ShiftSetupHandoverRow,
      nextUserId: string,
      nextFloat: number,
      openingChanged: boolean,
    ) => {
      if (handledHandoverIds.has(handover.id)) return;
      handledHandoverIds.add(handover.id);

      const postEditAttendantDus = nextAssignments
        .filter((a) => a.userId === nextUserId)
        .map((a) => {
          const existing = currentByDu.get(a.duId);
          return {
            duId: a.duId,
            duCode: existing?.duCode ?? null,
            duName: existing?.duName ?? null,
          };
        });
      const merchandiseCash = drawerProductCash({
        assignments: postEditAttendantDus,
        duId: handover.duId,
        productCash: handover.merchandiseCash,
      });
      const expectedFuelSales = openingChanged
        ? snapshot.nozzleReadings
            .filter((r) => r.duId === handover.duId)
            .reduce(
              (sum, r) =>
                sum +
                nozzleFuelSales({
                  openingReading: nextOpeningByNozzle.get(r.nozzleId) ?? r.openingReading,
                  closingReading: r.closingReading,
                  testingVolume: r.testingVolume,
                  unitPrice: r.unitPrice,
                }).sales,
              0,
            )
        : handover.expectedSales;
      const recon = reconcileDrawer({
        openingFloat: nextFloat,
        expectedFuelSales,
        merchandiseCash,
        cardHandedOver: handover.cardHandedOver,
        upiHandedOver: handover.upiHandedOver,
        creditSales: handover.creditSales,
        omcCardSales: handover.omcCardSales,
        cashHandedOver: handover.cashHandedOver,
        cashDrops: handover.cashDrops,
        drawerExpenses: handover.drawerExpenseTotal,
        ownUse: handover.fuelOwnUseTotal,
      });
      handoverUpdates.push({
        id: handover.id,
        openingFloat: String(nextFloat),
        // `reconcileDrawer` uses unrounded fuel sales; persist rounded `numeric(12, 2)`
        // so the stored figure and immediate cache patch match Postgres.
        ...(openingChanged ? { expectedSales: String(round2(expectedFuelSales)) } : {}),
        expectedCash: String(recon.expectedCash),
        varianceAmount: String(recon.varianceAmount),
      });
    };

    if (cmd.staffAssignments !== undefined) {
      for (const next of cmd.staffAssignments) {
        const prev = currentByDu.get(next.duId);
        const handover = snapshot.handovers.find(
          (h) => h.duId === next.duId && (!prev || h.attendantId === prev.userId),
        );
        if (!handover) continue;
        const floatDidChange = !prev || prev.openingFloat !== next.openingFloat;
        const openingDidChange = affectedOpeningDuIds.has(next.duId);
        if (!floatDidChange && !openingDidChange) continue;
        recalculateHandover(handover, next.userId, next.openingFloat, openingDidChange);
      }
    }
    for (const handover of snapshot.handovers) {
      if (!affectedOpeningDuIds.has(handover.duId) || handledHandoverIds.has(handover.id)) continue;
      const nextAssign = nextAssignByDu.get(handover.duId);
      recalculateHandover(
        handover,
        nextAssign?.userId ?? handover.attendantId,
        nextAssign?.openingFloat ?? handover.openingFloat,
        true,
      );
    }

    // 5. Build before/after snapshots for auditability.
    const before: ShiftSetupStateSnapshot = {
      staffAssignments: sortAssignments(
        snapshot.staffAssignments.map((a) => ({
          duId: a.duId,
          userId: a.userId,
          openingFloat: a.openingFloat,
        })),
      ),
      terminalLinks: sortTerminalLinks(
        snapshot.terminalLinks.map((l) => ({ terminalId: l.terminalId, duId: l.duId })),
      ),
      ...(beforeOpeningReadings.length > 0
        ? {
            openingReadings: [...beforeOpeningReadings].sort((a, b) =>
              a.nozzleId.localeCompare(b.nozzleId),
            ),
          }
        : {}),
    };
    const after: ShiftSetupStateSnapshot = {
      staffAssignments:
        cmd.staffAssignments !== undefined
          ? sortAssignments(
              cmd.staffAssignments.map((a) => ({
                duId: a.duId,
                userId: a.userId,
                openingFloat: a.openingFloat,
              })),
            )
          : before.staffAssignments,
      terminalLinks:
        nextTerminalLinks !== undefined
          ? sortTerminalLinks(nextTerminalLinks)
          : before.terminalLinks,
      ...(afterOpeningReadings.length > 0
        ? {
            openingReadings: [...afterOpeningReadings].sort((a, b) =>
              a.nozzleId.localeCompare(b.nozzleId),
            ),
          }
        : {}),
    };

    // 6. Persist atomically within the caller's transaction.
    if (deactivatedDuIds.length > 0) {
      await this.deps.setup.deleteUntouchedNozzleReadingsForDus(
        ctx.organizationId,
        shift.stationId,
        shift.id,
        deactivatedDuIds,
      );
    }
    if (readingsToSeed.length > 0) {
      await this.deps.nozzleReadings.saveMany(readingsToSeed);
    }
    if (openingReadingUpdates.length > 0) {
      await this.deps.setup.updateOpeningReadings(
        ctx.organizationId,
        shift.stationId,
        shift.id,
        openingReadingUpdates,
        ctx.clock.now().toISOString(),
      );
    }
    if (cmd.staffAssignments !== undefined) {
      await this.deps.setup.replaceStaffAssignments(
        ctx.organizationId,
        shift.id,
        cmd.staffAssignments.map((a) => ({
          userId: a.userId,
          duId: a.duId,
          openingFloat: String(a.openingFloat),
        })),
      );
    }
    const reattributedCounts: ReattributionCounts =
      moves.length > 0
        ? await this.deps.setup.reattributeRecords(
            ctx.organizationId,
            shift.stationId,
            shift.id,
            moves,
          )
        : { handovers: 0, sales: 0, customerTransactions: 0 };
    if (handoverUpdates.length > 0) {
      await this.deps.setup.updateHandoverReconciliations(
        ctx.organizationId,
        shift.stationId,
        handoverUpdates,
      );
    }
    if (nextTerminalLinks !== undefined) {
      await this.deps.setup.replaceTerminalLinks(ctx.organizationId, shift.id, nextTerminalLinks);
    }
    await this.deps.openShiftLocks.replaceForShift(
      shift.id,
      ctx.organizationId,
      shift.stationId,
      nextResources,
    );

    const changeParts: string[] = [];
    if (floatChanged(before.staffAssignments, after.staffAssignments)) {
      changeParts.push('opening float');
    }
    if (openingReadingUpdates.length > 0) {
      changeParts.push('opening readings');
    }
    if (attendantChanged(before.staffAssignments, after.staffAssignments)) {
      changeParts.push('attendant assignment');
    }
    if (terminalChanged(before.terminalLinks, after.terminalLinks)) {
      changeParts.push('terminal links');
    }
    if (activatedDuIds.length > 0) {
      changeParts.push('activated dispensers');
    }
    if (deactivatedDuIds.length > 0) {
      changeParts.push('deactivated dispensers');
    }
    const changeSummary = changeParts.length > 0 ? changeParts.join(', ') : 'no changes';

    const event = eventFromContext(ctx, {
      eventType: BusinessEvents.SHIFT_SETUP_UPDATED,
      aggregateType: 'Shift',
      aggregateId: shift.id,
      stationId: shift.stationId,
      businessDayId: shift.businessDayId,
      payload: {
        shiftId: shift.id,
        before,
        after,
        reason,
        isZeroState,
        reattributedCounts,
        activatedDuIds,
        deactivatedDuIds,
      },
      presentation: {
        templateId: 'shift-setup-updated.v1',
        values: { changeSummary },
      },
      groupingRole: 'primary',
    });
    await this.deps.events.publish([event]);

    return ok({
      shiftId: shift.id,
      isZeroState,
      reason,
      staffAssignments: after.staffAssignments,
      terminalLinks: after.terminalLinks,
      recalculatedHandovers: handoverUpdates,
      reattributedCounts,
      updatedOpeningReadings,
    });
  }

  private prepareOpeningReadingUpdates(
    requested: UpdateOpenShiftSetupCommand['openingReadings'],
    snapshot: ShiftSetupSnapshot,
    deactivatedSet: ReadonlySet<string>,
  ): Result<{
    updates: ShiftSetupOpeningReadingUpdate[];
    results: UpdatedOpeningReadingResult[];
    affectedDuIds: Set<string>;
    nextOpeningByNozzle: Map<string, number>;
    before: Array<{ nozzleId: string; openingReading: number }>;
    after: Array<{ nozzleId: string; openingReading: number }>;
  }> {
    const updates: ShiftSetupOpeningReadingUpdate[] = [];
    const results: UpdatedOpeningReadingResult[] = [];
    const affectedDuIds = new Set<string>();
    const nextOpeningByNozzle = new Map<string, number>();
    const before: Array<{ nozzleId: string; openingReading: number }> = [];
    const after: Array<{ nozzleId: string; openingReading: number }> = [];
    if (!requested) {
      return ok({ updates, results, affectedDuIds, nextOpeningByNozzle, before, after });
    }

    const seenNozzles = new Set<string>();
    const readingsByNozzle = new Map(snapshot.nozzleReadings.map((r) => [r.nozzleId, r]));
    const handoverDuIds = new Set(snapshot.handovers.map((h) => h.duId));

    for (const item of requested) {
      if (seenNozzles.has(item.nozzleId)) {
        return err(
          validationError('Duplicate nozzle IDs are not allowed in opening readings', {
            nozzleId: item.nozzleId,
          }),
        );
      }
      seenNozzles.add(item.nozzleId);

      const current = readingsByNozzle.get(item.nozzleId);
      if (!current) {
        return err(
          validationError('Opening reading can only be edited for nozzles in this shift', {
            nozzleId: item.nozzleId,
          }),
        );
      }

      const currentOpening = roundQty(current.openingReading);
      const nextOpening = roundQty(item.openingReading);
      if (nextOpening === currentOpening) continue;

      // Fail closed when eligibility was not explicitly established as false.
      if (current.hasPriorClosedShift !== false) {
        return err(
          invariantViolation(
            "Opening reading can only be edited on a nozzle's first shift. Later shifts carry forward the previous closing reading.",
            { nozzleId: current.nozzleId, duId: current.duId },
          ),
        );
      }
      if (deactivatedSet.has(current.duId)) {
        return err(
          validationError('Cannot edit opening readings for a dispenser being turned off', {
            nozzleId: current.nozzleId,
            duId: current.duId,
          }),
        );
      }

      const untouched =
        !handoverDuIds.has(current.duId) &&
        current.closingReading === current.openingReading &&
        current.testingVolume === 0;
      const formattedOpening = nextOpening.toFixed(3);
      let resultRow: UpdatedOpeningReadingResult;
      if (untouched) {
        resultRow = {
          id: current.id,
          nozzleId: current.nozzleId,
          openingReading: formattedOpening,
          closingReading: formattedOpening,
          volumeSold: roundQty(0).toFixed(3),
        };
        updates.push(resultRow);
      } else {
        if (nextOpening > current.closingReading) {
          return err(
            validationError('Opening reading cannot exceed closing reading', {
              nozzleId: current.nozzleId,
              openingReading: nextOpening,
              closingReading: current.closingReading,
            }),
          );
        }
        const grossVolume = roundQty(current.closingReading - nextOpening);
        if (grossVolume < current.testingVolume) {
          return err(
            validationError('Opening reading leaves gross volume below testing volume', {
              nozzleId: current.nozzleId,
              grossVolume,
              testingVolume: current.testingVolume,
            }),
          );
        }
        const formattedVolume = grossVolume.toFixed(3);
        updates.push({
          id: current.id,
          nozzleId: current.nozzleId,
          openingReading: formattedOpening,
          volumeSold: formattedVolume,
        });
        resultRow = {
          id: current.id,
          nozzleId: current.nozzleId,
          openingReading: formattedOpening,
          closingReading: roundQty(current.closingReading).toFixed(3),
          volumeSold: formattedVolume,
        };
      }

      results.push(resultRow);
      affectedDuIds.add(current.duId);
      nextOpeningByNozzle.set(current.nozzleId, nextOpening);
      before.push({ nozzleId: current.nozzleId, openingReading: currentOpening });
      after.push({ nozzleId: current.nozzleId, openingReading: nextOpening });
    }

    return ok({ updates, results, affectedDuIds, nextOpeningByNozzle, before, after });
  }

  private async validateAssignments(
    assignments: Array<{ duId: string; userId: string; openingFloat: number }>,
    organizationId: string,
    stationId: string,
  ) {
    const inServiceDuIds = new Set(
      await this.deps.dispensers.listInServiceIds(organizationId, stationId),
    );
    if (inServiceDuIds.size > 0 && assignments.length === 0) {
      return validationError('At least one dispenser must remain active on the shift', {
        duIds: [...inServiceDuIds],
      });
    }

    const unknownDuIds = unique(
      assignments.map((a) => a.duId).filter((duId) => !inServiceDuIds.has(duId)),
    );
    if (unknownDuIds.length > 0) {
      return validationError('Attendants can only be assigned to dispensers in service', {
        duIds: unknownDuIds,
      });
    }

    const seenDus = new Map<string, Set<string>>();
    for (const a of assignments) {
      const users = seenDus.get(a.duId) ?? new Set<string>();
      users.add(a.userId);
      seenDus.set(a.duId, users);
    }
    const sharedDuIds = [...seenDus].filter(([, users]) => users.size > 1).map(([duId]) => duId);
    if (sharedDuIds.length > 0) {
      return validationError('A dispenser can have only one attendant per shift', {
        duIds: sharedDuIds,
      });
    }

    const seenPairs = new Set<string>();
    for (const a of assignments) {
      const key = `${a.userId}\u0000${a.duId}`;
      if (seenPairs.has(key)) {
        return validationError('The same attendant is assigned to the same dispenser twice', {
          duId: a.duId,
          userId: a.userId,
        });
      }
      seenPairs.add(key);
    }

    const userIds = unique(assignments.map((a) => a.userId));
    if (userIds.length > 0) {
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
    }
    return null;
  }

  private async validateTerminalLinks(
    nextLinks: Array<{ terminalId: string; duId: string | null }>,
    snapshot: ShiftSetupSnapshot,
    activeDuIds: ReadonlySet<string>,
    organizationId: string,
    stationId: string,
  ) {
    const seenTerminals = new Set<string>();
    for (const link of nextLinks) {
      if (seenTerminals.has(link.terminalId)) {
        return validationError('A payment terminal can only be linked once per shift', {
          terminalId: link.terminalId,
        });
      }
      seenTerminals.add(link.terminalId);

      for (const [kind, id] of [
        ['Payment Terminal', link.terminalId],
        ['Dispenser', link.duId],
      ] as const) {
        const check = await requireTenantReference(this.deps.references, organizationId, kind, id, {
          stationId,
        });
        if (!check.success) return check.error;
      }
      if (link.duId !== null && !activeDuIds.has(link.duId)) {
        return validationError(
          'Payment terminals can only link to dispensers running in this shift',
          {
            terminalId: link.terminalId,
            duId: link.duId,
          },
        );
      }
    }

    const nextByTerminal = new Map(nextLinks.map((l) => [l.terminalId, l]));
    for (const oldLink of snapshot.terminalLinks) {
      const next = nextByTerminal.get(oldLink.terminalId);
      const detached = next === undefined;
      const moved = next !== undefined && next.duId !== oldLink.duId;
      if (!detached && !moved) continue;

      const blocker = snapshot.nonZeroTerminalEntries.find((entry) => {
        if (entry.terminalId !== oldLink.terminalId) return false;
        if (oldLink.duId !== null) return entry.duId === oldLink.duId;
        return detached ? true : entry.duId !== next.duId;
      });
      if (blocker) {
        return conflictError(
          detached
            ? 'Cannot detach terminal with non-zero handover card or UPI amounts. Clear those entries first.'
            : 'Cannot move terminal with non-zero handover card or UPI amounts. Clear those entries first.',
          {
            terminalId: oldLink.terminalId,
            duId: blocker.duId,
            fromDuId: oldLink.duId,
            toDuId: next?.duId ?? null,
            cardAmount: blocker.cardAmount,
            upiAmount: blocker.upiAmount,
          },
        );
      }
    }
    return null;
  }
}

const unique = <T>(xs: T[]): T[] => [...new Set(xs)];

function sortAssignments(rows: ShiftSetupStateSnapshot['staffAssignments']) {
  return [...rows].sort((a, b) => a.duId.localeCompare(b.duId));
}

function sortTerminalLinks(rows: ShiftSetupStateSnapshot['terminalLinks']) {
  return [...rows].sort(
    (a, b) =>
      a.terminalId.localeCompare(b.terminalId) || (a.duId ?? '').localeCompare(b.duId ?? ''),
  );
}

function floatChanged(
  before: ShiftSetupStateSnapshot['staffAssignments'],
  after: ShiftSetupStateSnapshot['staffAssignments'],
): boolean {
  const map = new Map(before.map((r) => [r.duId, r.openingFloat]));
  return after.some((r) => map.get(r.duId) !== r.openingFloat);
}

function attendantChanged(
  before: ShiftSetupStateSnapshot['staffAssignments'],
  after: ShiftSetupStateSnapshot['staffAssignments'],
): boolean {
  const map = new Map(before.map((r) => [r.duId, r.userId]));
  return after.some((r) => map.get(r.duId) !== r.userId);
}

function terminalChanged(
  before: ShiftSetupStateSnapshot['terminalLinks'],
  after: ShiftSetupStateSnapshot['terminalLinks'],
): boolean {
  if (before.length !== after.length) return true;
  const map = new Map(before.map((r) => [r.terminalId, r.duId]));
  return after.some((r) => map.get(r.terminalId) !== r.duId);
}
