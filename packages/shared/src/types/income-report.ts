import type { HeadNature } from '../utils/head-nature.js';

/** Filters for the R13 Income Report. Period is an inclusive Entry Date range. */
export interface IncomeReportQuery {
  stationId: string;
  from: string;
  to: string;
  /** Filter by income head id. */
  headId?: string;
  /** Filter by the head's current Direct / Indirect type. */
  type?: HeadNature;
  /** Filter by Funding Account id. */
  fundingAccountId?: string;
}

/** One Income Office Record in the report, dated by Entry Date. */
export interface IncomeReportEntry {
  id: string;
  date: string;
  headId: string;
  head: string;
  type: HeadNature;
  /** Payer, or the record description when no payer was recorded. */
  payer: string;
  accountId: string;
  account: string;
  /** Taxable value with GST split frozen at capture. */
  taxable: number;
  /** GST % frozen at capture; 0 = recorded without GST. */
  gstRate: number;
  /** GST on this Income; 0 when recorded without GST. */
  gst: number;
  /** Total Income received. */
  amount: number;
}

export interface IncomeReportMoneyTotal {
  taxable: number;
  gst: number;
  amount: number;
}

/** Subtotal for one income head, using the head's current type. */
export interface IncomeReportHeadTotal extends IncomeReportMoneyTotal {
  headId: string;
  head: string;
  type: HeadNature;
  entries: number;
  /** Share of Grand total amount, as a percentage. */
  share: number;
}

/** Subtotal for one Funding Account. */
export interface IncomeReportAccountTotal {
  accountId: string;
  account: string;
  entries: number;
  amount: number;
  /** Share of Grand total amount, as a percentage. */
  share: number;
}

export interface IncomeReportRegisterGroup extends IncomeReportMoneyTotal {
  headId: string;
  head: string;
  type: HeadNature;
  entries: IncomeReportEntry[];
  /** Core-derived GST-rate summary for the printed head band. */
  gstRateSummary: string;
}

export interface IncomeReportTotals {
  direct: IncomeReportMoneyTotal;
  indirect: IncomeReportMoneyTotal;
  grand: IncomeReportMoneyTotal;
  /** Taxable value on Income records at the approved 18% GST rate. */
  taxableAt18Gst: number;
  entries: number;
}

export interface IncomeReportFilters {
  period: string;
  head: string;
  type: string;
  account: string;
}

export interface IncomeReport {
  stationId: string;
  from: string;
  to: string;
  generatedAt: string;
  filters: IncomeReportFilters;
  entries: IncomeReportEntry[];
  registerGroups: IncomeReportRegisterGroup[];
  byHead: IncomeReportHeadTotal[];
  byAccount: IncomeReportAccountTotal[];
  totals: IncomeReportTotals;
}
