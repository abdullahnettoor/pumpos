/**
 * Insights — sales block wire contract (`GET /api/reports/insights/sales`).
 *
 * Every figure is read from SEALED data: DSSR snapshots of closed Business Days
 * and the Shift Summaries of their Shifts. Composition lives in core; the shape
 * is shared because the mobile Insights tab renders exactly what the API
 * returns and calculates nothing itself.
 */

import type { ProductType } from './core.js';
import type { CategoryKind } from '../utils/head-nature.js';
import {
  businessDateDiffDays,
  isValidBusinessDate,
  shiftBusinessDate,
} from '../utils/business-date.js';
import { round2 } from '../utils/money.js';

/** Range lengths the Insights tab offers, in Business Days. */
export const INSIGHTS_RANGE_DAYS = [7, 30, 90] as const;
export type InsightsRangeDays = (typeof INSIGHTS_RANGE_DAYS)[number];

/** The dashboard's trend window. Only the sales block accepts it; no picker offers it. */
export const DASHBOARD_TREND_DAYS = 14 as const;
export type SalesInsightsDays = InsightsRangeDays | typeof DASHBOARD_TREND_DAYS;

/** Maximum inclusive days accepted for an arbitrary `from`/`to` Insights query (leap year). */
export const INSIGHTS_MAX_RANGE_DAYS = 366;

/** Preset windows for the Insights page range picker. */
export const INSIGHTS_RANGE_PRESETS = [
  'this_week',
  'this_month',
  'last_30_days',
  'this_quarter',
  'custom',
] as const;
export type InsightsRangePreset = (typeof INSIGHTS_RANGE_PRESETS)[number];

/** Comparison period modes for the Insights page. */
export const INSIGHTS_COMPARISON_MODES = [
  'previous_period',
  'same_period_last_year',
  'custom',
] as const;
export type InsightsComparisonMode = (typeof INSIGHTS_COMPARISON_MODES)[number];

/** Closed Business Days each period needs before the tab compares it with the other. */
export const INSIGHTS_MIN_COMPARABLE_DAYS = 3;

/** Weekdays ordered Monday..Sunday using JS/Postgres DOW numbering (1=Mon..6=Sat, 0=Sun). */
export const INSIGHTS_WEEKDAYS = [
  { weekday: 1, label: 'Mon' },
  { weekday: 2, label: 'Tue' },
  { weekday: 3, label: 'Wed' },
  { weekday: 4, label: 'Thu' },
  { weekday: 5, label: 'Fri' },
  { weekday: 6, label: 'Sat' },
  { weekday: 0, label: 'Sun' },
] as const;
export type InsightsWeekdayLabel = (typeof INSIGHTS_WEEKDAYS)[number]['label'];

export interface InsightsDateRange {
  /** First Business Date of the period (inclusive, `YYYY-MM-DD`). */
  from: string;
  /** Last Business Date of the period (inclusive, `YYYY-MM-DD`). */
  to: string;
}

/** Optional query parameters for arbitrary-range Insights reads. */
export interface InsightsRangeFilter {
  from?: string;
  to?: string;
  compareFrom?: string;
  compareTo?: string;
  includeDrafts?: boolean;
  productId?: string;
  category?: ProductType;
}

/** Signed and percentage delta between a current value and its comparison value. */
export interface InsightsDelta {
  current: number;
  previous: number;
  diff: number;
  pct: number | null;
}

