import {
  INDIAN_CASH_DENOMINATIONS,
  isTwoLevelVarianceSnapshot,
  num,
  round2,
  shiftDisplayLabel,
  type ShiftCashVarianceDay,
  type ShiftCashVarianceDenominationLine,
  type ShiftCashVarianceDenominations,
  type ShiftCashVarianceDrawer,
  type ShiftCashVarianceFilters,
  type ShiftCashVarianceLargestShort,
  type ShiftCashVarianceReport,
  type ShiftCashVarianceShift,
} from '@pump/shared';
import type { ShiftCashVarianceSourceRow } from './ports.js';

const VARIANCE_EPSILON = 0.005;

function isNonZero(n: number): boolean {
  return Math.abs(n) >= VARIANCE_EPSILON;
}

function drawerRemark(variance: number): string {
  if (variance < -VARIANCE_EPSILON) return 'Short at Handover';
  if (variance > VARIANCE_EPSILON) return 'Excess at Handover';
  return 'Tallied';
}

function officeRemark(variance: number): string {
  return isNonZero(variance) ? 'Office count variance' : 'Counted = declared total';
}

function buildDenominations(
  shiftId: string,
  shiftLabel: string,
  date: string,
  counts: Record<string, number> | null | undefined,
): ShiftCashVarianceDenominations | null {
  if (!counts) return null;
  const lines: ShiftCashVarianceDenominationLine[] = [];
  let counted = 0;
  for (const denom of INDIAN_CASH_DENOMINATIONS) {
    const count = Number(counts[String(denom)] ?? 0);
    if (!Number.isFinite(count) || count <= 0) continue;
    const value = round2(denom * count);
    counted = round2(counted + value);
    lines.push({
      denomination: denom,
      label: `₹${denom}`,
      count,
      value,
    });
  }
  if (lines.length === 0) return null;
  return {
    shiftId,
    shiftLabel,
    date,
    counted,
    lines,
  };
}

