import type { StockStatementFilters, StockStatementReport } from '@pump/shared';

export interface StockStatementReportQuery extends StockStatementFilters {
  organizationId: string;
  stationId: string;
  from: string;
  to: string;
}

export interface StockStatementProductSource {
  id: string;
  name: string;
  code: string;
  productType: string;
  inventoryType: string;
  category: string | null;
  unit: string;
  costBasis: number;
  reorderLevel: number | null;
  varianceTolerancePct: number | string | null;
  hasTankAtStation: boolean;
}

export interface StockStatementMovementAggSource {
  productId: string;
  opening: number;
  inQty: number;
  outQty: number;
  adjustedQty: number;
  varianceQty: number;
}

export interface StockStatementDailyMovementSource {
  productId: string;
  businessDate: string;
  salesQty: number;
  varianceQty: number;
}

export interface StockStatementReasonSource {
  productId: string;
  reason: string;
}

export interface StockStatementReportSource {
  days: Array<{ businessDate: string; status: string }>;
  products: StockStatementProductSource[];
  movementAggs: StockStatementMovementAggSource[];
  dailyMovements: StockStatementDailyMovementSource[];
  reasons: StockStatementReasonSource[];
}

export interface StockStatementReportReader {
  read(query: StockStatementReportQuery): Promise<StockStatementReportSource>;
}

export type { StockStatementReport };
