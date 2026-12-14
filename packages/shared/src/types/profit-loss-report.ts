/**
 * R16 Profit & Loss statement report contract (#749).
 *
 * Trading section (revenue, cost of sales, gross profit) plus other income and
 * Direct / Indirect expenses to net profit, compared against the previous
 * period. Every total, change, and margin is computed in `@pump/core`.
 */

export interface ProfitLossStatementQuery {
  stationId: string;
  /** Inclusive YYYY-MM-DD start date (Business Date for sales, Entry Date for office records). */
  from: string;
  /** Inclusive YYYY-MM-DD end date. */
  to: string;
}

/** One statement line in both periods; `detail` prints small under the label (e.g. quantity sold). */
export interface ProfitLossLine {
  id: string;
  label: string;
  detail?: string;
  now: number;
  prev: number;
  /** `now - prev`, rounded to 2 decimals. */
  change: number;
  /** `((now - prev) / |prev|) * 100`, or `null` when `prev === 0`. */
  changePct: number | null;
}

/** A margin ratio in each period and its change in percentage points. */
export interface ProfitLossMarginLine {
  label: string;
  /** Percentage (e.g. `4.25`), or `null` when revenue is 0. */
  nowPct: number | null;
  /** Percentage in the previous period, or `null` when previous revenue is 0. */
  prevPct: number | null;
  /** `nowPct - prevPct` in percentage points, or `null` when either period lacks revenue. */
  ptsChange: number | null;
}

export interface ProfitLossStatementTotals {
  fuelRev: ProfitLossLine;
  prodRev: ProfitLossLine;
  revenue: ProfitLossLine;
  fuelCost: ProfitLossLine;
  prodCost: ProfitLossLine;
  cost: ProfitLossLine;
  gross: ProfitLossLine;
  income: ProfitLossLine;
  direct: ProfitLossLine;
  indirect: ProfitLossLine;
  expenses: ProfitLossLine;
  net: ProfitLossLine;
  grossMargin: ProfitLossMarginLine;
  netMargin: ProfitLossMarginLine;
}

export interface ProfitLossStatementReport {
  stationId: string;
  stationName: string;
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  periods: {
    now: string;
    prev: string;
  };
  filters: {
    period: string;
    compare: string;
    station: string;
  };
  /** True when one or more open Business Days were previewed live. */
  hasPreview: boolean;
  /** Open Business Dates (YYYY-MM-DD, ascending) included as live preview. */
  previewDates: string[];
  revenue: {
    fuel: ProfitLossLine[];
    products: ProfitLossLine[];
  };
  costOfSales: {
    fuel: ProfitLossLine[];
    products: ProfitLossLine[];
  };
  /** Income Office Records by head, net of GST. */
  otherIncome: ProfitLossLine[];
  /** Expenses by head where `expense_categories.kind === 'DIRECT'`. */
  directExpenses: ProfitLossLine[];
  /** Expenses by head where `expense_categories.kind !== 'DIRECT'`. */
  indirectExpenses: ProfitLossLine[];
  totals: ProfitLossStatementTotals;
  generatedAt: string;
}
