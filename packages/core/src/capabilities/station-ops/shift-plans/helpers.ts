import { z } from 'zod';
import {
  detectShiftPlanConflicts,
  shiftBusinessDate,
  type ShiftPlanAssignmentInput,
  type ShiftPlanConflictWarning,
  type ShiftPlanTerminalLinkInput,
} from '@pump/shared';
import {
  BusinessEvents,
  eventFromContext,
  invariantViolation,
  notFoundError,
  validationError,
  type EventPublisher,
  type ExecutionContext,
} from '../../../kernel/index.js';
import type { CoreError, ShiftPlanStatus } from '@pump/shared';
import type { InServiceDispenserReader, StaffDirectory } from '../shifts/open-shift.js';
import type {
  ShiftPlanRepository,
  ShiftPlanResourceReader,
  ShiftPlanWithAssignments,
} from './ports.js';

export interface ShiftPlanValidationDeps {
  dispensers: InServiceDispenserReader;
  staff: StaffDirectory;
  resources: ShiftPlanResourceReader;
}

export function uniqueIds(ids: readonly string[]): string[] {
  return [...new Set(ids)];
}

export function findDuplicates(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) duplicates.add(id);
    else seen.add(id);
  }
  return [...duplicates];
}

const actorUuidSchema = z.string().uuid();

/**
 * Require a valid UUID `ctx.actorId` for NOT NULL `created_by` columns so
 * non-UUID fallbacks like `'system'` can never reach the database.
 */
export function requireActorUuid(
  actorId: string | null | undefined,
  action: string,
): { ok: true; actorId: string } | { ok: false; error: CoreError } {
  const parsed = actorUuidSchema.safeParse(actorId);
  if (!parsed.success) {
    return {
      ok: false,
      error: invariantViolation(`A valid user actorId is required to ${action}`),
    };
  }
  return { ok: true, actorId: parsed.data };
}

/**
 * Validate assignments and optional terminal links for a shift plan against
 * intra-plan invariants and live org/station active records.
 */
export async function validateShiftPlanResources(
  organizationId: string,
  stationId: string,
  assignments: readonly ShiftPlanAssignmentInput[],
  terminalLinks: readonly ShiftPlanTerminalLinkInput[],
  deps: ShiftPlanValidationDeps,
): Promise<CoreError | null> {
  if (assignments.length === 0) {
    return validationError('At least one dispenser assignment is required');
  }

  const duIds = assignments.map((a) => a.duId);
  const duplicateDuIds = findDuplicates(duIds);
  if (duplicateDuIds.length > 0) {
    return validationError('Each dispenser can appear at most once in a shift plan', {
      duIds: duplicateDuIds,
    });
  }

  const terminalIds = terminalLinks.map((t) => t.terminalId);
  const duplicateTerminalIds = findDuplicates(terminalIds);
  if (duplicateTerminalIds.length > 0) {
    return validationError('Each payment terminal can appear at most once in a shift plan', {
      terminalIds: duplicateTerminalIds,
    });
  }

  const requestedDuIds = uniqueIds(duIds);
  const assignedDuSet = new Set(requestedDuIds);
  const requestedTerminalIds = uniqueIds(terminalIds);

  // Any non-null DU on a terminal link must be assigned in this plan.
  const unassignedLinkDus = uniqueIds(
    terminalLinks
      .map((l) => l.duId)
      .filter((duId): duId is string => duId !== null && !assignedDuSet.has(duId)),
  );
  if (unassignedLinkDus.length > 0) {
    return validationError('Payment terminals can only link to dispensers assigned in this plan', {
      duIds: unassignedLinkDus,
    });
  }

  const requestedUserIds = uniqueIds(assignments.map((a) => a.userId));

  const [inServiceDuIds, assignableUserIds, activeTerminalIds] = await Promise.all([
    deps.dispensers.listInServiceIds(organizationId, stationId),
    deps.staff.findAssignableUserIds(organizationId, stationId, requestedUserIds),
    deps.resources.findActiveTerminalIds(organizationId, stationId, requestedTerminalIds),
  ]);

  const activeDuSet = new Set(inServiceDuIds);
  const invalidDuIds = requestedDuIds.filter((duId) => !activeDuSet.has(duId));
  if (invalidDuIds.length > 0) {
    return validationError('All dispensers must be active and belong to this station', {
      duIds: invalidDuIds,
    });
  }

  const invalidUserIds = requestedUserIds.filter((userId) => !assignableUserIds.has(userId));
  if (invalidUserIds.length > 0) {
    return validationError('Only active assignable users of this station can be planned', {
      userIds: invalidUserIds,
    });
  }

  const invalidTerminalIds = requestedTerminalIds.filter(
    (terminalId) => !activeTerminalIds.has(terminalId),
  );
  if (invalidTerminalIds.length > 0) {
    return validationError('All payment terminals must be active and belong to this station', {
      terminalIds: invalidTerminalIds,
    });
  }

  return null;
}

