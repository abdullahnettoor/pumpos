export interface ShiftCashVarianceQuery {
  organizationId: string;
  stationId: string;
  from: string;
  to: string;
  shiftId?: string;
}

export interface ShiftCashVarianceSnapshotDrawer {
  attendantId?: string;
  attendantName?: string | null;
  duId?: string;
  duName?: string | null;
  openingFloat?: number | string | null;
  cashSales?: number | string | null;
  cashDrops?: number | string | null;
  closeCashDrops?: number | string | null;
  expectedCash?: number | string | null;
  cashHandedOver?: number | string | null;
  variance?: number | string | null;
}

export interface ShiftCashVarianceSourceRow {
  shiftId: string;
  businessDate: string;
  shiftSequence: number | null;
  shiftTemplateName: string | null;
  closedAt: string | null;
  denominationCount: Record<string, number> | null;
  snapshot: {
    cashVarianceModel?: unknown;
    closingCash?: number | string | null;
    expectedDrawerCash?: number | string | null;
    cashVariance?: number | string | null;
    officeCountVariance?: number | string | null;
    attendantVariance?: number | string | null;
    unassignedCloseCashDrops?: number | string | null;
    drawers?: ShiftCashVarianceSnapshotDrawer[] | null;
  };
}

export interface ShiftCashVarianceReader {
  /** Closed/locked shifts with shift summaries in the business-date range. */
  read(query: ShiftCashVarianceQuery): Promise<ShiftCashVarianceSourceRow[]>;
}
