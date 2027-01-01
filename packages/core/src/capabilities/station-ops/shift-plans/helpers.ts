import {
  detectShiftPlanConflicts,
  shiftBusinessDate,
  type ShiftPlanAssignmentInput,
  type ShiftPlanConflictWarning,
  type ShiftPlanTerminalLinkInput,
} from '@pump/shared';
import { validationError } from '../../../kernel/index.js';
import type { CoreError } from '@pump/shared';
import type { InServiceDispenserReader, StaffDirectory } from '../shifts/open-shift.js';
import type { ShiftPlanRepository, ShiftPlanResourceReader } from './ports.js';

export interface ShiftPlanValidationDeps {
  dispensers: InServiceDispenserReader;
  staff: StaffDirectory;
  resources: ShiftPlanResourceReader;
}

export function uniqueIds(ids: readonly string[]): string[] {
  return [...new Set(ids)];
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

  // Unique DU within a plan.
  const seenDuIds = new Set<string>();
  const duplicateDuIds: string[] = [];
  for (const a of assignments) {
    if (seenDuIds.has(a.duId)) {
      if (!duplicateDuIds.includes(a.duId)) duplicateDuIds.push(a.duId);
    } else {
      seenDuIds.add(a.duId);
    }
  }
  if (duplicateDuIds.length > 0) {
    return validationError('Each dispenser can appear at most once in a shift plan', {
      duIds: duplicateDuIds,
    });
  }

  // Unique terminal within a plan.
  const seenTerminalIds = new Set<string>();
  const duplicateTerminalIds: string[] = [];
  for (const link of terminalLinks) {
    if (seenTerminalIds.has(link.terminalId)) {
      if (!duplicateTerminalIds.includes(link.terminalId))
        duplicateTerminalIds.push(link.terminalId);
    } else {
      seenTerminalIds.add(link.terminalId);
    }
  }
  if (duplicateTerminalIds.length > 0) {
    return validationError('Each payment terminal can appear at most once in a shift plan', {
      terminalIds: duplicateTerminalIds,
    });
  }

  // Any non-null DU on a terminal link must be assigned in this plan.
  const unassignedLinkDus = uniqueIds(
    terminalLinks
      .map((l) => l.duId)
      .filter((duId): duId is string => duId !== null && !seenDuIds.has(duId)),
  );
  if (unassignedLinkDus.length > 0) {
    return validationError('Payment terminals can only link to dispensers assigned in this plan', {
      duIds: unassignedLinkDus,
    });
  }

  const requestedDuIds = [...seenDuIds];
  const requestedUserIds = uniqueIds(assignments.map((a) => a.userId));
  const requestedTerminalIds = [...seenTerminalIds];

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
