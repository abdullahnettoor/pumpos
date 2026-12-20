import React from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from 'recharts';
import { ChartContainer } from './ChartContainer.js';
import { ChartTooltip, ChartTooltipContent } from './ChartTooltip.js';
import { ChartTypeSwitch } from './ChartTypeSwitch.js';
import { estimateYAxisWidth, useChartType, type ChartTypeControlProps } from './useChartType.js';

export type TrendTone = 'brand' | 'warning' | 'danger' | 'info' | 'success' | 'muted';

export interface TrendSeries {
  name: string;
  values: number[];
  tone: TrendTone;
  /** Render the line series dashed (for comparison periods). */
  dashed?: boolean;
}

export interface TrendChartProps extends ChartTypeControlProps {
  labels: string[];
  series: TrendSeries[];
  format?: (n: number) => string;
  height?: number;
  className?: string;
  'aria-label'?: string;
}

const STROKE: Record<TrendTone, string> = {
  brand: 'var(--color-brand)',
  warning: 'var(--color-warning-fg)',
  danger: 'var(--color-danger-fg)',
  info: 'var(--color-info-fg)',
  success: 'var(--color-success-fg)',
  muted: 'var(--color-ink-faint)',
};

export const TrendChart: React.FC<TrendChartProps> = ({
  labels,
  series,
  format = String,
  height = 200,
  className,
  'aria-label': ariaLabel = 'Trend',
  defaultChartType = 'line',
  chartType,
  onChartTypeChange,
  showTypeSwitch = true,
}) => {
  const [activeType, handleTypeChange] = useChartType({
    defaultChartType,
    chartType,
    onChartTypeChange,
  });
  if (labels.length === 0 || series.length === 0) return null;

  const data = labels.map((label, index) => ({
    label,
    ...Object.fromEntries(series.map((item) => [item.name, item.values[index] ?? 0])),
  }));
  const yAxisWidth = estimateYAxisWidth(
    series.flatMap((item) => item.values),
    format,
    64,
  );

  return (
    <div className={className ? `w-full ${className}` : 'w-full'}>
      {showTypeSwitch && (
        <ChartTypeSwitch
          value={activeType}
          onChange={handleTypeChange}
          aria-label={`${ariaLabel} chart type`}
        />
      )}
      <ChartContainer aria-label={ariaLabel} height={height}>
        <ResponsiveContainer width="100%" height={height} initialDimension={{ width: 800, height }}>
          <ComposedChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
            <CartesianGrid stroke="var(--color-border-soft)" vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fill: 'var(--color-ink-faint)', fontSize: 12 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tickFormatter={format}
              tick={{
                fill: 'var(--color-ink-faint)',
                fontSize: 12,
                fontFamily: 'var(--font-mono)',
              }}
              axisLine={false}
              tickLine={false}
              width={yAxisWidth}
            />
            <ChartTooltip
              cursor={
                activeType === 'bar'
                  ? { fill: 'var(--color-surface-alt)' }
                  : { stroke: 'var(--color-border-strong)', strokeDasharray: '3 3' }
              }
              content={<ChartTooltipContent format={format} />}
            />
            <Legend />
            {series.map((item) =>
              activeType === 'bar' ? (
                <Bar
                  key={item.name}
                  dataKey={item.name}
                  name={item.name}
                  fill={STROKE[item.tone]}
                  fillOpacity={item.tone === 'muted' ? 0.55 : 1}
                  isAnimationActive={false}
                  radius={[2, 2, 0, 0]}
                />
              ) : (
                <Line
                  key={item.name}
                  type="monotone"
                  dataKey={item.name}
                  name={item.name}
                  stroke={STROKE[item.tone]}
                  strokeWidth={item.dashed ? 1.5 : 2}
                  strokeDasharray={item.dashed ? '4 4' : undefined}
                  isAnimationActive={false}
                  dot={false}
                  activeDot={{ r: 4 }}
                />
              ),
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </ChartContainer>
    </div>
  );
};
