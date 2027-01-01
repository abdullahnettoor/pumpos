import {
  dispenserLabel,
  shiftBusinessDate,
  toMinutes,
  type ShiftPlanConflictWarning,
  type ShiftPlanStatus,
} from '@pump/shared';
import type { CopyShiftPlansResponse, ShiftPlanWithAssignments } from '../../services/cloud.js';
import { shortMonth } from '../../utils/format.js';

const DAY_MINUTES = 1440;
const TICK_COUNT = 6; // 6 intervals of 4h = 24h

export function formatMinutesHHMM(totalMinutes: number): string {
  const normalized = ((totalMinutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** 7 tick labels every 4 hours starting from the station's Business Day start (e.g. 06:00 → 06:00). */
export function timelineTicks(dayStartsAt: string): string[] {
  const startMin = toMinutes(dayStartsAt);
  return Array.from({ length: TICK_COUNT + 1 }, (_, i) => formatMinutesHHMM(startMin + i * 240));
}

/** Shift window length in hours (handles overnight wrap past midnight). */
export function durationHours(startTime: string, endTime: string): number {
  const start = toMinutes(startTime);
  const end = toMinutes(endTime);
  const diff = (end - start + DAY_MINUTES) % DAY_MINUTES || DAY_MINUTES;
  return Math.round((diff / 60) * 10) / 10;
}

/** Proportional offset and span (%) on a 24h axis anchored to `dayStartsAt`. */
export function relativeWindowPercent(
  startTime: string,
  endTime: string,
  dayStartsAt: string,
): { leftPct: number; widthPct: number } {
  const dayStartMin = toMinutes(dayStartsAt);
  const rawStart = toMinutes(startTime);
  const rawEnd = toMinutes(endTime);
  const offsetStart = (rawStart - dayStartMin + DAY_MINUTES) % DAY_MINUTES;
  const duration = (rawEnd - rawStart + DAY_MINUTES) % DAY_MINUTES || DAY_MINUTES;
  return {
    leftPct: (offsetStart / DAY_MINUTES) * 100,
    widthPct: Math.min(100 - (offsetStart / DAY_MINUTES) * 100, (duration / DAY_MINUTES) * 100),
  };
}

/** Returns 7 consecutive YYYY-MM-DD dates for the Mon–Sun week containing `anchorDate`. */
export function weekDatesFor(anchorDate: string): string[] {
  const [y, m, d] = anchorDate.split('-').map(Number);
  if (!y || !m || !d) {
    return Array.from({ length: 7 }, (_, i) => shiftBusinessDate(anchorDate, i));
  }
  const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
  const daysSinceMonday = (utcDay + 6) % 7;
  const monday = shiftBusinessDate(anchorDate, -daysSinceMonday);
  return Array.from({ length: 7 }, (_, i) => shiftBusinessDate(monday, i));
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function formatWeekdayShort(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

export function formatDayMonthShort(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return `${d} ${shortMonth(m)}`;
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function planStatusTone(status: ShiftPlanStatus): 'success' | 'neutral' | 'warning' {
  if (status === 'OPENED') return 'success';
  if (status === 'SKIPPED') return 'neutral';
  return 'warning';
}

export function planStatusLabel(status: ShiftPlanStatus): string {
  if (status === 'OPENED') return 'Opened';
  if (status === 'SKIPPED') return 'Skipped';
  return 'Planned';
}

export interface LaidOutWeekPlan {
  plan: ShiftPlanWithAssignments;
  topPct: number;
  heightPct: number;
  lane: number;
  totalLanes: number;
}

/**
 * Connected-cluster interval lane splitting for the 24h vertical Week grid:
 * overlapping staggered rotations (e.g. 8h vs. 12h) split side-by-side while
 * non-overlapping shifts span the full column width.
 */
export function assignDayLanes(
  datePlans: readonly ShiftPlanWithAssignments[],
  dayStartsAt: string,
): LaidOutWeekPlan[] {
  const items = datePlans.map((plan) => {
    const { leftPct: topPct, widthPct: heightPct } = relativeWindowPercent(
      plan.startTime,
      plan.endTime,
      dayStartsAt,
    );
    return { plan, topPct, heightPct, endPct: topPct + heightPct };
  });

  items.sort((a, b) => a.topPct - b.topPct || b.heightPct - a.heightPct);

  const clusters: Array<typeof items> = [];
  for (const item of items) {
    const last = clusters[clusters.length - 1];
    if (!last) {
      clusters.push([item]);
      continue;
    }
    const maxEnd = Math.max(...last.map((x) => x.endPct));
    if (item.topPct < maxEnd - 0.01) {
      last.push(item);
    } else {
      clusters.push([item]);
    }
  }

  const out: LaidOutWeekPlan[] = [];
  for (const cluster of clusters) {
    const laneEnds: number[] = [];
    const placed: Array<{ item: (typeof items)[number]; lane: number }> = [];
    for (const item of cluster) {
      let lane = laneEnds.findIndex((end) => end <= item.topPct + 0.01);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(item.endPct);
      } else {
        laneEnds[lane] = item.endPct;
      }
      placed.push({ item, lane });
    }
    const totalLanes = Math.max(1, laneEnds.length);
    for (const { item, lane } of placed) {
      out.push({
        plan: item.plan,
        topPct: item.topPct,
        heightPct: item.heightPct,
        lane,
        totalLanes,
      });
    }
  }

  return out;
}

export function groupConflictsByPlan(
  warnings: readonly ShiftPlanConflictWarning[],
): Map<string, ShiftPlanConflictWarning[]> {
  const map = new Map<string, ShiftPlanConflictWarning[]>();
  for (const w of warnings) {
    const list = map.get(w.planId) ?? [];
    list.push(w);
    map.set(w.planId, list);
  }
  return map;
}

export interface ConflictLabelLookup {
  dispenserLabelById: Map<string, string>;
  userNameById: Map<string, string>;
  terminalLabelById: Map<string, string>;
}

export function conflictResourceLabel(
  warning: ShiftPlanConflictWarning,
  lookup: ConflictLabelLookup,
): string {
  if (warning.resourceType === 'DU') {
    return lookup.dispenserLabelById.get(warning.resourceId) ?? 'Dispenser';
  }
  if (warning.resourceType === 'ATTENDANT') {
    return lookup.userNameById.get(warning.resourceId) ?? 'Attendant';
  }
  return lookup.terminalLabelById.get(warning.resourceId) ?? 'Terminal';
}

export function conflictResourceKindLabel(type: ShiftPlanConflictWarning['resourceType']): string {
  if (type === 'DU') return 'Dispenser';
  if (type === 'ATTENDANT') return 'Attendant';
  return 'Terminal';
}

export function buildConflictLookup(
  plans: readonly ShiftPlanWithAssignments[],
  dispensers: readonly { id: string; code?: string | null; name?: string | null }[],
  users: readonly { id: string; fullName: string }[],
  terminals: readonly { id: string; label: string }[],
): ConflictLabelLookup {
  const dispenserLabelById = new Map<string, string>();
  const userNameById = new Map<string, string>();
  const terminalLabelById = new Map<string, string>();

  for (const du of dispensers) {
    const label = dispenserLabel({ duCode: du.code, duName: du.name }) ?? du.code ?? du.name;
    if (label) dispenserLabelById.set(du.id, label);
  }
  for (const u of users) userNameById.set(u.id, u.fullName);
  for (const t of terminals) terminalLabelById.set(t.id, t.label);

  for (const plan of plans) {
    for (const a of plan.assignments) {
      if (!dispenserLabelById.has(a.duId)) {
        const label = dispenserLabel({ duCode: a.duCode, duName: a.duName }) ?? a.duCode;
        if (label) dispenserLabelById.set(a.duId, label);
      }
      if (!userNameById.has(a.userId)) userNameById.set(a.userId, a.userName);
    }
    for (const t of plan.terminalLinks) {
      if (!terminalLabelById.has(t.terminalId)) {
        terminalLabelById.set(t.terminalId, t.terminalLabel);
      }
    }
  }

  return { dispenserLabelById, userNameById, terminalLabelById };
}

export function describeConflict(
  warning: ShiftPlanConflictWarning,
  lookup: ConflictLabelLookup,
): string {
  const resource = conflictResourceLabel(warning, lookup);
  return `${resource} overlaps with ${warning.conflictingTemplateName} (${formatDayMonthShort(warning.conflictingBusinessDate)})`;
}

export interface AttendantDayLoad {
  userId: string;
  userName: string;
  hours: number;
  shifts: number;
  hasConflict: boolean;
}

/**
 * Summarize each Attendant's scheduled hours and shift count across non-SKIPPED
 * plans for one Business Day. An Attendant assigned to 2 DUs in the same Shift
 * counts as 1 Shift and 1× that Shift's duration (not double-counted).
 */
export function computeAttendantDayLoad(
  dayPlans: readonly ShiftPlanWithAssignments[],
  conflictsByPlan: ReadonlyMap<string, readonly ShiftPlanConflictWarning[]>,
): AttendantDayLoad[] {
  const byUser = new Map<
    string,
    { userId: string; userName: string; hours: number; planIds: Set<string>; hasConflict: boolean }
  >();

  for (const plan of dayPlans) {
    if (plan.status === 'SKIPPED') continue;
    const hrs = durationHours(plan.startTime, plan.endTime);
    const planConflicts = conflictsByPlan.get(plan.id) ?? [];
    const seenInPlan = new Set<string>();

    for (const a of plan.assignments) {
      if (seenInPlan.has(a.userId)) continue;
      seenInPlan.add(a.userId);
      const entry = byUser.get(a.userId) ?? {
        userId: a.userId,
        userName: a.userName,
        hours: 0,
        planIds: new Set<string>(),
        hasConflict: false,
      };
      entry.hours = Math.round((entry.hours + hrs) * 10) / 10;
      entry.planIds.add(plan.id);
      if (planConflicts.some((c) => c.resourceType === 'ATTENDANT' && c.resourceId === a.userId)) {
        entry.hasConflict = true;
      }
      byUser.set(a.userId, entry);
    }
  }

  return [...byUser.values()]
    .map((entry) => ({
      userId: entry.userId,
      userName: entry.userName,
      hours: entry.hours,
      shifts: entry.planIds.size,
      hasConflict: entry.hasConflict,
    }))
    .sort(
      (a, b) =>
        Number(b.hasConflict) - Number(a.hasConflict) ||
        b.hours - a.hours ||
        a.userName.localeCompare(b.userName),
    );
}

export function formatCopyToastMessage(res: CopyShiftPlansResponse): {
  title: string;
  description: string;
  isInfoOnly: boolean;
} {
  const existingCount = res.notices.filter((n) => n.reason === 'SLOT_EXISTS').length;
  const inactiveCount = res.notices.filter((n) => n.reason === 'TEMPLATE_INACTIVE').length;
  const emptyCount = res.notices.filter((n) => n.reason === 'NO_ACTIVE_ASSIGNMENTS').length;

  const copiedPart = `Copied ${res.copiedCount} shift${res.copiedCount === 1 ? '' : 's'}`;
  const parts: string[] = [];
  if (existingCount > 0) {
    parts.push(`${existingCount} existing slot${existingCount === 1 ? '' : 's'} kept`);
  } else if (res.skippedCount > 0 && inactiveCount === 0 && emptyCount === 0) {
    parts.push(`${res.skippedCount} existing slot${res.skippedCount === 1 ? '' : 's'} kept`);
  }
  if (inactiveCount > 0) {
    parts.push(`${inactiveCount} inactive template${inactiveCount === 1 ? '' : 's'} skipped`);
  }
  if (emptyCount > 0) {
    parts.push(`${emptyCount} with no active assignments skipped`);
  }

  if (res.copiedCount === 0 && res.skippedCount === 0) {
    return {
      title: 'Nothing to copy',
      description: 'No active planned shifts were found in the source period.',
      isInfoOnly: true,
    };
  }

  return {
    title: res.copiedCount === 0 ? 'No new shifts copied' : copiedPart,
    description: [copiedPart, ...parts].join(' · '),
    isInfoOnly: res.copiedCount === 0,
  };
}
