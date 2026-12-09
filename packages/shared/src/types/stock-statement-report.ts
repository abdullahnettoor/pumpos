import type { StockRemark, VarianceReason } from '../utils/stock-variance.js';

/**
 * Stock Statement (period) report contract (R03, #737).
 *
 * Composes per-product stock over a Business Date range from `stock_movements`
 * and `stock_variances`:
 *   Expected Closing = Opening + Receipts - Sales (+ manual Adjustments)
 *   Variance         = Actual Closing - Expected Closing (negative = loss)
 *   Remark           = autoStockRemark(variance, sales, tolerancePct, isFuel)
 *   Stock value      = Actual Closing * current cost price (`products.cost_basis`)
 */

export interface StockStatementFilters {
  category?: string;
  productId?: string;
  lowStockOnly?: boolean;
}

export interface StockStatementQuery extends StockStatementFilters {
  stationId: string;
  from: string;
  to: string;
}

export interface StockStatementLine {
  productId: string;
  product: string;
  code: string;
  category: string;
  type: 'Fuel' | 'Product';
  unit: string;
  opening: number;
  /** Fuel: measured Decantation receipts; products: Purchases. */
  inQty: number;
  /** Fuel: nozzle litres net of testing; products: Product Sales. */
  outQty: number;
  /** Manual stock adjustments / mid-period opening balance movements. */
  adjustedQty: number;
  /** Expected Closing = Opening + Receipts - Sales (+ Adjustments). */
  expectedClosing: number;
  /** Actual Closing = Expected Closing + Variance (physical dip / count). */
  closing: number;
  /** Variance = Actual Closing - Expected Closing (negative = loss, positive = excess). */
  variance: number;
  /** Per-product tolerance (% of sales). */
  tolerancePct: number;
  /** Auto-derived from variance and tolerance setting. */
  remark: StockRemark;
  /** Latest variance reason recorded during the period, if any. */
  reason: VarianceReason | string | null;
  /** Current cost price per unit (fuel VAT inclusive; products ex GST). */
  rate: number | null;
  /** Actual closing * rate, rounded to 2 decimals. */
  stockValue: number | null;
  /** Products only (fuel is watched by Days of Cover). */
  reorderLevel: number | null;
  /** True when reorderLevel is set and closing < reorderLevel. */
  isLow: boolean;
}

export interface StockStatementCategoryRow {
  category: string;
  itemCount: number;
  /** Null when items in the category mix incompatible units. */
  closingQty: number | null;
  unit: string | null;
  stockValue: number | null;
  sharePct: number | null;
  belowReorderCount: number;
}

export interface StockStatementBelowReorderRow {
  productId: string;
  product: string;
  category: string;
  unit: string;
  closing: number;
  reorderLevel: number;
  belowBy: number;
  /** Estimated days of stock left based on period sales rate, or null when no sales. */
  daysLeft: number | null;
}

export interface StockStatementVariationPoint {
  date: string;
  /** Daily variance in product unit (negative = loss, positive = excess). */
  variance: number;
  /** True when |variance| exceeds the product's tolerance. */
  abnormal: boolean;
}

export interface StockStatementVariationGraph {
  productId: string;
  label: string;
  unit: string;
  tolerancePct: number;
  points: StockStatementVariationPoint[];
}

export interface StockStatementFilterOptions {
  categories: string[];
  products: Array<{ id: string; name: string; category: string; type: 'Fuel' | 'Product' }>;
}

export interface StockStatementReport {
  stationId: string;
  from: string;
  to: string;
  generatedAt: string;
  filters: {
    category: string | null;
    productId: string | null;
    lowStockOnly: boolean;
  };
  previewDates: string[];
  kpis: {
    totalStockValue: number | null;
    fuelStockValue: number | null;
    productStockValue: number | null;
    lossOverToleranceCount: number;
    belowReorderCount: number;
  };
  lines: StockStatementLine[];
  categoryBreakdown: StockStatementCategoryRow[];
  belowReorder: StockStatementBelowReorderRow[];
  variationGraph: StockStatementVariationGraph | null;
  availableFilters: StockStatementFilterOptions;
}
