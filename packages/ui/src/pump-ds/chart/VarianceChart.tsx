import React from 'react';
import { round2 } from '@pump/shared';

/**
 * VarianceChart (#726) — daily variance bars with a cumulative line, for the
 * stock statement and tank variation reports. Red bars are loss, green bars
 * excess; days flagged abnormal (over tolerance) get a shaded band so a
 * leaking tank shows up as a run of bands and a falling line.
 *
 * Dependency-free inline SVG like `Sparkline`; scales with its container.
 */

export interface VariancePoint {
  /** Axis label, e.g. "07 Oct". */
  label: string;
  /** Variance for the day; negative = loss. */
  value: number;
  abnormal?: boolean;
}

export interface VarianceChartProps {
  points: VariancePoint[];
  /** Unit after the numbers, e.g. "L". */
  unit?: string;
  height?: number;
  className?: string;
  'aria-label'?: string;
}

const W = 720;
const PAD = { l: 44, r: 56, t: 10, b: 22 };

/** Round up to a tidy axis step (1, 2, 5 × 10ⁿ). */
export function niceCeil(n: number): number {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  const m = n / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

/** Running total of the values, to two decimals. */
export function cumulative(values: number[]): number[] {
  const out: number[] = [];
  for (const v of values) out.push(round2((out.at(-1) ?? 0) + v));
  return out;
}

const fmt = (n: number) => (n > 0 ? `+${n}` : String(n));

export const VarianceChart: React.FC<VarianceChartProps> = ({
  points,
  unit = '',
  height = 200,
  className,
  'aria-label': ariaLabel = 'Daily variance with cumulative trend',
}) => {
  const H = height;
  const plotW = W - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;
  const n = points.length;
  if (n === 0) return null;

  const daily = niceCeil(Math.max(...points.map((p) => Math.abs(p.value))));
  const cum = cumulative(points.map((p) => p.value));
  const cMin = Math.min(0, ...cum);
  const cMax = Math.max(0, ...cum);
  const cSpan = cMax - cMin || 1;

  const slot = plotW / n;
  const barW = Math.max(2, slot * 0.6);
  const x = (i: number) => PAD.l + slot * i + slot / 2;
  const yBar = (v: number) => PAD.t + plotH / 2 - (v / daily) * (plotH / 2);
  const yCum = (v: number) => PAD.t + plotH - ((v - cMin) / cSpan) * plotH;
  const labelEvery = Math.max(1, Math.ceil(n / 8));
  const line = cum.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${yCum(v)}`).join(' ');
  const text = { fontSize: 12, fill: 'var(--color-ink-faint)' } as const;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      className={className}
      role="img"
      aria-label={ariaLabel}
    >
      {points.map((p, i) =>
        p.abnormal ? (
          <rect
            key={`band-${i}`}
            x={x(i) - slot / 2}
            y={PAD.t}
            width={slot}
            height={plotH}
            fill="var(--color-danger-bg)"
          />
        ) : null,
      )}
      {[-daily, -daily / 2, 0, daily / 2, daily].map((t) => (
        <g key={t}>
          <line
            x1={PAD.l}
            x2={W - PAD.r}
            y1={yBar(t)}
            y2={yBar(t)}
            stroke={t === 0 ? 'var(--color-border-strong)' : 'var(--color-border-soft)'}
          />
          <text
            x={PAD.l - 6}
            y={yBar(t) + 3}
            textAnchor="end"
            className="font-mono tabular-nums"
            {...text}
          >
            {fmt(t)}
          </text>
        </g>
      ))}
      {points.map((p, i) => {
        const y0 = yBar(0);
        const y1 = yBar(p.value);
        return (
          <rect
            key={`bar-${i}`}
            x={x(i) - barW / 2}
            y={Math.min(y0, y1)}
            width={barW}
            height={Math.max(0.5, Math.abs(y1 - y0))}
            fill={p.value < 0 ? 'var(--color-danger-fg)' : 'var(--color-success-fg)'}
          >
            <title>{`${p.label}: ${fmt(p.value)} ${unit} · cumulative ${fmt(cum[i])} ${unit}`}</title>
          </rect>
        );
      })}
      <path d={line} fill="none" stroke="var(--color-ink-strong)" strokeWidth={1.5} />
      {(cMax === cMin ? [cMax] : [cMax, cMin]).map((t) => (
        <text
          key={`c-${t}`}
          x={W - PAD.r + 6}
          y={yCum(t) + 3}
          className="font-mono tabular-nums"
          {...text}
        >
          {`${fmt(t)} ${unit}`.trim()}
        </text>
      ))}
      {points.map((p, i) =>
        i % labelEvery === 0 || i === n - 1 ? (
          <text key={`x-${i}`} x={x(i)} y={H - 6} textAnchor="middle" {...text}>
            {p.label}
          </text>
        ) : null,
      )}
    </svg>
  );
};
