export const POS_MODES = ['Cash', 'Card', 'UPI', 'Credit', 'OMC card'] as const;

export type PosMode = (typeof POS_MODES)[number];

export function settlesToAccount(mode: PosMode): boolean {
  return mode === 'Card' || mode === 'UPI' || mode === 'OMC card';
}

export interface PosReconciliationFilters {
  settledTo?: string;
  mode?: PosMode;
  terminalId?: string;
}

export interface PosReconciliationLine {
  date: string;
  mode: PosMode;
  terminalId: string | null;
  terminal: string;
  remark?: string;
  status?: 'pending' | 'difference';
  /** From the Shift Summaries' payment split. */
  recorded: number;
  /** Handover declaration (cash: declared + drops − floats; card/UPI: terminal totals). Null where none exists. */
  declared: number | null;
  /** Settlement credited to Bank (or OMC Wallet). Null where a mode never settles (cash, credit). */
  settled: number | null;
  /** MDR / bank charges deducted from the settlement. */
  charges: number | null;
  /** Card/UPI/OMC: declared (or recorded) − settled − charges. Cash: declared − recorded. */
  difference: number | null;
}

export interface PosReconciliationModeTotal {
  mode: PosMode;
  settlesInto: string;
  recorded: number;
  declared: number | null;
  settled: number | null;
  charges: number | null;
  difference: number | null;
}

export interface PosReconciliationSummary {
  cardUpiSales: number;
  settledToBank: number;
  bankCharges: number;
  unsettled: number;
  totalRecorded: number;
  totalDeclared: number;
  totalSettled: number;
  totalCharges: number;
  /** Unsettled across settling modes (Card + UPI + OMC card). */
  totalUnsettled: number;
}

export interface PosReconciliationTerminalOption {
  id: string;
  label: string;
}

export interface PosReconciliationReport {
  stationId: string;
  from: string;
  to: string;
  settledTo: string;
  generatedAt: string;
  filters: PosReconciliationFilters;
  summary: PosReconciliationSummary;
  modeTotals: PosReconciliationModeTotal[];
  /** Pre-computed recorded sales total per calendar date (YYYY-MM-DD). */
  dayTotals: Record<string, number>;
  lines: PosReconciliationLine[];
  terminals: PosReconciliationTerminalOption[];
}
