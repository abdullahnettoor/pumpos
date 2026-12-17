import React from 'react';
import { TANK_TONE_LABEL } from '@pump/shared';
import type { TankGauge, TankGaugeLevel } from '../../lib/home/figures.js';
import { ChevronRightIcon } from '../../ui/icons.js';

const FILL: Record<TankGaugeLevel, string> = {
  critical: 'bg-bad',
  low: 'bg-warn',
  ok: 'bg-good',
  unknown: 'bg-text-faint',
};
/** The headline's colour: a problem only (low / critical), as on desktop; otherwise plain. */
const TEXT: Record<TankGaugeLevel, string> = {
  critical: 'text-bad',
  low: 'text-warn',
  ok: 'text-text-high',
  unknown: 'text-text-muted',
};

/** One tank takes the full width, two split it, three or more fill three columns. */
const GAUGE_COLUMNS: Record<1 | 2 | 3, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-3',
};
const gaugeColumns = (count: number): string =>
  GAUGE_COLUMNS[Math.min(Math.max(count, 1), 3) as 1 | 2 | 3];

/**
 * Mobile keeps its own tube (#520), but the tone (`t.level`) and its word
 * come only from the shared tank model; these maps are just its palette.
 *
 * Simplified tappable tank card: friendly name, stock headline (`13,000 L`),
 * percentage, days of cover, and subtle chevron. Capacity (`of X L`) and
 * product code live in Tank Detail. Amber or red only when low or critical (#520).
 */
export const TankGauges: React.FC<{
  tanks: readonly TankGauge[];
  onSelect?: (tank: TankGauge) => void;
}> = ({ tanks, onSelect }) => (
  <div className={`grid ${gaugeColumns(tanks.length)} gap-2 px-3`}>
    {tanks.map((t) => {
      const label = t.tankName || t.productName || t.title;
      const showProductSub =
        !!t.productName && t.productName !== label && t.productName !== t.productCode;
      return (
        <button
          key={t.id}
          type="button"
          data-level={t.level}
          onClick={() => onSelect?.(t)}
          className="flex items-stretch gap-2.5 rounded-[14px] border border-line bg-card p-2.5 text-left active:bg-card-alt"
        >
          <div
            aria-hidden="true"
            className="relative h-[74px] w-4 flex-shrink-0 overflow-hidden rounded-md bg-track"
          >
            <i
              className={`absolute inset-x-0 bottom-0 ${FILL[t.level]}`}
              style={{ height: `${t.fill}%` }}
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <p className="truncate text-xs font-bold text-text-high">{label}</p>
              <span aria-hidden="true" className="flex-shrink-0 text-text-faint">
                <ChevronRightIcon size={12} />
              </span>
            </div>
            {showProductSub && (
              <p className="truncate text-xs leading-snug text-text-muted">{t.productName}</p>
            )}
            <p
              className={`num mt-1 whitespace-nowrap text-sm font-medium leading-tight ${TEXT[t.level]}`}
            >
              {t.pct === null ? '—' : t.stock}
              {TANK_TONE_LABEL[t.level] && (
                <span className="sr-only"> {TANK_TONE_LABEL[t.level]}</span>
              )}
            </p>
            {t.pct !== null && (
              <p className="num mt-0.5 text-xs leading-snug text-text-muted">
                {Math.round(t.pct)}%
              </p>
            )}
            {t.cover && (
              <p className="num mt-0.5 text-xs leading-snug text-text-muted">
                <span className="sr-only">Cover </span>
                {t.cover}
              </p>
            )}
            {t.waitingOnDecantation && (
              <p className="mt-1 text-xs font-semibold leading-snug text-warn-fg">
                Waiting on decantation
              </p>
            )}
          </div>
        </button>
      );
    })}
  </div>
);
