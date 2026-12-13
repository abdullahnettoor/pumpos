import { useState } from 'react';

export type ChartType = 'line' | 'bar';

export interface ChartTypeControlProps {
  /** Initial chart type when uncontrolled. Defaults to `'line'`. */
  defaultChartType?: ChartType;
  /** Controlled chart type (`'line'` | `'bar'`). */
  chartType?: ChartType;
  onChartTypeChange?: (type: ChartType) => void;
  /** Show the compact Line / Bar switcher above the chart. Defaults to `true`. */
  showTypeSwitch?: boolean;
}

export function useChartType({
  defaultChartType = 'line',
  chartType,
  onChartTypeChange,
}: Pick<ChartTypeControlProps, 'defaultChartType' | 'chartType' | 'onChartTypeChange'>): [
  ChartType,
  (next: ChartType) => void,
] {
  const [uncontrolledType, setUncontrolledType] = useState<ChartType>(defaultChartType);
  const activeType = chartType ?? uncontrolledType;
  const setType = (next: ChartType) => {
    if (chartType === undefined) setUncontrolledType(next);
    onChartTypeChange?.(next);
  };
  return [activeType, setType];
}

function niceAxisTop(n: number): number {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  const m = n / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

/**
 * Estimate a safe Y-axis pixel width from formatted tick candidates so large
 * Indian currency figures (e.g. `₹38,00,000`, `₹1,25,00,000`) never clip on
 * the left edge of a Recharts plot.
 */
export function estimateYAxisWidth(
  values: number[],
  format: (n: number) => string,
  minWidth = 64,
): number {
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) return minWidth;
  const minVal = Math.min(...finite);
  const maxVal = Math.max(...finite);
  const maxAbs = Math.max(Math.abs(minVal), Math.abs(maxVal));
  const top = niceAxisTop(maxAbs);
  const candidates = [0, minVal, maxVal, top, ...(minVal < 0 ? [-top] : [])];
  const maxChars = Math.max(...candidates.map((v) => format(v).length));
  // 12px Geist Mono glyphs are ~7.4–8px wide; add 16px for tick gap & padding.
  return Math.max(minWidth, Math.ceil(maxChars * 8 + 16));
}