const round1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  return [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

function parseDateParts(date: string): { year: number; month: number; day: number } {
  if (!isValidBusinessDate(date)) {
    throw new Error(`Invalid Business Date: ${date}`);
  }
  return {
    year: Number(date.slice(0, 4)),
    month: Number(date.slice(5, 7)),
    day: Number(date.slice(8, 10)),
  };
}

function formatDateParts(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function shiftDateYears(date: string, deltaYears: number): string {
  const { year, month, day } = parseDateParts(date);
  const targetYear = year + deltaYears;
  const clampedDay = Math.min(day, daysInMonth(targetYear, month));
  return formatDateParts(targetYear, month, clampedDay);
}

/** JS/Postgres day of week for a `YYYY-MM-DD` Business Date (0 = Sunday, 1 = Monday, ..., 6 = Saturday). */
export function weekdayOfBusinessDate(date: string): number {
  const { year, month, day } = parseDateParts(date);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/**
 * Resolve an Insights preset range relative to a station Business Date (`YYYY-MM-DD`).
 * Uses `shiftBusinessDate` and calendar parts only (never wall-clock UTC slicing).
 */
export function resolveInsightsPresetRange(
  preset: InsightsRangePreset,
  referenceDate: string,
  customRange?: InsightsDateRange,
): InsightsDateRange {
  const { year, month } = parseDateParts(referenceDate);
  switch (preset) {
    case 'this_week': {
      const dow = weekdayOfBusinessDate(referenceDate);
      const offsetFromMonday = (dow + 6) % 7;
      return { from: shiftBusinessDate(referenceDate, -offsetFromMonday), to: referenceDate };
    }
    case 'this_month':
      return { from: formatDateParts(year, month, 1), to: referenceDate };
    case 'last_30_days':
      return { from: shiftBusinessDate(referenceDate, -29), to: referenceDate };
    case 'this_quarter': {
      const quarterStartMonth = Math.floor((month - 1) / 3) * 3 + 1;
      return { from: formatDateParts(year, quarterStartMonth, 1), to: referenceDate };
    }
    case 'custom':
      if (!customRange) {
        throw new Error('Custom preset requires a from/to range');
      }
      return { from: customRange.from, to: customRange.to };
  }
}

/**
 * Resolve the comparison period for an Insights date range:
 * - `previous_period`: equal-length window immediately before `range.from`.
 * - `same_period_last_year`: same calendar dates one year earlier (Feb 29 -> Feb 28 on non-leap years).
 * - `custom`: caller-supplied `customRange`.
 */
export function resolveInsightsComparisonRange(
  range: InsightsDateRange,
  mode: InsightsComparisonMode,
  customRange?: InsightsDateRange,
): InsightsDateRange {
  parseDateParts(range.from);
  parseDateParts(range.to);
  switch (mode) {
    case 'previous_period': {
      const length = businessDateDiffDays(range.from, range.to) + 1;
      return {
        from: shiftBusinessDate(range.from, -length),
        to: shiftBusinessDate(range.from, -1),
      };
    }
    case 'same_period_last_year':
      return {
        from: shiftDateYears(range.from, -1),
        to: shiftDateYears(range.to, -1),
      };
    case 'custom':
      if (!customRange) {
        throw new Error('Custom comparison mode requires a compareFrom/compareTo range');
      }
      return { from: customRange.from, to: customRange.to };
  }
}

/** Compute difference and percentage change between a current and previous metric value. */
export function insightsDelta(current: number, previous: number): InsightsDelta {
  return {
    current: round2(current),
    previous: round2(previous),
    diff: round2(current - previous),
    pct: previous > 0 ? round1(((current - previous) / previous) * 100) : null,
  };
}

/** One calendar day of the sales trend. */
export interface InsightsTrendDay {
  date: string;
  /** Fuel + product sales of the day; 0 when the day has no included Business Day. */
  sales: number;
  /** Net fuel volume of the day; 0 when the day has no included Business Day. */
  volume: number;
  /** False for a date with no closed Business Day (station closed, or still open). */
  closed: boolean;
  /** True when this date is an open/draft Business Day included via `includeDrafts=true`. */
  draft?: boolean;
}

/** One product's revenue & quantity across current and comparison periods. */
export interface InsightsProductBreakdownLine {
  productId: string | null;
  productCode: string;
  name: string;
  /** Category derived from DSSR `productType` (`FUEL`, `LUBRICANT`, `ADDITIVE`, etc.). */
  category: ProductType;
  unit: string;
  revenue: number;
  previousRevenue: number;
  /** Share of the current period's total revenue (0-100, one decimal). */
  revenueShare: number;
  revenueChangePct: number | null;
  quantity: number;
  previousQuantity: number;
  quantityChangePct: number | null;
}

/** Sales & quantity grouped by DSSR `productType` category. */
export interface InsightsCategoryBreakdownLine {
  category: ProductType;
  revenue: number;
  previousRevenue: number;
  /** Share of the current period's total revenue (0-100, one decimal). */
  share: number;
  changePct: number | null;
  quantity: number;
  previousQuantity: number;
}

/** Average sales & volume by day of week (Mon..Sun). */
export interface InsightsDayOfWeekLine {
  /** JS/Postgres DOW convention: 1 = Mon, ..., 6 = Sat, 0 = Sun. */
  weekday: number;
  label: InsightsWeekdayLabel;
  avgSales: number;
  avgVolume: number;
  previousAvgSales: number;
  previousAvgVolume: number;
  days: number;
  previousDays: number;
  /** Percent change of `avgSales` vs `previousAvgSales`; null when either weekday has no days or base is 0. */
  changePct: number | null;
}

/** One fuel grade's share of the period's litres. */
export interface InsightsProductMixLine {
  productCode: string;
  litres: number;
  /** Percent of the period's litres (0-100, one decimal). */
  share: number;
}

/** Fuel sold in a unit other than litres (CNG / Auto-LPG in kg): shown beside the mix, never in its shares. */
export interface InsightsOtherUnitFuel {
  productCode: string;
  quantity: number;
  unit: string;
}

export interface InsightsOtherProducts {
  /** Lubes & others (product) sales over the period. */
  total: number;
  previousTotal: number;
  /**
   * Percent change of the per-closed-day average vs the previous period; null
   * when the two periods are not comparable (see `changePct` of `InsightsSales`).
   */
  changePct: number | null;
  /** Best seller by revenue over the period (`quantity` is its unit count). */
  top: { name: string; quantity: number; revenue: number } | null;
}

/** Average per Shift of one Shift Template over the period. */
export interface InsightsShiftTemplate {
  /** Null for a Shift that was opened without a template. */
  templateId: string | null;
  name: string;
  shifts: number;
  /** Fuel sales value from the Shift Summary (product sales are not Shift-summarised). */
  avgSales: number;
  avgVolume: number;
  /** Signed office count variance: negative = short. */
  avgCashVariance: number;
}

export interface InsightsSales {
  /** Null when the Station has no closed Business Day yet. */
  range: InsightsDateRange | null;
  previousRange: InsightsDateRange | null;
  /** Closed Business Days found in the range / in the previous range. */
  closedDays: number;
  previousClosedDays: number;
  /** Open/draft Business Days included when `includeDrafts=true`; 0 when closed-only. */
  draftDays: number;
  total: number;
  previousTotal: number;
  /** Total net fuel volume over the current / previous period. */
  totalVolume: number;
  previousTotalVolume: number;
  /** Per-day average volume % change vs previous period (same comparable-days rule as `changePct`). */
  volumeChangePct: number | null;
  /**
   * Percent change of the AVERAGE PER CLOSED DAY vs the previous period, so a
   * period with fewer closed days is not compared on raw totals. Null (no
   * badge) unless BOTH periods have at least `INSIGHTS_MIN_COMPARABLE_DAYS`
   * closed days: a 2-day sample against a 7-day one says nothing.
   */
  changePct: number | null;
  /** Average per CLOSED day (days the station did not trade do not dilute it). */
  average: number;
  /** The previous period's average per closed day: the basis of `changePct`. */
  previousAverage: number;
  best: { date: string; sales: number } | null;
  trend: InsightsTrendDay[];
  /** The previous equal period's per-day series, same shape as `trend` (one entry per calendar date). */
  previousTrend: InsightsTrendDay[];
  productMix: InsightsProductMixLine[];
  /** Fuel metered in other units than litres: noted beside the mix. */
  otherUnitFuels: InsightsOtherUnitFuel[];
  otherProducts: InsightsOtherProducts;
  shiftTemplates: InsightsShiftTemplate[];
  /** Per-product sales & quantity breakdown (fuel + merchandise), largest revenue first. */
  productBreakdown: InsightsProductBreakdownLine[];
  /** Sales & quantity grouped by DSSR `productType` category, largest revenue first. */
  categoryBreakdown: InsightsCategoryBreakdownLine[];
  /** Average sales & volume by day of week (7 entries, ordered Mon..Sun). */
  dayOfWeek: InsightsDayOfWeekLine[];
}

/**
 * Insights part 2 (#402): cash variance by attendant, stock loss, credit health.
 * Same `days` range and the same range end as the sales block
 * (`GET /api/reports/insights/{attendant-variance,stock-loss,credit-health}`).
 */

/**
 * One Attendant's cash variance over the range: the ATTENDANT level of the
 * two-level drawer variance (ADR 0005), from the Drawers in closed Shift
 * Summaries. Never summed with the office count variance.
 */
export interface InsightsAttendantVariance {
  attendantId: string;
  name: string;
  /** Closed Shifts in which the Attendant handed over at least one Drawer. */
  shifts: number;
  /** Shifts whose summed Drawer variance was short (negative, not balanced). */
  shortShifts: number;
  /** Shifts whose summed Drawer variance was over (positive, not balanced). */
  overShifts: number;
  /** Signed net over the range: negative = short. */
  netVariance: number;
}

/**
 * One tank's Tank Dip variance over the range, as the DSSRs of the range's
 * closed days state it (every dip, including one taken while a Shift was open),
 * so it equals the DSSR / Inventory variances figures. Every active tank is listed.
 */
export interface InsightsStockLoss {
  tankId: string;
  tankName: string;
  productCode: string;
  /** Σ (actual dip − book) litres. Negative = loss, positive = gain. */
  varianceLitres: number;
  /** Net litres the tank dispensed over the range (Nozzle readings of closed days). */
  soldLitres: number;
  /** `varianceLitres` as a percent of `soldLitres` (signed, two decimals); null when nothing was sold. */
  pctOfSold: number | null;
  /** Tank Dips recorded in the range; 0 means nothing was measured (the variance is then 0 by absence). */
  dips: number;
  /**
   * Σ variance × the product's cost basis AS FROZEN in each day's DSSR snapshot
   * (signed: negative = money lost), so it never changes after the day closes.
   * Null when a day's snapshot carries no cost (frozen before cost was stored).
   */
  valueAtCost: number | null;
  /** The Station's tank variance limit, as a percentage of litres sold. */
  tolerancePct: number;
  /** |variance| is at most the Station's tolerance of the litres sold. */
  withinTolerance: boolean;
}

/**
 * One calendar day of credit given vs collected. Credit Sales sit on Business
 * Date (closed days, or draft days when `includeDrafts=true`); Collections sit
 * on Entry Date.
 */
export interface InsightsCreditTrendPoint {
  date: string;
  creditGiven: number;
  collected: number;
}

/**
 * Receivable aging checkpoint as of a calendar date (FIFO settlement of open
 * debits aged from their Business Date to `asOf`).
 */
export interface InsightsAgingPoint {
  asOf: string;
  total: number;
  bucket0To30: number;
  bucket31To60: number;
  bucket61To90: number;
  bucket90Plus: number;
}

/**
 * Credit health over the range. Credit Sales are placed by Business Date
 * (closed days of the range) and Collections by Entry Date, so the two share a
 * calendar window but not an anchor.
 */
export interface InsightsCreditHealth {
  range: InsightsDateRange | null;
  previousRange: InsightsDateRange | null;
  /** Credit Sales (receivables created) on closed Business Days of the range. */
  creditGiven: number;
  /** Collections whose Entry Date falls in the range. */
  collected: number;
  /** Collections whose Entry Date falls in the comparison range. */
  previousCollected: number;
  /** Percent change in total collections vs the comparison range; null when base is 0. */
  collectedChangePct: number | null;
  /**
   * `creditGiven − collected`. Customer balance adjustments are not in it, so
   * this is not the movement of the receivables book; label it as the difference.
   */
  receivablesChange: number;
  /** Credit Sales as a percent of fuel + product sales (one decimal); null with no sales. */
  creditShareOfSales: number | null;
  closedDays: number;
  /** Open/draft Business Days included when `includeDrafts=true`; 0 when closed-only. */
  draftDays: number;
  previousCreditGiven: number;
  /**
   * Per-closed-day average of `creditGiven` vs the previous period; null unless
   * BOTH periods have at least `INSIGHTS_MIN_COMPARABLE_DAYS` closed days.
   */
  creditGivenChangePct: number | null;
  /** Daily credit given (Business Date) vs collected (Entry Date) over `range`. */
  trend: InsightsCreditTrendPoint[];
  /** Periodic receivable aging checkpoints across `range` (up to 12 points ending at `range.to`). */
  agingOverTime: InsightsAgingPoint[];
}

// ---------------------------------------------------------------------------
// Insights part 3 (#831): Margin (Owner-only) & Expenses by category / ratio.
// ---------------------------------------------------------------------------

/** One calendar day of gross margin from sealed DSSR P&L snapshots. */
export interface InsightsMarginTrendDay {
  date: string;
  revenue: number;
  cogs: number;
  grossMargin: number;
  /** `grossMargin / revenue * 100` (one decimal); null when revenue is 0. */
  marginPct: number | null;
  /** False when there is no closed Business Day on this date. */
  closed: boolean;
  /** True when this date is an open/draft Business Day included via `includeDrafts=true`. */
  draft?: boolean;
}

/** One product's gross margin across current and comparison periods. */
export interface InsightsMarginProductLine {
  productId: string | null;
  productCode: string;
  name: string;
  category: ProductType;
  revenue: number;
  cogs: number;
  grossMargin: number;
  /** `grossMargin / revenue * 100` (one decimal); null when revenue is 0. */
  marginPct: number | null;
  previousGrossMargin: number;
  changePct: number | null;
  /** Share of total positive gross margin (0-100, one decimal). */
  share: number;
}

/** Owner-only gross margin Insights block (`GET /api/reports/insights/margin`). */
export interface InsightsMargin {
  range: InsightsDateRange | null;
  previousRange: InsightsDateRange | null;
  closedDays: number;
  previousClosedDays: number;
  draftDays: number;
  totalRevenue: number;
  totalCogs: number;
  grossMargin: number;
  /** `grossMargin / totalRevenue * 100` (one decimal); null when revenue is 0. */
  marginPct: number | null;
  previousGrossMargin: number;
  /** Previous period margin percent (one decimal); null when previous revenue is 0. */
  previousMarginPct: number | null;
  /** Signed percentage-point change: `marginPct − previousMarginPct`. */
  marginPctDelta: number | null;
  /**
   * Per-closed-day average gross margin % change vs comparison period; null
   * unless BOTH periods have at least `INSIGHTS_MIN_COMPARABLE_DAYS` closed days.
   */
  marginChangePct: number | null;
  trend: InsightsMarginTrendDay[];
  previousTrend: InsightsMarginTrendDay[];
  byProduct: InsightsMarginProductLine[];
}

/** One calendar day of non-voided expenses (by Entry Date), split by category id. */
export interface InsightsExpenseTrendPoint {
  date: string;
  total: number;
  byCategory: Record<string, number>;
}

/** One calendar day of comparison-period expenses (by Entry Date). */
export interface InsightsExpensePreviousTrendPoint {
  date: string;
  total: number;
}

/** One expense category across current and comparison periods. */
export interface InsightsExpenseCategoryLine {
  categoryId: string | null;
  categoryName: string;
  kind: CategoryKind;
  total: number;
  previousTotal: number;
  /** Share of current period total expenses (0-100, one decimal). */
  share: number;
  changePct: number | null;
}

/**
 * Expenses Insights block (`GET /api/reports/insights/expenses`).
 * Expenses are Office Records placed by Entry Date; sales for the expense
 * ratio come from closed Business Days (or draft days when `includeDrafts=true`).
 */
export interface InsightsExpenses {
  range: InsightsDateRange | null;
  previousRange: InsightsDateRange | null;
  closedDays: number;
  previousClosedDays: number;
  /** Open/draft Business Days included in the sales basis when `includeDrafts=true`; 0 when closed-only. */
  draftDays: number;
  totalExpenses: number;
  previousTotalExpenses: number;
  changePct: number | null;
  totalSales: number;
  previousTotalSales: number;
  /** `totalExpenses / totalSales * 100` (one decimal); null when totalSales is 0. */
  expenseRatio: number | null;
  previousExpenseRatio: number | null;
  /** Signed percentage-point change: `expenseRatio − previousExpenseRatio`. */
  expenseRatioDelta: number | null;
  trend: InsightsExpenseTrendPoint[];
  previousTrend: InsightsExpensePreviousTrendPoint[];
  byCategory: InsightsExpenseCategoryLine[];
}
