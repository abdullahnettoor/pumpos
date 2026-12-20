import {
  PRODUCT_CATEGORY_LABEL,
  businessDateSettings,
  resolveBusinessDate,
  resolveInsightsComparisonRange,
  resolveInsightsPresetRange,
  type InsightsComparisonMode,
  type InsightsDateRange,
  type InsightsDayOfWeekLine,
  type InsightsRangePreset,
  type InsightsSales,
  type ProductType,
  type Station,
} from '@pump/shared';
import type { DeltaDirection } from '../../pump-ds/delta/Delta.js';
import type { TrendSeries } from '../../pump-ds/chart/index.js';
import { formatDayMonth, formatNumber, formatPercent } from '../../utils/format.js';

export type InsightsMetric = 'sales' | 'volume';

export interface InsightsFilterSelection {
  productId?: string;
  category?: ProductType;
  label?: string;
}

export const INSIGHTS_PRESET_OPTIONS: readonly { value: InsightsRangePreset; label: string }[] = [
  { value: 'this_week', label: 'This week' },
  { value: 'this_month', label: 'This month' },
  { value: 'last_30_days', label: 'Last 30 days' },
  { value: 'this_quarter', label: 'This quarter' },
  { value: 'custom', label: 'Custom' },
];

export const INSIGHTS_COMPARISON_OPTIONS: readonly {
  value: InsightsComparisonMode;
  label: string;
}[] = [
  { value: 'previous_period', label: 'Previous period' },
  { value: 'same_period_last_year', label: 'Last year' },
  { value: 'custom', label: 'Custom' },
];

export const INSIGHTS_CATEGORY_OPTIONS: readonly { value: ProductType; label: string }[] = (
  Object.entries(PRODUCT_CATEGORY_LABEL) as [ProductType, string][]
).map(([value, label]) => ({ value, label }));

/** Resolve today's station Business Date using the station clock (never UTC slicing). */
export function resolveInsightsReferenceDate(
  station: Station | null | undefined,
  now?: Date,
): string {
  const { timeZone, dayStartsAt } = businessDateSettings(station?.settings);
  return resolveBusinessDate({ now, timeZone, dayStartsAt });
}

/** Resolve the active primary range safely, clamping inverted custom ranges. */
export function resolveActiveInsightsRange(
  preset: InsightsRangePreset,
  referenceDate: string,
  customRange: InsightsDateRange,
): InsightsDateRange {
  if (preset !== 'custom') return resolveInsightsPresetRange(preset, referenceDate);
  const from = customRange.from <= customRange.to ? customRange.from : customRange.to;
  const to = customRange.from <= customRange.to ? customRange.to : customRange.from;
  return resolveInsightsPresetRange('custom', referenceDate, { from, to });
}

/** Resolve the comparison range safely, clamping inverted custom comparison ranges. */
export function resolveActiveCompareRange(
  range: InsightsDateRange,
  mode: InsightsComparisonMode,
  customCompareRange: InsightsDateRange,
): InsightsDateRange {
  if (mode !== 'custom') return resolveInsightsComparisonRange(range, mode);
  const from =
    customCompareRange.from <= customCompareRange.to
      ? customCompareRange.from
      : customCompareRange.to;
  const to =
    customCompareRange.from <= customCompareRange.to
      ? customCompareRange.to
      : customCompareRange.from;
  return resolveInsightsComparisonRange(range, 'custom', { from, to });
}

/** Build `KpiTile` / `Delta` props from a nullable percent change. */
export function deltaFromPct(
  pct: number | null | undefined,
): { value: string; direction: DeltaDirection } | undefined {
  if (pct == null || !Number.isFinite(pct)) return undefined;
  const direction: DeltaDirection = Math.abs(pct) < 0.05 ? 'flat' : pct > 0 ? 'up' : 'down';
  return {
    value: formatPercent(pct, { decimals: 1, plus: direction === 'up' }),
    direction,
  };
}

/** Build `KpiTile` / `Delta` props from a nullable percentage-point change. */
export function deltaFromPp(
  pp: number | null | undefined,
): { value: string; direction: DeltaDirection } | undefined {
  if (pp == null || !Number.isFinite(pp)) return undefined;
  const direction: DeltaDirection = Math.abs(pp) < 0.05 ? 'flat' : pp > 0 ? 'up' : 'down';
  return {
    value: `${formatNumber(pp, { decimals: 1, plus: direction === 'up' })} pp`,
    direction,
  };
}

export interface AlignedTrendPoint {
  date: string;
  draft?: boolean;
}

/** Build day-by-day aligned current vs comparison series for a `TrendChart`. */
export function buildAlignedTrendChart<
  TCur extends AlignedTrendPoint,
  TPrev extends { date: string },
>(
  currentRows: readonly TCur[],
  previousRows: readonly TPrev[],
  getCurrentValue: (row: TCur) => number,
  getPreviousValue: (row: TPrev) => number,
): { labels: string[]; series: TrendSeries[] } {
  const len = Math.max(currentRows.length, previousRows.length);
  const labels: string[] = [];
  const current: number[] = [];
  const previous: number[] = [];

  for (let i = 0; i < len; i++) {
    const cur = currentRows[i];
    const prev = previousRows[i];
    const baseLabel = cur ? formatDayMonth(cur.date) : `Day ${i + 1}`;
    labels.push(cur?.draft ? `${baseLabel} *` : baseLabel);
    current.push(cur ? getCurrentValue(cur) : 0);
    previous.push(prev ? getPreviousValue(prev) : 0);
  }

  return {
    labels,
    series: [
      { name: 'Current period', values: current, tone: 'brand' },
      { name: 'Comparison period', values: previous, tone: 'muted', dashed: true },
    ],
  };
}

/** Build day-by-day aligned series for the daily sales/volume trend chart. */
export function buildDailyTrendChart(
  data: InsightsSales,
  metric: InsightsMetric,
): { labels: string[]; series: TrendSeries[] } {
  return buildAlignedTrendChart(
    data.trend,
    data.previousTrend,
    (cur) => (metric === 'sales' ? cur.sales : cur.volume),
    (prev) => (metric === 'sales' ? prev.sales : prev.volume),
  );
}

/** Build grouped bar chart data for Mon–Sun day-of-week averages. */
export function buildDayOfWeekChart(
  rows: readonly InsightsDayOfWeekLine[],
  metric: InsightsMetric,
): { labels: string[]; series: TrendSeries[] } {
  return {
    labels: rows.map((r) => r.label),
    series: [
      {
        name: 'Current period',
        values: rows.map((r) => (metric === 'sales' ? r.avgSales : r.avgVolume)),
        tone: 'brand',
      },
      {
        name: 'Comparison period',
        values: rows.map((r) => (metric === 'sales' ? r.previousAvgSales : r.previousAvgVolume)),
        tone: 'muted',
        dashed: true,
      },
    ],
  };
}

export function categoryLabel(category: ProductType): string {
  return PRODUCT_CATEGORY_LABEL[category] ?? category;
}
