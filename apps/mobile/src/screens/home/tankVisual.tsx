import React from 'react';
import type { TankGauge, TankGaugeLevel } from '../../lib/home/figures.js';

const FILL: Record<TankGaugeLevel, string> = {
  critical: 'bg-bad',
  low: 'bg-warn',
  ok: 'bg-good',
  unknown: 'bg-text-faint',
};

/** The headline's colour: a problem only (low / critical), as on desktop; otherwise plain. */
export const TANK_TEXT: Record<TankGaugeLevel, string> = {
  critical: 'text-bad',
  low: 'text-warn',
  ok: 'text-text-high',
  unknown: 'text-text-muted',
};

/** Friendly primary label for a tank card or detail header. */
export const tankDisplayLabel = (
  tank: Pick<TankGauge, 'tankName' | 'productName' | 'title'>,
): string => tank.tankName || tank.productName || tank.title;

/** Shared vertical tank tube visual (Home cards + Tank Detail). */
export const TankTube: React.FC<{
  level: TankGaugeLevel;
  fill: number;
  heightClassName?: string;
}> = ({ level, fill, heightClassName = 'h-[74px]' }) => (
  <div
    aria-hidden="true"
    className={`relative ${heightClassName} w-4 flex-shrink-0 overflow-hidden rounded-md bg-track`}
  >
    <i className={`absolute inset-x-0 bottom-0 ${FILL[level]}`} style={{ height: `${fill}%` }} />
  </div>
);