/**
 * Load plans in `[minDate - 1, maxDate + 1]` and return overlap warnings for
 * the target `planIds` (catching overnight shifts crossing day boundaries).
 */
export async function loadPlanConflictWarnings(
  repo: Pick<ShiftPlanRepository, 'listByStationDateRange'>,
  organizationId: string,
  stationId: string,
  minDate: string,
  maxDate: string,
  businessDayStartsAt: string | null | undefined,
  planIds: ReadonlySet<string>,
): Promise<ShiftPlanConflictWarning[]> {
  if (planIds.size === 0) return [];
  const windowPlans = await repo.listByStationDateRange(
    organizationId,
    stationId,
    shiftBusinessDate(minDate, -1),
    shiftBusinessDate(maxDate, 1),
  );
  return detectShiftPlanConflicts(windowPlans, businessDayStartsAt ?? '00:00').filter((w) =>
    planIds.has(w.planId),
  );
}

/**
 * Load a non-archived shift plan scoped to `(organizationId, stationId)` with
 * `FOR UPDATE` locking and reject `OPENED` plans before mutating.
 */
export async function loadEditableShiftPlan(
  repo: Pick<ShiftPlanRepository, 'findById'>,
  ctx: Pick<ExecutionContext, 'organizationId' | 'stationId'>,
  planId: string,
  openedErrorMessage: string,
): Promise<{ ok: true; plan: ShiftPlanWithAssignments } | { ok: false; error: CoreError }> {
  const existing = await repo.findById(ctx.organizationId, planId, { forUpdate: true });
  if (
    !existing ||
    existing.archivedAt !== null ||
    (ctx.stationId && existing.stationId !== ctx.stationId)
  ) {
    return { ok: false, error: notFoundError('ShiftPlan', planId) };
  }
  if (existing.status === 'OPENED') {
    return {
      ok: false,
      error: invariantViolation(openedErrorMessage, {
        planId: existing.id,
        openedShiftId: existing.openedShiftId,
      }),
    };
  }
  return { ok: true, plan: existing };
}

/** Publish `SHIFT_PLAN_SKIPPED` on transition to `SKIPPED`, else `SHIFT_PLAN_UPDATED`. */
export async function publishShiftPlanUpdateEvent(
  events: EventPublisher,
  ctx: ExecutionContext,
  updated: ShiftPlanWithAssignments,
  previousStatus: ShiftPlanStatus,
): Promise<void> {
  const transitionedToSkipped = previousStatus !== 'SKIPPED' && updated.status === 'SKIPPED';
  await events.publish([
    eventFromContext(ctx, {
      eventType: transitionedToSkipped
        ? BusinessEvents.SHIFT_PLAN_SKIPPED
        : BusinessEvents.SHIFT_PLAN_UPDATED,
      aggregateType: 'shift_plan',
      aggregateId: updated.id,
      stationId: updated.stationId,
      payload: {
        planId: updated.id,
        businessDate: updated.businessDate,
        shiftTemplateId: updated.shiftTemplateId,
        status: updated.status,
        previousStatus,
      },
    }),
  ]);
}
