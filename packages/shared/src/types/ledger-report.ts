/**
 * Ledger Report (R11): one money account, party, expense head or income head
 * with period opening, chronological running balance and closing.
 */

export const LEDGER_TYPES = ['account', 'customer', 'supplier', 'expense', 'income'] as const;
export type LedgerType = (typeof LEDGER_TYPES)[number];

export type LedgerKind = 'Account' | 'Customer' | 'Supplier' | 'Expense head' | 'Income head';

export interface LedgerReportRow {
  date: string;
  /** Human-readable document number; blank when the source has none. */
  voucherNo: string;
  particulars: string;
  /** A second, lighter line: vehicle and shift, Funding Account, invoice. */
  detail?: string;
  /** What raises balance (or amount, for a one-column head). */
  debit: number | null;
  /** What lowers balance. `null` prints a blank cell. */
  credit: number | null;
  /** Running balance after this posting, supplied by the core read model. */
  balance?: number;
}

export interface LedgerSectionTotals {
  debit: number;
  /** Period credit / outflow. Zero on one-column ledgers. */
  credit: number;
}

export interface LedgerSection {
  kind: LedgerKind;
  name: string;
  /** What the ledger is ("Financial Account · BANK"). */
  descriptor: string;
  period: string;
  /**
   * Column words. Money accounts read In / Out like the Cash Book; parties
   * read Debit / Credit. `credit: null` drops the column.
   */
  columns: { debit: string; credit: string | null; balance: string };
  /** The column that raises the balance: `debit`, or `credit` for suppliers. */
  raisedBy: 'debit' | 'credit';
  /** One line saying what raises and what lowers the balance. */
  caption: string;
  openingLabel: string;
  opening: number;
  rows: LedgerReportRow[];
  /** Period totals, supplied by the core read model. */
  totals?: LedgerSectionTotals;
  /** Closing = opening + what raised it − what lowered it. */
  closing?: number;
}

export interface LedgerReportFilters {
  ledgerType: string;
  ledger: string;
  period: string;
}

export interface LedgerReportData {
  filters: LedgerReportFilters;
  ledgers: LedgerSection[];
  stationId?: string;
  from?: string;
  to?: string;
  generatedAt?: string;
}

export interface LedgerReportQuery {
  stationId: string;
  ledgerType: LedgerType;
  ledgerId: string;
  from: string;
  to: string;
}

export const LEDGER_TYPE_LABELS: Record<LedgerType, string> = {
  account: 'Financial Account',
  customer: 'Customer',
  supplier: 'Supplier',
  expense: 'Expense head',
  income: 'Income head',
};
