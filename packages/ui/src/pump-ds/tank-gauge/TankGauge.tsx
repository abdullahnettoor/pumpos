import React, { type CSSProperties, type ReactNode } from 'react';
import { TANK_TONE_LABEL, type FuelColorKey, type TankLevel, type TankTone } from '@pump/shared';
import { StatusChip } from '../chip/index.js';
import { cn } from '../lib/cn.js';
import { formatQty } from '../../utils/format.js';
import { stockOfCapacity } from './stockOfCapacity.js';

/**
 * TankGauge — one tank's level (#520, #815): fill in its fuel color (when
 * provided) or tone, the stock as the headline ("13,000 L", #603) with
 * "of 20,000 L · 65%" under it, and days of cover. Amber or red only when the
 * tank is low or critical. The tone comes from the shared tank-level model
 * (`deriveTankLevel` + the station's `resolveTankLevelSettings`), so the gauge
 * never decides a threshold itself.
 *
 * - `tube`: compact vertical tube beside the figures (Dashboard fuel rows)
 * - `bar`: horizontal meter under the figures
 * - `liquid`: Variant A card with clean header + hairline divider and a 0–100%
 *   fuel-colored dual-wave liquid chamber directly underneath (Inventory tanks,
 *   Mobile Home & Tank Detail)
 */

export type TankGaugeVariant = 'tube' | 'bar' | 'liquid';
/** `md` is the Dashboard / Mobile card size; `lg` is Inventory → Tanks (#536). */
export type TankGaugeSize = 'md' | 'lg';

export interface TankGaugeProps {
  /** Tank name (or product code). */
  name: ReactNode;
  level: TankLevel;
  variant?: TankGaugeVariant;
  /** Size: `md` (default) for Dashboard & Mobile cards; `lg` for Inventory → Tanks. */
  size?: TankGaugeSize;
  /** Shared fuel color token (`resolveFuelColorKey`); keeps fuel identity even on Low/Critical. */
  fuelColor?: FuelColorKey;
  /** Product unit; litres (the default) or kg for CNG. */
  unit?: string | null;
  /** Optional secondary metadata line inside the liquid chamber (e.g. tank name). */
  subtitle?: ReactNode;
  /** Optional hairline-separated footer strip at the bottom of `variant="liquid"`. */
  footer?: ReactNode;
  /** Shown where days of cover goes when the tank has no sales history. */
  coverFallback?: ReactNode;
  /** Over-capacity and pending-decantation lines; off when the caller shows them. */
  showStatus?: boolean;
  className?: string;
}

/** The headline's colour: a problem only (low / critical); otherwise plain. */
const TONE_TEXT: Record<TankTone, string> = {
  critical: 'text-danger-fg',
  low: 'text-warning-fg',
  ok: 'text-ink-strong',
  unknown: 'text-ink-muted',
};

const TONE_FILL: Record<TankTone, string> = {
  critical: 'bg-danger-fg',
  low: 'bg-warning-fg',
  ok: 'bg-success-fg',
  unknown: 'bg-ink-faint',
};

/** Tailwind background utility per fuel color key (`--fuel-*`, #815). */
export const FUEL_BG_CLASS: Record<FuelColorKey, string> = {
  petrol: 'bg-fuel-petrol',
  diesel: 'bg-fuel-diesel',
  premium: 'bg-fuel-premium',
  cng: 'bg-fuel-cng',
  'other-1': 'bg-fuel-other-1',
  'other-2': 'bg-fuel-other-2',
};

const LIQUID_BORDER: Record<TankTone, string> = {
  critical: 'border-danger-fg/50',
  low: 'border-warning-fg/50',
  ok: 'border-border-soft',
  unknown: 'border-border-soft',
};

/** Days of cover under which the figure turns red. */
const SHORT_COVER_DAYS = 1.5;

const Cover: React.FC<{ days: number | null; fallback?: ReactNode }> = ({ days, fallback }) => {
  if (days == null) return fallback ? <>{fallback}</> : null;
  const shown = formatQty(days, 1);
  return (
    <>
      <b className={days < SHORT_COVER_DAYS ? 'text-danger-fg' : 'text-ink'}>{shown}</b>{' '}
      {shown === '1.0' ? 'day' : 'days'} cover
    </>
  );
};

