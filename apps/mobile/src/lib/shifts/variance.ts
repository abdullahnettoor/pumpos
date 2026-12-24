/**
 * Cash variance of a closed Shift, read from its immutable Shift Summary
 * snapshot (never recomputed). Two levels (ADR 0005, #287):
 *  - ATTENDANT variance: each Drawer's declared cash against its expected cash,
 *    named by Dispenser Unit;
 *  - OFFICE count variance: the cash counted at close against what the Drawers
 *    declared.
 * Snapshots closed before #287 carry one `cashVariance` that already includes
 * the attendant shortage; they have no second level.
 */
import {
  dispenserLabel,
  isBalancedVariance,
  isTwoLevelVarianceSnapshot,
  snapshotDrawersWithCodes,
} from '@pump/shared';
import { num, round2 } from '../num.js';
import type { Snapshot } from '../home/sales.js';
import { byLargestVariance, offLabel, type DrawerOff } from '../variance.js';

/** The level a variance figure belongs to; one name for it on every screen. */
export type VarianceLevelKey = 'attendants' | 'office' | 'single';

export const VARIANCE_LEVEL_LABEL: Record<VarianceLevelKey, string> = {
  attendants: 'Attendants',
  office: 'Office count',
  // A single-level snapshot has one figure: counted cash against expected cash.
  single: 'Counted cash',
};

export interface ShiftVariance {
  twoLevel: boolean;
  /** Σ Drawer variance; null for a snapshot closed under the single-level model. */
  attendant: number | null;
  /** Counted cash against declared cash (single-level: the one cash variance). */
  office: number;
  /** The figure a row or headline shows: attendant when off, else office. */
  headline: number;
  /** Which level `headline` is: name it wherever the figure is shown. */
  headlineLevel: VarianceLevelKey;
  /** Who it belongs to: "DU3 short", "DU1 over +1 more", "Office count". */
  headlineNote: string;
  /** Drawers that are off, largest first. */
  drawersOff: DrawerOff[];
}

const off = (v: number) => !isBalancedVariance(v);

export function drawerName(d: Snapshot): string {
  return String(
    dispenserLabel({
      duCode: typeof d.duCode === 'string' ? d.duCode : null,
      duName: typeof d.duName === 'string' ? d.duName : null,
    }) ||
      d.attendantName ||
      'Drawer',
  );
}

export function deriveShiftVariance(snap: Snapshot): ShiftVariance {
  const twoLevel = isTwoLevelVarianceSnapshot(snap);
  const attendant = twoLevel ? round2(num(snap.attendantVariance)) : null;
  const office = round2(
    twoLevel ? num(snap.officeCountVariance ?? snap.cashVariance) : num(snap.cashVariance),
  );
  const drawersOff = snapshotDrawersWithCodes<Snapshot>(snap)
    .filter((d) => d.variance != null && off(num(d.variance)))
    .map((d) => ({ name: drawerName(d), variance: num(d.variance) }))
    .sort(byLargestVariance);

  const attendantOff = attendant !== null && off(attendant);
  const headline = attendantOff ? attendant : office;
  const headlineLevel: VarianceLevelKey = !twoLevel
    ? 'single'
    : attendantOff
      ? 'attendants'
      : 'office';
  let headlineNote = 'Balanced';
  if (off(headline)) {
    headlineNote =
      attendantOff || !twoLevel
        ? drawersOff.length > 0
          ? offLabel(drawersOff)
          : headline < 0
            ? 'Short'
            : 'Over'
        : 'Office count';
  }
  return { twoLevel, attendant, office, headline, headlineLevel, headlineNote, drawersOff };
}
