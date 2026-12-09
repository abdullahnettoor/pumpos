import type { StockRemark, VarianceReason } from '../utils/stock-variance.js';

/**
 * Fuel Tank Stock & Variation Register contract (R04, #736).
 *
 * Composes per-tank daily book movement (opening, receipts, sales,
 * adjustments, expected closing) alongside recorded tank dips, per-product
 * variance tolerance, derived remarks, and fixed variance reasons.
 */

export interface TankVariationFilters {
  tankId?: string;
  productId?: string;
}

export interface TankVariationQuery extends TankVariationFilters {
  stationId: string;
  from: string;
  to: string;
}

export interface TankVariationDayRow {
  date: string;
  isPreview: boolean;
  tankId: string;
  tankName: string;
  productId: string;
  productName: string;
  productCode: string;
  unit: string;
  tolerancePct: number;
  openingBook: number;
  receipts: number;
  sales: number;
  adjusted: number;
  bookClosing: number;
  dipClosing: number | null;
  varianceL: number | null;
  /** `null` when no dip was recorded, or when `sales === 0` and `varianceL !== 0`. */
  variancePct: number | null;
  overLimit: boolean;
  remark: StockRemark | null;
  reason: VarianceReason | null;
  note: string | null;
}

export interface TankVariationTankSummary {
  tankId: string;
  tankName: string;
  productId: string;
  productName: string;
  productCode: string;
  capacity: number;
  unit: string;
  tolerancePct: number;
  /** Current cost price per unit; `null` when caller lacks `purchases.viewCosts`. */
  costPrice: number | null;
  opening: number;
  receipts: number;
  loads: number;
  sales: number;
  adjusted: number;
  bookClosing: number;
  dipClosing: number | null;
  gainL: number;
  lossL: number;
  netL: number;
  /** `netL * costPrice`; `null` when `costPrice === null`. */
  netValue: number | null;
  /** Net variance as a % of total sales in the period; `null` when `sales === 0` and `netL !== 0`. */
  variancePct: number | null;
  daysWithDip: number;
  daysOver: number;
}

export interface TankVariationFilterOptions {
  tanks: Array<{
    id: string;
    name: string;
    productId: string;
    productName: string;
    productCode: string;
  }>;
  fuels: Array<{
    id: string;
    name: string;
    code: string;
  }>;
}

export interface TankVariationReport {
  stationId: string;
  from: string;
  to: string;
  generatedAt: string;
  filters: {
    tankId: string | null;
    productId: string | null;
  };
  previewDates: string[];
  /** Shared tolerance % when all tanks match, or `null` when per-product tolerances differ. */
  uniformTolerancePct: number | null;
  totals: {
    opening: number;
    receipts: number;
    sales: number;
    bookClosing: number;
    dipClosing: number | null;
    netVariancePct: number | null;
    abnormalNetL: number;
  };
  kpis: {
    totalExcessL: number;
    totalLossL: number;
    netVarianceL: number;
    /** `null` when caller lacks `purchases.viewCosts`. */
    netVarianceValue: number | null;
    abnormalDays: number;
  };
  tanks: TankVariationTankSummary[];
  days: TankVariationDayRow[];
  abnormalRows: TankVariationDayRow[];
  availableFilters: TankVariationFilterOptions;
}
