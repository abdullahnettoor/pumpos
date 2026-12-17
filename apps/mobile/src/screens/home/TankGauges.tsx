import React from 'react';
import { TankGauge as LiquidTankGauge } from '@pump/ui';
import { tankDisplayLabel, type TankGauge } from '../../lib/home/figures.js';

/** One tank spans full width; two or more sit in a 2-column grid (#815). */
const gaugeColumns = (count: number): string => (count <= 1 ? 'grid-cols-1' : 'grid-cols-2');

/**
 * Mobile Home tank cards (#520, #815): reuses the shared `pump-ds`
 * `TankGauge` (`variant="liquid"`) in a 2-column tappable grid so Mobile and
 * Desktop share the exact same fuel-colored dual-wave liquid progress identity.
 */
export const TankGauges: React.FC<{
  tanks: readonly TankGauge[];
  onSelect?: (tank: TankGauge) => void;
}> = ({ tanks, onSelect }) => (
  <div className={`grid ${gaugeColumns(tanks.length)} gap-2.5 px-3`}>
    {tanks.map((t) => {
      const label = tankDisplayLabel(t);
      const showProductSub =
        !!t.productName && t.productName !== label && t.productName !== t.productCode;
      const gauge = (
        <LiquidTankGauge
          name={label}
          level={t.tankLevel}
          variant="liquid"
          size="md"
          fuelColor={t.fuelColor}
          unit={t.unit}
          subtitle={showProductSub ? t.productName : undefined}
          className="h-full"
        />
      );

      if (onSelect) {
        return (
          <button
            key={t.id}
            type="button"
            data-level={t.level}
            onClick={() => onSelect(t)}
            className="block h-full w-full rounded-card text-left transition-opacity active:opacity-85"
          >
            {gauge}
          </button>
        );
      }

      return (
        <div key={t.id} data-level={t.level} className="h-full">
          {gauge}
        </div>
      );
    })}
  </div>
);