const Status: React.FC<{ level: TankLevel }> = ({ level }) => (
  <>
    {level.overCapacity && <div className="text-[12px] text-info-fg">Over capacity</div>}
    {level.waitingOnDecantation && (
      <div className="text-[12px] font-semibold text-warning-fg">Waiting on decantation</div>
    )}
  </>
);

/** The tube's per-size classes; `md` is the original Dashboard row, unchanged. */
const TUBE = {
  md: {
    gap: 'gap-3',
    tube: 'h-[30px] w-3 rounded-input',
    name: 'text-[13px]',
    pct: 'text-[13px]',
    stock: 'whitespace-nowrap text-[12px]',
  },
  lg: {
    gap: 'gap-4',
    tube: 'h-[64px] w-5 rounded',
    name: 'text-[14px]',
    pct: 'text-[18px] leading-tight',
    stock: 'whitespace-nowrap text-[13px]',
  },
} as const satisfies Record<TankGaugeSize, Record<string, string>>;

export const TankGauge: React.FC<TankGaugeProps> = ({
  name,
  level,
  variant = 'tube',
  size = 'md',
  fuelColor,
  unit,
  subtitle,
  footer,
  coverFallback,
  showStatus = true,
  className,
}) => {
  const t = TUBE[variant === 'tube' ? size : 'md'];
  const figures = stockOfCapacity(level.stock, level.capacity, unit, level.pct);
  const fillClass =
    fuelColor && level.tone !== 'unknown' ? FUEL_BG_CLASS[fuelColor] : TONE_FILL[level.tone];
  const fillWidthStyle: CSSProperties = { width: `${level.fill}%` };
  const fillHeightStyle: CSSProperties = { height: `${level.fill}%` };

  // Headline: the stock, in tone only when the tank is low or critical.
  const pct = (
    <span
      className={cn(
        'whitespace-nowrap font-mono font-medium tabular-nums',
        t.pct,
        TONE_TEXT[level.tone],
      )}
    >
      {level.capacity ? figures.stock : '—'}
    </span>
  );
  const word = TANK_TONE_LABEL[level.tone];
  const stock = (
    <span className={cn('font-mono tabular-nums text-ink-muted', t.stock)}>{figures.detail}</span>
  );
  const meter = {
    role: 'meter',
    'aria-valuenow': level.pct ?? undefined,
    'aria-valuemin': 0,
    'aria-valuemax': 100,
    'aria-label': typeof name === 'string' ? `${name} level` : 'Tank level',
  } as const;

  if (variant === 'liquid') {
    const isLg = size === 'lg';
    return (
      <div
        className={cn(
          'pump-tank-liquid flex min-w-0 flex-col overflow-hidden rounded-card border bg-surface',
          LIQUID_BORDER[level.tone],
          className,
        )}
        data-tone={level.tone}
        data-size={size}
        data-fuel={fuelColor}
      >
        <div
          className={cn(
            'flex items-center justify-between gap-2 border-b border-border-soft bg-surface',
            isLg ? 'px-4 py-2.5' : 'px-3 py-2',
          )}
        >
          <span
            className={cn(
              'min-w-0 truncate font-semibold text-ink-strong',
              isLg ? 'text-[14px]' : 'text-[13px]',
            )}
          >
            {name}
          </span>
          <span className="shrink-0">
            {level.tone === 'critical' ? (
              <StatusChip status="tank-critical" size="xs" showIcon={false} />
            ) : level.tone === 'low' ? (
              <StatusChip status="tank-low" size="xs" showIcon={false} />
            ) : (
              <span className="font-mono text-[12px] font-medium tabular-nums text-ink-muted">
                {level.pct != null ? `${level.pct}%` : '—'}
              </span>
            )}
          </span>
        </div>

        <div
          className={cn(
            'relative flex flex-1 flex-col justify-between overflow-hidden',
            isLg ? 'min-h-[104px] px-4 py-3.5' : 'min-h-[88px] px-3 py-2.5',
          )}
        >
          <div className="pointer-events-none absolute inset-0" {...meter}>
            {level.fill > 0 && (
              <div
                aria-hidden="true"
                className="pump-tank-liquid-fill absolute inset-x-0 bottom-0"
                style={fillHeightStyle}
              >
                <svg
                  className="pump-tank-wave-back"
                  viewBox="0 0 240 16"
                  preserveAspectRatio="none"
                  focusable="false"
                >
                  <path
                    fill="currentColor"
                    d="M0 9 C30 14 30 14 60 9 C90 4 90 4 120 9 C150 14 150 14 180 9 C210 4 210 4 240 9 L240 16 L0 16 Z"
                  />
                </svg>
                <svg
                  className="pump-tank-wave-front"
                  viewBox="0 0 240 16"
                  preserveAspectRatio="none"
                  focusable="false"
                >
                  <path
                    fill="currentColor"
                    d="M0 8 C30 2 30 2 60 8 C90 14 90 14 120 8 C150 2 150 2 180 8 C210 14 210 14 240 8 L240 16 L0 16 Z"
                  />
                </svg>
              </div>
            )}
          </div>

          <div className="relative z-10 min-w-0">
            <div
              className={cn(
                'whitespace-nowrap font-mono font-medium leading-tight tabular-nums',
                isLg ? 'text-[20px]' : 'text-[15px]',
                TONE_TEXT[level.tone],
              )}
            >
              {level.capacity ? figures.stock : '—'}
            </div>
            {figures.detail && (
              <div
                className={cn(
                  'mt-0.5 font-mono tabular-nums text-ink-muted',
                  isLg ? 'text-[13px]' : 'text-[12px]',
                )}
              >
                {figures.detail}
              </div>
            )}
            {subtitle && (
              <div className="mt-0.5 truncate text-[12px] text-ink-muted">{subtitle}</div>
            )}
          </div>

          {(level.daysOfCover != null ||
            coverFallback ||
            (showStatus && (level.overCapacity || level.waitingOnDecantation))) && (
            <div className="relative z-10 mt-2 min-w-0">
              {(level.daysOfCover != null || coverFallback) && (
                <div className="text-[12px] text-ink-muted">
                  <Cover days={level.daysOfCover} fallback={coverFallback} />
                </div>
              )}
              {showStatus && <Status level={level} />}
            </div>
          )}
        </div>

        {footer && (
          <div
            className={cn(
              'border-t border-border-soft bg-surface',
              isLg ? 'px-4 py-2.5' : 'px-3 py-2',
            )}
          >
            {footer}
          </div>
        )}
      </div>
    );
  }

  if (variant === 'bar') {
    return (
      <div className={cn('min-w-0', className)} data-tone={level.tone} data-fuel={fuelColor}>
        <div className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate text-[13px] font-semibold text-ink">{name}</span>
          <span className="shrink-0">
            {pct}
            {word && <span className="sr-only"> {word}</span>}
          </span>
        </div>
        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-alt" {...meter}>
          <div className={cn('h-full rounded-full', fillClass)} style={fillWidthStyle} />
        </div>
        <div className="mt-1 flex items-baseline justify-between gap-3">
          {stock}
          <span className="shrink-0 text-[12px] text-ink-muted">
            <Cover days={level.daysOfCover} fallback={coverFallback} />
          </span>
        </div>
        {showStatus && <Status level={level} />}
      </div>
    );
  }

  // Tube (#609): two lines each side. Left: name, days cover under it.
  // Right, right-aligned: the stock headline, "of 20,000 L · 65%" under it.
  return (
    <div
      className={cn('flex min-w-0 items-center', t.gap, className)}
      data-tone={level.tone}
      data-size={size}
      data-fuel={fuelColor}
    >
      <span
        className={cn(
          'relative shrink-0 overflow-hidden border border-border-strong bg-surface-alt',
          t.tube,
        )}
        {...meter}
      >
        <span className={cn('absolute inset-x-0 bottom-0', fillClass)} style={fillHeightStyle} />
      </span>
      <div className="min-w-0 flex-1">
        <div className={cn('truncate font-semibold text-ink', t.name)}>{name}</div>
        <div className="text-[12px] text-ink-muted">
          <Cover days={level.daysOfCover} fallback={coverFallback} />
        </div>
        {showStatus && <Status level={level} />}
      </div>
      <div className="shrink-0 text-right">
        <div>
          {pct}
          {word && <span className="sr-only"> {word}</span>}
        </div>
        {stock}
      </div>
    </div>
  );
};
