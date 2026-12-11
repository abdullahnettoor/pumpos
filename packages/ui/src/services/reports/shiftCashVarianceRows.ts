import type { ShiftCashVarianceShift } from '@pump/shared';

export interface ShiftCashVarianceDetailRow {
  key: string;
  kind: 'drawer' | 'office';
  date: string;
  shiftLabel: string;
  shiftTemplateName: string | null;
  label: string;
  openingFloat: number | null;
  cashSales: number | null;
  cashDrops: number | null;
  expected: number;
  declared: number;
  variance: number;
  remark: string;
}

export function buildShiftCashVarianceDetailRows(
  shifts: ShiftCashVarianceShift[],
): ShiftCashVarianceDetailRow[] {
  const rows: ShiftCashVarianceDetailRow[] = [];
  for (const s of shifts) {
    for (const d of s.drawers) {
      rows.push({
        key: `${s.shiftId}:drawer:${d.attendantId}:${d.duId}`,
        kind: 'drawer',
        date: s.date,
        shiftLabel: s.shiftLabel,
        shiftTemplateName: s.shiftTemplateName,
        label: `${d.attendantName} · ${d.duName}`,
        openingFloat: d.openingFloat,
        cashSales: d.cashSales,
        cashDrops: d.cashDrops || null,
        expected: d.expected,
        declared: d.declared,
        variance: d.variance,
        remark: d.remark,
      });
    }
    rows.push({
      key: `${s.shiftId}:office`,
      kind: 'office',
      date: s.date,
      shiftLabel: s.shiftLabel,
      shiftTemplateName: s.shiftTemplateName,
      label: 'Office count',
      openingFloat: null,
      cashSales: null,
      cashDrops: s.unnamedCloseDrops || null,
      expected: s.officeExpected,
      declared: s.officeCounted,
      variance: s.officeVariance,
      remark: s.officeRemark,
    });
  }
  return rows;
}
