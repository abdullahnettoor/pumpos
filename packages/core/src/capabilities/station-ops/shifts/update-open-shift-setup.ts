import { z } from 'zod';
import { can, canAny, drawerProductCash, productCashDrawer, reconcileDrawer } from '@pump/shared';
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
import type { InServiceDispenserReader, StaffDirectory } from './open-shift.js';
import { resolveShiftBusinessDayWrite, type ShiftWriteGateReader } from './resolve-shift-write.js';

export interface ShiftActivityCounts {
  handovers: number;
  sales: number;
  customerTransactions: number;
  ledgerEntries: number;
  stockMovements: number;
}

/**
 * Zero-state definition (#840, #843): an OPEN shift with zero operational
 * activity across all five operational tables. Seeded opening nozzle_readings
 * do not count.
 */
export function isShiftInZeroState(counts: ShiftActivityCounts): boolean {
  return (
    counts.handovers === 0 &&
    counts.sales === 0 &&
    counts.customerTransactions === 0 &&
    counts.ledgerEntries === 0 &&
    counts.stockMovements === 0
  );
}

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

export interface ShiftSetupSnapshot {
  activity: ShiftActivityCounts;
  staffAssignments: ShiftSetupAssignmentRow[];
  terminalLinks: ShiftSetupTerminalLinkRow[];
  handovers: ShiftSetupHandoverRow[];
  /** Rows in handover_terminal_entries for this shift with non-zero card or UPI amount. */
  nonZeroTerminalEntries: NonZeroTerminalEntryRow[];
  /** Count of sales rows grouped by attendantId for this shift. */
  salesCountsByAttendant: Map<string, number>;
  /** Count of customer_transactions rows grouped by `${attendantId}::${duId}` for this shift. */
  customerTxnCountsByUserDu: Map<string, number>;
}

export interface ShiftSetupHandoverUpdate {
  id: string;
  openingFloat: string;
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
}

export interface UpdateOpenShiftSetupDeps {
  references: TenantReferenceReader;
  shiftWriteGate: ShiftWriteGateReader;
  setup: OpenShiftSetupRepository;
  dispensers: InServiceDispenserReader;
  staff: StaffDirectory;
  events: EventPublisher;
}

export interface ShiftSetupStateSnapshot {
  staffAssignments: Array<{ duId: string; userId: string; openingFloat: number }>;
  terminalLinks: Array<{ terminalId: string; duId: string | null }>;
}

export interface UpdateOpenShiftSetupResult {
  shiftId: string;
  isZeroState: boolean;
  reason: string | null;
  staffAssignments: ShiftSetupStateSnapshot['staffAssignments'];
  terminalLinks: ShiftSetupStateSnapshot['terminalLinks'];
  recalculatedHandovers: ShiftSetupHandoverUpdate[];
  reattributedCounts: ReattributionCounts;
}

const schema = z
  .object({
    shiftId: z.string().trim().min(1, 'shiftId is required'),
    reason: z.string().nullish(),
    staffAssignments: z
      .array(
        z.object({
          duId: z.string().trim().min(1, 'duId is required'),
          userId: z.string().trim().min(1, 'userId is required'),
          openingFloat: z.coerce.number().finite().min(0, 'openingFloat must be >= 0'),
        }),
      )
      .optional(),
    terminalLinks: z
      .array(
        z.object({
          terminalId: z.string().trim().min(1, 'terminalId is required'),
          duId: z.string().trim().min(1).nullish(),
        }),
      )
      .optional(),
    reattributeRecords: z.boolean().optional(),
  })
  .refine(
    (data) => data.staffAssignments !== undefined || data.terminalLinks !== undefined,
    'At least one of staffAssignments or terminalLinks must be provided',
  );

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
    const parsed = schema.safeParse(input);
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
    const nextTerminalLinks =
      cmd.terminalLinks !== undefined
        ? cmd.terminalLinks.map((l) => ({ terminalId: l.terminalId, duId: l.duId ?? null }))
        : undefined;
    if (nextTerminalLinks !== undefined) {
      const terminalErr = await this.validateTerminalLinks(
        nextTerminalLinks,
        snapshot,
        ctx.organizationId,
        shift.stationId,
      );
      if (terminalErr) return err(terminalErr);
    }

    // 3. Detect attendant reassignments and enforce explicit re-attribution confirmation.
    const currentByDu = new Map(snapshot.staffAssignments.map((a) => [a.duId, a]));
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

    // 4. Compute atomic handover recalculations for any DU whose opening float changed.
    // Use post-edit DU ownership so simultaneous reassignment + float edit reflects
    // the updated productCashDrawer assignment.
    const handoverUpdates: ShiftSetupHandoverUpdate[] = [];
    if (cmd.staffAssignments !== undefined) {
      for (const next of cmd.staffAssignments) {
        const prev = currentByDu.get(next.duId);
        const handover = snapshot.handovers.find(
          (h) => h.duId === next.duId && (!prev || h.attendantId === prev.userId),
        );
        if (!handover) continue;
        if (prev && prev.openingFloat === next.openingFloat) continue;

        const postEditAttendantDus = cmd.staffAssignments
          .filter((a) => a.userId === next.userId)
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
        const recon = reconcileDrawer({
          openingFloat: next.openingFloat,
          expectedFuelSales: handover.expectedSales,
          merchandiseCash,
          cardHandedOver: handover.cardHandedOver,
          upiHandedOver: handover.upiHandedOver,
          creditSales: handover.creditSales,
          omcCardSales: handover.omcCardSales,
          cashHandedOver: handover.cashHandedOver,
          cashDrops: handover.cashDrops,
        });
        handoverUpdates.push({
          id: handover.id,
          openingFloat: String(next.openingFloat),
          expectedCash: String(recon.expectedCash),
          varianceAmount: String(recon.varianceAmount),
        });
      }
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
    };

    // 6. Persist atomically within the caller's transaction.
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

    const changeParts: string[] = [];
    if (
      handoverUpdates.length > 0 ||
      floatChanged(before.staffAssignments, after.staffAssignments)
    ) {
      changeParts.push('opening float');
    }
    if (attendantChanged(before.staffAssignments, after.staffAssignments)) {
      changeParts.push('attendant assignment');
    }
    if (terminalChanged(before.terminalLinks, after.terminalLinks)) {
      changeParts.push('terminal links');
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
    });
  }

  private async validateAssignments(
    assignments: Array<{ duId: string; userId: string; openingFloat: number }>,
    organizationId: string,
    stationId: string,
  ) {
    const inServiceDuIds = new Set(
      await this.deps.dispensers.listInServiceIds(organizationId, stationId),
    );
    const assignedDuIds = new Set(assignments.map((a) => a.duId));
    const unattendedDuIds = [...inServiceDuIds].filter((duId) => !assignedDuIds.has(duId));
    if (unattendedDuIds.length > 0) {
      return validationError('Every dispenser in service must retain an assigned attendant', {
        duIds: unattendedDuIds,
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
