import {
  checkOpeningReadingBounds,
  isUntouchedNozzleReading,
  num,
  openingReadingValueSchema,
  round2,
  roundQty,
} from '@pump/shared';
import { formatMoney, formatQuantity } from '../../utils/format.js';

export interface DuActivitySummary {
  handoverExists: boolean;
  creditOmcSalesCount: number;
  merchandiseSalesCount: number;
  totalCount: number;
}

export interface ActiveShiftAssignmentRow {
  duId: string;
  duCode?: string | null;
  duName?: string | null;
  userId: string;
  userName?: string | null;
  openingFloat?: number | string | null;
  activity?: DuActivitySummary | null;
}

export interface PendingReassignment {
  duId: string;
  duLabel: string;
  fromUserId: string;
  fromUserName: string;
  toUserId: string;
  toUserName: string;
  activity: DuActivitySummary;
}

export interface BlockedTerminalInfo {
  terminalId: string;
  duIds: Set<string>;
  cardAmount: number;
  upiAmount: number;
}

/**
 * Terminals that already have non-zero declared card or UPI amounts on any
 * saved handover in this shift. Matches the server guard in
 * `UpdateOpenShiftSetup.validateTerminalLinks`.
 */
export function findBlockedTerminals(
  terminalLinks: ReadonlyArray<{ terminalId: string; duId?: string | null }> | null | undefined,
  handovers:
    | ReadonlyArray<{
        duId?: string | null;
        terminalEntries?: ReadonlyArray<{
          terminalId: string;
          duId?: string | null;
          cardAmount?: number | string | null;
          upiAmount?: number | string | null;
        }> | null;
      }>
    | null
    | undefined,
): Map<string, BlockedTerminalInfo> {
  const blocked = new Map<string, BlockedTerminalInfo>();
  if (!terminalLinks || !handovers) return blocked;

  const linkByTerminal = new Map(terminalLinks.map((l) => [l.terminalId, l]));

  for (const handover of handovers) {
    for (const entry of handover.terminalEntries ?? []) {
      const card = Number(entry.cardAmount ?? 0);
      const upi = Number(entry.upiAmount ?? 0);
      if (card === 0 && upi === 0) continue;

      const link = linkByTerminal.get(entry.terminalId);
      if (!link) continue;

      const entryDuId = entry.duId ?? handover.duId ?? null;
      const linkDuId = link.duId ?? null;
      // Match server rule: if linked to a specific DU, only entries on that DU block moving/detaching.
      // If shared (null), any non-zero entry blocks detaching or moving away from that DU.
      if (linkDuId !== null && entryDuId !== linkDuId) continue;

      const existing = blocked.get(entry.terminalId);
      const duIds = new Set(existing?.duIds ?? []);
      if (entryDuId !== null) duIds.add(entryDuId);
      blocked.set(entry.terminalId, {
        terminalId: entry.terminalId,
        duIds,
        cardAmount: (existing?.cardAmount ?? 0) + card,
        upiAmount: (existing?.upiAmount ?? 0) + upi,
      });
    }
  }

  return blocked;
}

/**
 * Whether changing `terminalId` from its current DU to `nextDuId` is blocked
 * by non-zero declared handover entries.
 */
export function isTerminalMoveBlocked(
  terminalId: string,
  currentDuId: string | null,
  nextDuId: string | null,
  blocked: ReadonlyMap<string, BlockedTerminalInfo>,
): boolean {
  if (currentDuId === nextDuId) return false;
  const info = blocked.get(terminalId);
  if (!info) return false;
  if (currentDuId !== null) return info.duIds.has(currentDuId);
  // Shared terminal: moving to a specific DU is only safe when every non-zero
  // handover entry belongs to that exact DU. If entries exist on multiple DUs
  // (or on a different DU), moving to `nextDuId` is blocked.
  if (nextDuId === null) return false;
  if (info.duIds.size === 0) return true;
  for (const duId of info.duIds) {
    if (duId !== nextDuId) return true;
  }
  return false;
}

/**
 * Identify attendant swaps on DUs that already have recorded operational
 * activity, so the UI can require explicit re-attribution confirmation.
 */