export function composeShiftCashVarianceReport(
  rows: ShiftCashVarianceSourceRow[],
  meta: { stationId: string; from: string; to: string; generatedAt: string },
  options: ShiftCashVarianceFilters = {},
): ShiftCashVarianceReport {
  const varianceOnly = Boolean(options.varianceOnly);

  const sorted = [...rows].sort((a, b) => {
    const d = a.businessDate.localeCompare(b.businessDate);
    if (d !== 0) return d;
    const seq = (a.shiftSequence ?? 0) - (b.shiftSequence ?? 0);
    if (seq !== 0) return seq;
    return (a.closedAt ?? '').localeCompare(b.closedAt ?? '');
  });

  const matchingShifts: ShiftCashVarianceShift[] = [];

  for (const row of sorted) {
    if (options.shiftId && row.shiftId !== options.shiftId) continue;

    const snap = row.snapshot ?? {};
    const twoLevel = isTwoLevelVarianceSnapshot(snap);
    const rawDrawers = twoLevel && Array.isArray(snap.drawers) ? snap.drawers : [];

    const mappedDrawers: ShiftCashVarianceDrawer[] = [];
    for (const d of rawDrawers) {
      const attendantId = d.attendantId ? String(d.attendantId) : '';
      const duId = d.duId ? String(d.duId) : '';
      if (!attendantId || !duId) continue;
      if (options.attendantId && attendantId !== options.attendantId) continue;
      if (options.duId && duId !== options.duId) continue;

      const openingFloat = round2(num(d.openingFloat));
      const cashSales = round2(num(d.cashSales));
      const cashDrops = round2(num(d.cashDrops) + num(d.closeCashDrops));
      const expected = round2(num(d.expectedCash));
      const declared = round2(num(d.cashHandedOver));
      const variance = round2(num(d.variance));

      mappedDrawers.push({
        attendantId,
        attendantName: d.attendantName ? String(d.attendantName) : 'Unknown',
        duId,
        duName: d.duName ? String(d.duName) : 'DU',
        openingFloat,
        cashSales,
        cashDrops,
        expected,
        declared,
        variance,
        remark: drawerRemark(variance),
      });
    }

    // If attendant or DU filter is active, exclude shifts that have no matching drawers.
    if ((options.attendantId || options.duId) && mappedDrawers.length === 0) {
      continue;
    }

    mappedDrawers.sort(
      (a, b) => a.attendantName.localeCompare(b.attendantName) || a.duName.localeCompare(b.duName),
    );

    const officeExpected = round2(num(snap.expectedDrawerCash));
    const officeCounted = round2(num(snap.closingCash));
    const officeVariance = round2(
      snap.officeCountVariance != null
        ? num(snap.officeCountVariance)
        : snap.cashVariance != null
          ? num(snap.cashVariance)
          : officeCounted - officeExpected,
    );
    const attendantVariance = twoLevel
      ? round2(mappedDrawers.reduce((sum, d) => sum + d.variance, 0))
      : 0;

    const shiftLabel = shiftDisplayLabel({
      businessDate: row.businessDate,
      shiftSequence: row.shiftSequence,
      shiftId: row.shiftId,
    });

    matchingShifts.push({
      shiftId: row.shiftId,
      date: row.businessDate,
      shiftLabel,
      shiftTemplateName: row.shiftTemplateName ?? null,
      shiftSequence: row.shiftSequence ?? null,
      closedAt: row.closedAt ?? null,
      twoLevel,
      drawers: mappedDrawers,
      unnamedCloseDrops: round2(num(snap.unassignedCloseCashDrops)),
      officeExpected,
      officeCounted,
      officeVariance,
      officeRemark: officeRemark(officeVariance),
      attendantVariance,
      denominations: buildDenominations(
        row.shiftId,
        shiftLabel,
        row.businessDate,
        row.denominationCount,
      ),
    });
  }

  // Summary & Day totals computed across all matching shifts (before varianceOnly detail filter).
  let drawerCount = 0;
  let totalAttendantVariance = 0;
  let totalOfficeVariance = 0;
  let shiftsWithVariance = 0;
  let largestShort: ShiftCashVarianceLargestShort | null = null;
  const dayMap = new Map<string, ShiftCashVarianceDay>();

  for (const s of matchingShifts) {
    drawerCount += s.drawers.length;
    totalAttendantVariance = round2(totalAttendantVariance + s.attendantVariance);
    totalOfficeVariance = round2(totalOfficeVariance + s.officeVariance);

    const hasShiftVariance =
      isNonZero(s.officeVariance) || s.drawers.some((d) => isNonZero(d.variance));
    if (hasShiftVariance) shiftsWithVariance += 1;

    for (const d of s.drawers) {
      if (d.variance < 0 && isNonZero(d.variance)) {
        if (!largestShort || d.variance < largestShort.amount) {
          largestShort = {
            amount: d.variance,
            attendantName: d.attendantName,
            shiftLabel: s.shiftLabel,
            date: s.date,
          };
        }
      }
    }

    const day = dayMap.get(s.date) ?? {
      date: s.date,
      shifts: 0,
      openingFloat: 0,
      cashSales: 0,
      cashDrops: 0,
      expected: 0,
      declared: 0,
      attendantVariance: 0,
      officeVariance: 0,
      totalVariance: 0,
    };
    day.shifts += 1;
    for (const d of s.drawers) {
      day.openingFloat = round2(day.openingFloat + d.openingFloat);
      day.cashSales = round2(day.cashSales + d.cashSales);
      day.cashDrops = round2(day.cashDrops + d.cashDrops);
      day.expected = round2(day.expected + d.expected);
      day.declared = round2(day.declared + d.declared);
    }
    day.attendantVariance = round2(day.attendantVariance + s.attendantVariance);
    day.officeVariance = round2(day.officeVariance + s.officeVariance);
    day.totalVariance = round2(day.attendantVariance + day.officeVariance);
    dayMap.set(s.date, day);
  }

  const visibleShifts = varianceOnly
    ? matchingShifts
        .filter((s) => isNonZero(s.officeVariance) || s.drawers.some((d) => isNonZero(d.variance)))
        .map((s) => ({
          ...s,
          drawers: s.drawers.filter((d) => isNonZero(d.variance)),
        }))
    : matchingShifts;

  let denominations: ShiftCashVarianceDenominations | null = null;
  for (let i = visibleShifts.length - 1; i >= 0; i -= 1) {
    if (visibleShifts[i].denominations) {
      denominations = visibleShifts[i].denominations;
      break;
    }
  }

  return {
    stationId: meta.stationId,
    from: meta.from,
    to: meta.to,
    generatedAt: meta.generatedAt,
    filters: {
      shiftId: options.shiftId,
      attendantId: options.attendantId,
      duId: options.duId,
      varianceOnly,
    },
    summary: {
      shiftCount: matchingShifts.length,
      drawerCount,
      attendantVariance: totalAttendantVariance,
      officeVariance: totalOfficeVariance,
      netVariance: round2(totalAttendantVariance + totalOfficeVariance),
      shiftsWithVariance,
      largestShort,
    },
    shifts: visibleShifts,
    days: [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    denominations,
  };
}
