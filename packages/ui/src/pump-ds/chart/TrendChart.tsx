import React from 'react';
import { niceCeil } from './VarianceChart.js';

/**
 * TrendChart (#726) — a few series as lines over the same days, e.g. daily
 * debtors vs payables. Last point of each series is marked; the legend sits
 * above the plot. Dependency-free inline SVG; scales with its container.
 */

export type TrendTone = 'brand' | 'warning' | 'danger' | 'info' | 'success';

export interface TrendSeries {
  name: string;
  values: number[];
  tone: TrendTone;
}

export interface TrendChartProps {
  labels: string[];
  series: TrendSeries[];
  /** Formats axis ticks, e.g. rupees. */
  format?: (n: number) => string;
  height?: number;
  className?: string;
  'aria-label'?: string;
}

const W = 720;
const PAD = { l: 72, r: 12, t: 10, b: 22 };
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
}) => {
  const n = labels.length;
  if (n === 0 || series.length === 0) return null;
  const H = height;
  const plotW = W - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;
  const top = niceCeil(Math.max(0, ...series.flatMap((s) => s.values)));
  const x = (i: number) => PAD.l + (n === 1 ? plotW / 2 : (plotW * i) / (n - 1));
  const y = (v: number) => PAD.t + plotH - (Math.max(0, v) / top) * plotH;
  const labelEvery = Math.max(1, Math.ceil(n / 8));
  const text = { fontSize: 12, fill: 'var(--color-ink-faint)' } as const;

  return (
    <div className={className}>
      <ul className="mb-1 flex flex-wrap justify-end gap-3 text-xs text-ink-muted">
        {series.map((s) => (
          <li key={s.name} className="flex items-center gap-1.5">
            <svg aria-hidden="true" width="12" height="2">
              <line x1="0" x2="12" y1="1" y2="1" stroke={STROKE[s.tone]} strokeWidth={2} />
            </svg>
            {s.name}
          </li>
        ))}
      </ul>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={ariaLabel}>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line
              x1={PAD.l}
              x2={W - PAD.r}
              y1={y(top * f)}
              y2={y(top * f)}
              stroke={f === 0 ? 'var(--color-border-strong)' : 'var(--color-border-soft)'}
            />
            <text
              x={PAD.l - 6}
              y={y(top * f) + 3}
              textAnchor="end"
              className="font-mono tabular-nums"
              {...text}
            >
              {format(top * f)}
            </text>
          </g>
        ))}
        {series.map((s) => {
          const d = s.values.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join(' ');
          const last = s.values.length - 1;
          return (
            <g key={s.name}>
              <path d={d} fill="none" stroke={STROKE[s.tone]} strokeWidth={1.75} />
              {last >= 0 && (
                <circle cx={x(last)} cy={y(s.values[last])} r={3} fill={STROKE[s.tone]} />
              )}
            </g>
          );
        })}
        {labels.map((l, i) =>
          i % labelEvery === 0 || i === n - 1 ? (
            <text key={`x-${i}`} x={x(i)} y={H - 6} textAnchor="middle" {...text}>
              {l}
            </text>
          ) : null,
        )}
      </svg>
    </div>
  );
};
