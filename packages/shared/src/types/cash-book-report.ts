export type CashBookEntryType =
  | 'Shift close'
  | 'Collection'
  | 'Expense'
  | 'Income'
  | 'Supplier payment'
  | 'Transfer'
  | 'Other';

export interface CashBookReportFilters {
  accountId?: string;
  entryType?: CashBookEntryType;
  voucherType?: string;
}

export interface CashBookReportAccount {
  id: string;
  name: string;
  accountType: string;
  code: string;
}

export interface CashBookReportEntry {
  id: string;
  date: string;
  voucher: string;
  voucherType: string;
  type: CashBookEntryType;
  particulars: string;
  detail: string | null;
  receipt: number;
  payment: number;
  balance: number;
}

export interface CashBookReportDay {
  date: string;
  opening: number;
  receipts: number;
  payments: number;
  closing: number;
  entries: CashBookReportEntry[];
}

export interface CashBookReport {
  stationId: string;
  from: string;
  to: string;
  generatedAt: string;
  filters: CashBookReportFilters;
  accounts: CashBookReportAccount[];
  account: CashBookReportAccount | null;
  opening: number;
  receipts: number;
  payments: number;
  closing: number;
  days: CashBookReportDay[];
}
