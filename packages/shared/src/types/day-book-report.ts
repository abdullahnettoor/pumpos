export const DAY_BOOK_VOUCHER_TYPES = [
  'Sale',
  'Credit sale',
  'Collection',
  'Income',
  'Purchase',
  'Decantation',
  'Expense',
  'Supplier payment',
  'Transfer',
  'Settlement',
  'Bank charge',
  'Adjustment',
] as const;

export type DayBookVoucherType = (typeof DAY_BOOK_VOUCHER_TYPES)[number];

export interface DayBookReportFilters {
  voucherType?: DayBookVoucherType;
  party?: string;
  accountId?: string;
  accountName?: string;
}

export interface DayBookKpis {
  sales: number;
  collectionsIncome: number;
  purchases: number;
  expensesSupplierPayments: number;
}

export interface DayBookEntry {
  id: string;
  time: string;
  type: DayBookVoucherType;
  voucherNo: string;
  shift: string | null;
  party: string;
  particulars: string;
  detail: string | null;
  debit: number | null;
  credit: number | null;
  accountId?: string;
  accountName?: string;
  transferId?: string;
  sourceShiftId?: string;
  sourceProductId?: string;
  grossAmount?: number;
}

export interface DayBookSummary {
  type: DayBookVoucherType;
  world: 'Forecourt' | 'Office' | 'Office / stock' | 'Stock (no money)' | 'Own accounts';
  entries: number;
  debit: number;
  credit: number;
}

export interface DayBookReport {
  stationId: string;
  date: string;
  generatedAt: string;
  filters: DayBookReportFilters;
  forecourt: DayBookEntry[];
  office: DayBookEntry[];
  summary: DayBookSummary[];
  forecourtDebit: number;
  forecourtCredit: number;
  officeDebit: number;
  officeCredit: number;
  totalDebit: number;
  totalCredit: number;
  kpis: DayBookKpis;
}