export function detectReassignments(
  currentAssignments: ReadonlyArray<ActiveShiftAssignmentRow>,
  nextAssignments: ReadonlyArray<{ duId: string; userId: string }>,
  staffNameById: ReadonlyMap<string, string>,
): PendingReassignment[] {
  const currentByDu = new Map(currentAssignments.map((a) => [a.duId, a]));
  const pending: PendingReassignment[] = [];

  for (const next of nextAssignments) {
    const prev = currentByDu.get(next.duId);
    if (!prev || prev.userId === next.userId || !next.userId) continue;
    const activity = prev.activity;
    if (!activity || activity.totalCount <= 0) continue;

    pending.push({
      duId: next.duId,
      duLabel: prev.duCode || prev.duName || 'Dispenser',
      fromUserId: prev.userId,
      fromUserName: prev.userName || staffNameById.get(prev.userId) || 'previous attendant',
      toUserId: next.userId,
      toUserName: staffNameById.get(next.userId) || 'new attendant',
      activity,
    });
  }

  return pending;
}

function joinParts(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`;
}

/**
 * Format a clear confirmation sentence for a pending attendant swap, e.g.:
 * "1 handover and 4 credit sales will be re-attributed from Abu Huraira to Ravi K."
 */
export function describeReattribution(reassignment: PendingReassignment): string {
  const { activity, fromUserName, toUserName } = reassignment;
  const parts: string[] = [];
  if (activity.handoverExists) parts.push('1 handover');
  if (activity.creditOmcSalesCount > 0) {
    parts.push(
      `${activity.creditOmcSalesCount} credit/OMC ${activity.creditOmcSalesCount === 1 ? 'sale' : 'sales'}`,
    );
  }
  if (activity.merchandiseSalesCount > 0) {
    parts.push(
      `${activity.merchandiseSalesCount} product ${activity.merchandiseSalesCount === 1 ? 'sale' : 'sales'}`,
    );
  }
  const summary = parts.length > 0 ? joinParts(parts) : `${activity.totalCount} record(s)`;
  return `${summary} will be re-attributed from ${fromUserName} to ${toUserName}.`;
}

/**
 * Resolve the station's previous shift opening float for a given DU, used for
 * the non-blocking "> 3× previous shift float" warning in `OpenShiftForm`.
 */
export function previousShiftFloatForDu(
  duId: string,
  sources: {
    lastShift?: {
      openingFloat?: number | string | null;
      openingCash?: number | string | null;
      staffAssignments?: ReadonlyArray<{
        duId: string;
        openingFloat?: number | string | null;
      }> | null;
    } | null;
    lastShiftSummary?: {
      snapshotData?: {
        openingCash?: number | string | null;
        drawers?: ReadonlyArray<{
          duId?: string | null;
          openingFloat?: number | string | null;
        }> | null;
      } | null;
    } | null;
    dispenserCount?: number;
  },
): number | null {
  const lastAssign = sources.lastShift?.staffAssignments?.find((a) => a.duId === duId);
  const lastAssignFloat = Number(lastAssign?.openingFloat ?? NaN);
  if (Number.isFinite(lastAssignFloat) && lastAssignFloat > 0) return lastAssignFloat;

  const drawers = sources.lastShiftSummary?.snapshotData?.drawers;
  if (Array.isArray(drawers)) {
    const exact = drawers.find((d) => d.duId === duId);
    const exactFloat = Number(exact?.openingFloat ?? NaN);
    if (Number.isFinite(exactFloat) && exactFloat > 0) return exactFloat;
  }

  const directFloat = Number(sources.lastShift?.openingFloat ?? NaN);
  if (Number.isFinite(directFloat) && directFloat > 0) return directFloat;

  const totalCash = Number(
    sources.lastShift?.openingCash ?? sources.lastShiftSummary?.snapshotData?.openingCash ?? NaN,
  );
  if (Number.isFinite(totalCash) && totalCash > 0) {
    const count =
      sources.dispenserCount && sources.dispenserCount > 0
        ? sources.dispenserCount
        : Array.isArray(drawers) && drawers.length > 0
          ? drawers.length
          : 1;
    return round2(totalCash / count);
  }

  return null;
}

/**
 * Non-blocking preventive warning when an entered opening float is more than
 * 3× the station's previous shift float for that DU (#841).
 */
export function openingFloatWarning(
  enteredFloat: number,
  previousFloat: number | null | undefined,
): string | null {
  if (previousFloat == null || !Number.isFinite(previousFloat) || previousFloat <= 0) return null;
  if (!Number.isFinite(enteredFloat) || enteredFloat <= 0) return null;
  if (enteredFloat <= previousFloat * 3) return null;
  const formatted = formatMoney(previousFloat, {
    decimals: Number.isInteger(previousFloat) ? 0 : 2,
  });
  return `Usually ${formatted} — double-check for an extra zero`;
}

export interface ShiftSetupNozzleReadingInput {
  id?: string | null;
  nozzleId?: string | null;
  nozzleName?: string | null;
  productCode?: string | null;
  unit?: string | null;
  duId?: string | null;
  openingReading?: number | string | null;
  closingReading?: number | string | null;
  testingVolume?: number | string | null;
  hasPriorClosedShift?: boolean | null;
}

/** Format an opening reading draft without noisy trailing zeroes (e.g. 755053.000 → "755053"). */
export function formatOpeningReadingDraft(value: number | string | null | undefined): string {
  const n = Number(value ?? NaN);
  if (!Number.isFinite(n)) return '';
  return String(roundQty(n));
}

/**
 * First-shift nozzles currently running in the shift that have no prior
 * CLOSED/LOCKED shift. Absent `hasPriorClosedShift` stays non-editable (fail closed).
 */
export function editableFirstShiftReadings(
  readings: ReadonlyArray<ShiftSetupNozzleReadingInput> | null | undefined,
  activeDuIds: ReadonlySet<string>,
): ShiftSetupNozzleReadingInput[] {
  if (!readings) return [];
  return readings.filter(
    (r) =>
      Boolean(r.nozzleId) &&
      r.hasPriorClosedShift === false &&
      (!r.duId || activeDuIds.has(r.duId)),
  );
}

function toReadingBoundsInput(reading: ShiftSetupNozzleReadingInput) {
  return {
    openingReading: num(reading.openingReading),
    closingReading: num(reading.closingReading),
    testingVolume: num(reading.testingVolume),
  };
}

/** Whether a nozzle reading already carries a closing/testing entry or belongs to a handed-over DU. */
export function isNozzleReadingTouched(
  reading: ShiftSetupNozzleReadingInput,
  handedOverDuIds: ReadonlySet<string>,
): boolean {
  const hasHandover = Boolean(reading.duId && handedOverDuIds.has(reading.duId));
  return !isUntouchedNozzleReading(toReadingBoundsInput(reading), hasHandover);
}

/** Validate a single edited opening reading draft against the shared server rules. */
export function openingReadingEditError(
  reading: ShiftSetupNozzleReadingInput,
  rawDraft: string,
  handedOverDuIds: ReadonlySet<string>,
): string | null {
  const trimmed = rawDraft.trim();
  if (!trimmed) return 'Enter an opening reading.';
  const parsed = openingReadingValueSchema.safeParse(trimmed);
  if (!parsed.success) {
    return parsed.error.issues[0]?.message ?? 'Enter a valid opening reading.';
  }
  const hasHandover = Boolean(reading.duId && handedOverDuIds.has(reading.duId));
  const bounds = checkOpeningReadingBounds(toReadingBoundsInput(reading), parsed.data, hasHandover);
  if (!bounds.ok) {
    const unit = reading.unit || 'L';
    if (bounds.reason === 'exceeds_closing') {
      return `Cannot exceed closing reading (${formatQuantity(bounds.closingReading, unit, { decimals: 3 })}).`;
    }
    return `Leaves less than testing volume (${formatQuantity(bounds.testingVolume, unit, { decimals: 3 })}).`;
  }
  return null;
}

/** Return only first-shift nozzles whose opening reading actually changed (at 3 decimals). */
export function changedOpeningReadings(
  readings: ReadonlyArray<ShiftSetupNozzleReadingInput>,
  drafts: Readonly<Record<string, string>>,
): Array<{ nozzleId: string; openingReading: number }> {
  const changes: Array<{ nozzleId: string; openingReading: number }> = [];
  for (const r of readings) {
    const nozzleId = r.nozzleId;
    if (!nozzleId) continue;
    const raw = drafts[nozzleId];
    if (raw === undefined) continue;
    const parsed = openingReadingValueSchema.safeParse(raw.trim());
    if (!parsed.success) continue;
    const next = roundQty(parsed.data);
    const current = roundQty(num(r.openingReading));
    if (next !== current) {
      changes.push({ nozzleId, openingReading: next });
    }
  }
  return changes;
}
