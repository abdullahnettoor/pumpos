export interface PosReconciliationQuery {
  organizationId: string;
  stationId: string;
  from: string;
  to: string;
  settledTo: string;
}

export interface PosReconciliationSnapshotDrawer {
  openingFloat?: number | string | null;
  cashDrops?: number | string | null;
  closeCashDrops?: number | string | null;
  cashHandedOver?: number | string | null;
}

export interface PosReconciliationShiftRow {
  shiftId: string;
  businessDate: string;
  snapshot: {
    cashVarianceModel?: unknown;
    payments?: {
      cash?: number | string | null;
      card?: number | string | null;
      upi?: number | string | null;
      credit?: number | string | null;
      omcCard?: number | string | null;
    } | null;
    reconciliation?: {
      cashSales?: number | string | null;
    } | null;
    creditSalesTotal?: number | string | null;
    drawers?: PosReconciliationSnapshotDrawer[] | null;
  };
}

export interface PosReconciliationTerminalEntryRow {
  businessDate: string;
  terminalId: string;
  terminalLabel: string;
  clearingAccountId: string | null;
  cardAmount: number;
  upiAmount: number;
  batchRef: string | null;
}

export interface PosReconciliationSettlementRow {
  entryDate: string;
  accountId: string;
  accountType: string;
  terminalId: string | null;
  sourceType: 'SETTLEMENT' | 'BANK_CHARGE' | 'SALE_OMC';
  amount: number;
  notes: string | null;
}

export interface PosReconciliationTerminalRow {
  id: string;
  label: string;
  clearingAccountId: string | null;
}

export interface PosReconciliationSource {
  shifts: PosReconciliationShiftRow[];
  terminalEntries: PosReconciliationTerminalEntryRow[];
  settlements: PosReconciliationSettlementRow[];
  terminals: PosReconciliationTerminalRow[];
}

export interface PosReconciliationReader {
  read(query: PosReconciliationQuery): Promise<PosReconciliationSource>;
}
