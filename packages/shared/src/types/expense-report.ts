import type { HeadNature } from '../utils/head-nature.js';

export const HANDOVER_CASH_DRAWER_SOURCE = 'HANDOVER_CASH_DRAWER';

/** Filters for the R12 Expense Report. Period is an inclusive Entry Date range. */
export interface ExpenseReportQuery {
  stationId: string;
  from: string;
  to: string;
  /** Filter by expense head id. */
  headId?: string;
  /** Filter by the head's current Direct / Indirect type. */
  type?: HeadNature;
  /** Filter by Funding Account id. */
  fundingAccountId?: string;
}

/** Office expenses use Entry Date; stock consumed internally uses the Business Date. */
export interface ExpenseReportEntry {
  mode?: 'STOCK_OWN_USE' | 'CASH_DRAWER';
  id: string;
  date: string;
  headId: string;
  head: string;
  type: HeadNature;
  /** The record description; Expenses have no separate payee field. */
  payee: string;
  accountId: string;
  account: string;
  amount: number;
}

/** Subtotal for one expense head, using the head's current type. */
export interface ExpenseReportHeadTotal {
  headId: string;
  head: string;
  type: HeadNature;
  entries: number;
  amount: number;
  /** Share of Grand total, as a percentage. */
  share: number;
}

/** Subtotal for one Funding Account. */
export interface ExpenseReportAccountTotal {
  accountId: string;
  account: string;
  entries: number;
  amount: number;
  /** Share of Grand total, as a percentage. */
  share: number;
}

export interface ExpenseReportRegisterGroup {
  headId: string;
  head: string;
  type: HeadNature;
  entries: ExpenseReportEntry[];
  subtotal: number;
}

export interface ExpenseReportTotals {
  direct: number;
  indirect: number;
  grand: number;
  entries: number;
  /** Direct expenses as a percentage of Grand total. */
  directShare: number;
  /** Indirect expenses as a percentage of Grand total. */
  indirectShare: number;
}

export interface ExpenseReportFilters {
  period: string;
  head: string;
  type: string;
  account: string;
}

export interface ExpenseReport {
  stationId: string;
  from: string;
  to: string;
  generatedAt: string;
  filters: ExpenseReportFilters;
  entries: ExpenseReportEntry[];
  registerGroups: ExpenseReportRegisterGroup[];
  byHead: ExpenseReportHeadTotal[];
  byAccount: ExpenseReportAccountTotal[];
  totals: ExpenseReportTotals;
}
