export interface ShiftCashVarianceFilters {
  shiftId?: string;
  attendantId?: string;
  duId?: string;
  varianceOnly?: boolean;
}

export interface ShiftCashVarianceDrawer {
  attendantId: string;
  attendantName: string;
  duId: string;
  duName: string;
  openingFloat: number;
  cashSales: number;
  /** Handover cash drops + named close cash drops for this drawer. */
  cashDrops: number;
  /** Opening Float + DU cash sales − Cash Drops. */
  expected: number;
  /** Declared cash at Handover. */
  declared: number;
  /** Attendant variance: declared − expected (negative = short). */
  variance: number;
  remark: string;
}

export interface ShiftCashVarianceShift {
  shiftId: string;
  date: string;
  shiftLabel: string;
  shiftTemplateName: string | null;
  shiftSequence: number | null;
  closedAt: string | null;
  twoLevel: boolean;
  drawers: ShiftCashVarianceDrawer[];
  /** Cash Drops at close that name no Drawer: they reduce the office's expected cash. */
  unnamedCloseDrops: number;
  /** Total declared − unnamed close drops. */
  officeExpected: number;
  /** Counted cash at shift close. */
  officeCounted: number;
  /** officeCounted − officeExpected (negative = short). */
  officeVariance: number;
  officeRemark: string;
  /** Sum of drawer variances in this shift (0 for legacy single-level). */
  attendantVariance: number;
  /** Office count denomination breakdown (from B6), if recorded. */
  denominations: ShiftCashVarianceDenominations | null;
}

export interface ShiftCashVarianceDay {
  date: string;
  shifts: number;
  openingFloat: number;
  cashSales: number;
  cashDrops: number;
  expected: number;
  declared: number;
  attendantVariance: number;
  officeVariance: number;
  totalVariance: number;
}

export interface ShiftCashVarianceDenominationLine {
  denomination: number;
  label: string;
  count: number;
  value: number;
}

export interface ShiftCashVarianceDenominations {
  shiftId: string;
  shiftLabel: string;
  date: string;
  counted: number;
  lines: ShiftCashVarianceDenominationLine[];
}

export interface ShiftCashVarianceLargestShort {
  amount: number;
  attendantName: string;
  shiftLabel: string;
  date: string;
}

export interface ShiftCashVarianceSummary {
  shiftCount: number;
  drawerCount: number;
  attendantVariance: number;
  officeVariance: number;
  netVariance: number;
  shiftsWithVariance: number;
  largestShort: ShiftCashVarianceLargestShort | null;
}

export interface ShiftCashVarianceReport {
  stationId: string;
  from: string;
  to: string;
  generatedAt: string;
  filters: {
    shiftId?: string;
    attendantId?: string;
    duId?: string;
    varianceOnly: boolean;
  };
  summary: ShiftCashVarianceSummary;
  shifts: ShiftCashVarianceShift[];
  days: ShiftCashVarianceDay[];
  /** Latest shift in the filtered set with a recorded office denomination count, if any. */
  denominations: ShiftCashVarianceDenominations | null;
}
