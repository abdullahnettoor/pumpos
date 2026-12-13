import React, { useState } from 'react';
import { round2 } from '@pump/shared';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from 'recharts';
import { ChartContainer } from './ChartContainer.js';
import { ChartTooltip, ChartTooltipContent } from './ChartTooltip.js';
import { ChartTypeSwitch, type ChartType } from './ChartTypeSwitch.js';

export interface VariancePoint {
  label: string;
  value: number;
  abnormal?: boolean;
}

export interface VarianceChartProps {
  points: VariancePoint[];
  unit?: string;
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

export function niceCeil(n: number): number {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  const m = n / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

export function abnormalBandLabels(points: VariancePoint[]): string[] {
  return points.filter((point) => point.abnormal).map((point) => point.label);
}

export function cumulative(values: number[]): number[] {
  const out: number[] = [];
  for (const v of values) out.push(round2((out.at(-1) ?? 0) + v));
  return out;
}

export const VarianceChart: React.FC<VarianceChartProps> = ({
  points,
  unit = '',
  height = 200,
  className,
  'aria-label': ariaLabel = 'Daily variance with cumulative trend',
  defaultChartType = 'line',
  chartType,
  onChartTypeChange,
  showTypeSwitch = true,
}) => {
  const [uncontrolledType, setUncontrolledType] = useState<ChartType>(defaultChartType);
  if (points.length === 0) return null;

  const activeType = chartType ?? uncontrolledType;
  const handleTypeChange = (next: ChartType) => {
    if (chartType === undefined) setUncontrolledType(next);
    onChartTypeChange?.(next);
  };

  const cum = cumulative(points.map((point) => point.value));
  const data = points.map((point, index) => ({
    label: point.label,
    value: point.value,
    cumulative: cum[index],
    abnormal: point.abnormal,
  }));
  const fmt = (n: number) => `${n > 0 ? '+' : ''}${n}${unit ? ` ${unit}` : ''}`;
  const bandLabels = new Set(abnormalBandLabels(points));
  const dailyMax = niceCeil(Math.max(...points.map((point) => Math.abs(point.value))));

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
            {data.map((item, index) =>
              bandLabels.has(item.label) ? (
                <ReferenceArea
                  key={`band-${index}`}
                  x1={item.label}
                  x2={item.label}
                  yAxisId="daily"
                  y1={-dailyMax}
                  y2={dailyMax}
                  fill="var(--color-danger-bg)"
                  fillOpacity={0.45}
                />
              ) : null,
            )}
            <CartesianGrid stroke="var(--color-border-soft)" vertical={false} />
            <ReferenceLine
              yAxisId="daily"
              y={0}
              stroke="var(--color-border-strong)"
              strokeDasharray="3 3"
            />
            <XAxis
              dataKey="label"
              tick={{ fill: 'var(--color-ink-faint)', fontSize: 12 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              yAxisId="daily"
              tickFormatter={fmt}
              tick={{
                fill: 'var(--color-ink-faint)',
                fontSize: 12,
                fontFamily: 'var(--font-mono)',
              }}
              axisLine={false}
              tickLine={false}
              width={72}
              domain={[-dailyMax, dailyMax]}
            />
            <YAxis yAxisId="cumulative" orientation="right" hide domain={['auto', 'auto']} />
            <ChartTooltip
              cursor={
                activeType === 'bar'
                  ? { fill: 'var(--color-surface-alt)' }
                  : { stroke: 'var(--color-border-strong)', strokeDasharray: '3 3' }
              }
              content={({ active, payload, label }) => (
                <ChartTooltipContent
                  active={active}
                  label={label == null ? undefined : String(label)}
                  payload={payload?.map((item) => ({
                    name: typeof item.name === 'string' ? item.name : String(item.name ?? ''),
                    value: fmt(Number(item.value)),
                    color: item.color,
                  }))}
                />
              )}
            />
            {activeType === 'bar' ? (
              <Bar
                yAxisId="daily"
                dataKey="value"
                name="Variance"
                fill="var(--color-success-fg)"
                radius={[2, 2, 0, 0]}
                shape={(props: unknown) => {
                  const bar = props as {
                    x?: number;
                    y?: number;
                    width?: number;
                    height?: number;
                    payload?: { value: number };
                  };
                  return (
                    <rect
                      x={bar.x}
                      y={bar.y}
                      width={bar.width}
                      height={bar.height}
                      fill={
                        (bar.payload?.value ?? 0) < 0
                          ? 'var(--color-danger-fg)'
                          : 'var(--color-success-fg)'
                      }
                    />
                  );
                }}
              />
            ) : (
              <Line
                yAxisId="daily"
                type="monotone"
                dataKey="value"
                name="Variance"
                stroke="var(--color-brand)"
                strokeWidth={2}
                dot={(props: unknown) => {
                  const dot = props as {
                    cx?: number;
                    cy?: number;
                    index?: number;
                    payload?: { value: number };
                  };
                  if (dot.cx == null || dot.cy == null) return <g key={dot.index} />;
                  return (
                    <circle
                      key={dot.index}
                      cx={dot.cx}
                      cy={dot.cy}
                      r={3}
                      fill={
                        (dot.payload?.value ?? 0) < 0
                          ? 'var(--color-danger-fg)'
                          : 'var(--color-success-fg)'
                      }
                    />
                  );
                }}
                activeDot={{ r: 4 }}
              />
            )}
            <Line
              yAxisId="cumulative"
              type="monotone"
              dataKey="cumulative"
              name="Cumulative"
              stroke="var(--color-ink-strong)"
              strokeWidth={1.5}
              strokeDasharray={activeType === 'line' ? '4 3' : undefined}
              dot={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartContainer>
    </div>
  );
};
