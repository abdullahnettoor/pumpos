export const CASH_BOOK_ENTRY_TYPES = [
  'Shift close',
  'Collection',
  'Expense',
  'Income',
  'Supplier payment',
  'Transfer',
  'Other',
] as const;

export type CashBookEntryType = (typeof CASH_BOOK_ENTRY_TYPES)[number];

export const CASH_BOOK_VOUCHER_TYPES = [
  'SHIFT',
  'COL',
  'EXP',
  'INC',
  'SPY',
  'TRF',
  'OPENING',
  'SETTLEMENT',
  'BANK_CHARGE',
  'INTEREST',
  'ADJUSTMENT',
  'OTHER',
] as const;

export type CashBookVoucherType = (typeof CASH_BOOK_VOUCHER_TYPES)[number];

export const CASH_BOOK_SOURCE_CLASSIFICATION = {
  OPENING: { entryType: 'Other', voucherType: 'OPENING' },
  SALE_CASH: { entryType: 'Shift close', voucherType: 'SHIFT' },
  SALE_CARD: { entryType: 'Other', voucherType: 'SHIFT' },
  SALE_OMC: { entryType: 'Other', voucherType: 'SHIFT' },
  COLLECTION: { entryType: 'Collection', voucherType: 'COL' },
  EXPENSE: { entryType: 'Expense', voucherType: 'EXP' },
  INCOME: { entryType: 'Income', voucherType: 'INC' },
  SUPPLIER_PAYMENT: { entryType: 'Supplier payment', voucherType: 'SPY' },
  DEPOSIT: { entryType: 'Transfer', voucherType: 'TRF' },
  TRANSFER: { entryType: 'Transfer', voucherType: 'TRF' },
  SETTLEMENT: { entryType: 'Other', voucherType: 'SETTLEMENT' },
  BANK_CHARGE: { entryType: 'Other', voucherType: 'BANK_CHARGE' },
  INTEREST: { entryType: 'Other', voucherType: 'INTEREST' },
  ADJUSTMENT: { entryType: 'Other', voucherType: 'ADJUSTMENT' },
} as const satisfies Record<
  string,
  { entryType: CashBookEntryType; voucherType: CashBookVoucherType }
>;

export interface CashBookReportFilters {
  accountId?: string;
  entryType?: CashBookEntryType;
  voucherType?: CashBookVoucherType;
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
  voucherType: CashBookVoucherType;
  type: CashBookEntryType;
  particulars: string;
  detail: string | null;
  shiftCash?: {
    counted: number;
    drops: number;
    openingFloats: number;
    cashReceived: number;
  } | null;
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
