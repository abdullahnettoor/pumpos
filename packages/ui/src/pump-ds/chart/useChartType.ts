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
