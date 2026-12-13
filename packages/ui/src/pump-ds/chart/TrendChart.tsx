import React, { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from 'recharts';
import { ChartContainer } from './ChartContainer.js';
import { ChartTooltip, ChartTooltipContent } from './ChartTooltip.js';
import { ChartTypeSwitch, type ChartType } from './ChartTypeSwitch.js';

export type TrendTone = 'brand' | 'warning' | 'danger' | 'info' | 'success';

export interface TrendSeries {
  name: string;
  values: number[];
  tone: TrendTone;
}

export interface TrendChartProps {
  labels: string[];
  series: TrendSeries[];
  format?: (n: number) => string;
  height?: number;
  className?: string;
  'aria-label'?: string;
  /** Initial chart type when uncontrolled. Defaults to `'line'`. */
  defaultChartType?: ChartType;
  /** Controlled chart type (`'line'` | `'bar'`). */
  chartType?: ChartType;
  onChartTypeChange?: (type: ChartType) => void;
  /** Show the compact Line / Bar switcher above the chart. Defaults to `true`. */
  showTypeSwitch?: boolean;
}

const STROKE: Record<TrendTone, string> = {
  brand: 'var(--color-brand)',
  warning: 'var(--color-warning-fg)',
  danger: 'var(--color-danger-fg)',
  info: 'var(--color-info-fg)',
  success: 'var(--color-success-fg)',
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
  const [uncontrolledType, setUncontrolledType] = useState<ChartType>(defaultChartType);
  if (labels.length === 0 || series.length === 0) return null;

  const activeType = chartType ?? uncontrolledType;
  const handleTypeChange = (next: ChartType) => {
    if (chartType === undefined) setUncontrolledType(next);
    onChartTypeChange?.(next);
  };

  const data = labels.map((label, index) => ({
    label,
    ...Object.fromEntries(series.map((item) => [item.name, item.values[index] ?? 0])),
  }));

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
          {activeType === 'bar' ? (
            <BarChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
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
                width={64}
              />
              <ChartTooltip
                cursor={{ fill: 'var(--color-surface-alt)' }}
                content={<ChartTooltipContent format={format} />}
              />
              <Legend />
              {series.map((item) => (
                <Bar
                  key={item.name}
                  dataKey={item.name}
                  name={item.name}
                  fill={STROKE[item.tone]}
                  radius={[2, 2, 0, 0]}
                />
              ))}
            </BarChart>
          ) : (
            <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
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
                width={64}
              />
              <ChartTooltip
                cursor={{ stroke: 'var(--color-border-strong)', strokeDasharray: '3 3' }}
                content={<ChartTooltipContent format={format} />}
              />
              <Legend />
              {series.map((item) => (
                <Line
                  key={item.name}
                  type="monotone"
                  dataKey={item.name}
                  name={item.name}
                  stroke={STROKE[item.tone]}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4 }}
                />
              ))}
            </LineChart>
          )}
        </ResponsiveContainer>
      </ChartContainer>
    </div>
  );
};
