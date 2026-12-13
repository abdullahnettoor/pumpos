import type { HeadNature } from '@pump/shared';

/** One sales day: the DSSR `pnl` block of its snapshot or live preview. */
export interface ProfitLossSalesDay {
  date: string;
  live: boolean;
  pnl: Record<string, unknown> | null | undefined;
}

export interface ProfitLossOfficeHeadLine {
  date: string;
  headId: string;
  headName: string;
  amount: number;
}

export interface ProfitLossExpenseHeadLine extends ProfitLossOfficeHeadLine {
  kind: HeadNature;
}

export interface ProfitLossStatementReadQuery {
  organizationId: string;
  stationId: string;
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
}

export interface ProfitLossProductGstLine {
  date: string;
  productId: string;
  /** Output GST (`cgst + sgst + igst + cess`) frozen on merchandise `sale_items`. */
  gst: number;
}

export interface ProfitLossStatementSource {
  stationName: string;
  /** Sealed DSSR snapshots + live open-day previews covering [previousFrom, to]. */
  salesDays: ProfitLossSalesDay[];
  /** Merchandise output GST by (Business Date, product) to report Product Sales net of GST. */
  productGstLines?: ProfitLossProductGstLine[];
  /** Non-voided Income Office Records net of GST covering [previousFrom, to]. */
  incomeLines: ProfitLossOfficeHeadLine[];
  /** Non-voided Expense Office Records with live category kind covering [previousFrom, to]. */
  expenseLines: ProfitLossExpenseHeadLine[];
  /** Product unit lookup (productId -> raw unit code) for quantity detail labels. */
  productUnits?: Record<string, string>;
}

export interface ProfitLossStatementReader {
  read(query: ProfitLossStatementReadQuery): Promise<ProfitLossStatementSource>;
}
