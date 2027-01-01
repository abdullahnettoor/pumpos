import { businessDateDiffDays } from './business-date.js';
import { templateWindow } from './shift-timeline.js';
import type { ShiftPlanStatus } from '../schemas/shift-plans.js';

export type ShiftPlanConflictResourceType = 'DU' | 'ATTENDANT' | 'TERMINAL';

export interface ShiftPlanConflictCandidate {
  id: string;
  stationId?: string;
  businessDate: string; // YYYY-MM-DD
  status: ShiftPlanStatus;
  templateName: string;
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  assignments: readonly { duId: string; userId: string }[];
  terminalLinks: readonly { terminalId: string; duId: string | null }[];
}

export interface ShiftPlanConflictWarning {
  planId: string;
  conflictingPlanId: string;
  conflictingTemplateName: string;
  conflictingBusinessDate: string;
  resourceType: ShiftPlanConflictResourceType;
  resourceId: string;
}

const DAY_MINUTES = 1440;
const MS_PER_MINUTE = 60_000;

function parseHhMmToMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

/**
 * Concrete `[startMinute, endMinute)` interval for a plan anchored to the
 * station's Business Day start boundary, relative to `anchorDate`.
 * Reuses `templateWindow` so Scheduled Shift Window math lives in one place.
 */
export function shiftPlanIntervalMinutes(
  plan: Pick<ShiftPlanConflictCandidate, 'businessDate' | 'startTime' | 'endTime'>,
  businessDayStartsAt: string,
  anchorDate: string,
): { startMinute: number; endMinute: number } {
  const dayStartMinute = businessDateDiffDays(anchorDate, plan.businessDate) * DAY_MINUTES;
  const win = templateWindow(
    { startTime: plan.startTime, endTime: plan.endTime },
    dayStartMinute * MS_PER_MINUTE,
    parseHhMmToMinutes(businessDayStartsAt),
  );
  return {
    startMinute: Math.round(win.startAt / MS_PER_MINUTE),
    endMinute: Math.round(win.endAt / MS_PER_MINUTE),
  };
}

/**
 * Detect overlapping resource assignments across active `PLANNED` shift plans
 * at the same Station (non-blocking warnings for both API and UI).
 *
 * Uses half-open `[startMinute, endMinute)` intervals so back-to-back shifts
 * (e.g. `06:00–14:00` and `14:00–22:00`) do not conflict, while overnight
 * templates crossing midnight or the Business Day boundary properly detect
 * overlaps with day D+1 plans.
 */
export function detectShiftPlanConflicts(
  plans: readonly ShiftPlanConflictCandidate[],
  businessDayStartsAt = '00:00',
): ShiftPlanConflictWarning[] {
  const planned = plans.filter((p) => p.status === 'PLANNED');
  if (planned.length < 2) return [];

  const anchorDate = planned.reduce(
    (min, p) => (p.businessDate < min ? p.businessDate : min),
    planned[0].businessDate,
  );

  const prepared = planned.map((plan) => {
    const interval = shiftPlanIntervalMinutes(plan, businessDayStartsAt, anchorDate);
    return {
      plan,
      startMinute: interval.startMinute,
      endMinute: interval.endMinute,
      duIds: new Set(plan.assignments.map((a) => a.duId)),
      userIds: new Set(plan.assignments.map((a) => a.userId)),
      terminalIds: new Set(plan.terminalLinks.map((t) => t.terminalId)),
    };
  });

  const warnings: ShiftPlanConflictWarning[] = [];
  const seen = new Set<string>();

  const pushWarning = (
    plan: ShiftPlanConflictCandidate,
    other: ShiftPlanConflictCandidate,
    resourceType: ShiftPlanConflictResourceType,
    resourceId: string,
  ) => {
    const key = `${plan.id}|${other.id}|${resourceType}|${resourceId}`;
    if (seen.has(key)) return;
    seen.add(key);
    warnings.push({
      planId: plan.id,
      conflictingPlanId: other.id,
      conflictingTemplateName: other.templateName,
      conflictingBusinessDate: other.businessDate,
      resourceType,
      resourceId,
    });
  };

  for (let i = 0; i < prepared.length; i++) {
    const a = prepared[i];
    for (let j = i + 1; j < prepared.length; j++) {
      const b = prepared[j];
      if (a.plan.id === b.plan.id) continue;
      if (
        a.plan.stationId !== undefined &&
        b.plan.stationId !== undefined &&
        a.plan.stationId !== b.plan.stationId
      ) {
        continue;
      }
      const overlaps = Math.max(a.startMinute, b.startMinute) < Math.min(a.endMinute, b.endMinute);
      if (!overlaps) continue;

      for (const duId of a.duIds) {
        if (b.duIds.has(duId)) {
          pushWarning(a.plan, b.plan, 'DU', duId);
          pushWarning(b.plan, a.plan, 'DU', duId);
        }
      }
      for (const userId of a.userIds) {
        if (b.userIds.has(userId)) {
          pushWarning(a.plan, b.plan, 'ATTENDANT', userId);
          pushWarning(b.plan, a.plan, 'ATTENDANT', userId);
        }
      }
      for (const terminalId of a.terminalIds) {
        if (b.terminalIds.has(terminalId)) {
          pushWarning(a.plan, b.plan, 'TERMINAL', terminalId);
          pushWarning(b.plan, a.plan, 'TERMINAL', terminalId);
        }
      }
    }
  }

  warnings.sort(
    (a, b) =>
      a.planId.localeCompare(b.planId) ||
      a.conflictingBusinessDate.localeCompare(b.conflictingBusinessDate) ||
      a.conflictingPlanId.localeCompare(b.conflictingPlanId) ||
      a.resourceType.localeCompare(b.resourceType) ||
      a.resourceId.localeCompare(b.resourceId),
  );

  return warnings;
}
