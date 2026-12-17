import React, { useMemo } from 'react';
import {
  canRecordDensityFromDashboard,
  canSeeDashboardCard,
  resolveDecantationSettings,
  resolveFuelColorKey,
} from '@pump/shared';
import { principalFor } from '../../../access/effectivePrincipal.js';
import { DashboardCard } from '../frame/DashboardCard.js';
import { useCardEnabled, useDashboard } from '../frame/DashboardContext.js';
import {
  useDecantations,
  useDensityTodaySummary,
  useInventoryStatus,
  usePricing,
  useTankLevelSettings,
} from '../../../query/hooks.js';
import { FuelBlock, type Part } from './fuels/FuelBlock.js';
import { deriveDensityState, type DensityState } from '../../../pump-ds/index.js';
import {
  derivePendingDecant,
  deriveFuelTanks,
  fuelSwatch,
  type FuelTank,
  type InventoryTankRow,
} from './fuels/fuelsModel.js';
import { ROUTES } from '../../../nav-intent/routes.js';

/**
 * Fuels column card: one block per fuel (price, density at 15 °C, tanks with
 * days of cover, pending Decantation). Price drives the card; density and
 * tanks load independently inside each block.
 */
export const FuelsCard: React.FC = () => {
  const { station, role, businessDate, timeZone, onNavigate } = useDashboard();
  const enabled = useCardEnabled('fuels');
  const pricingQ = usePricing(station.id, { enabled });
  const densityQ = useDensityTodaySummary(station.id, businessDate, { enabled });
  const inventoryQ = useInventoryStatus(station.id, { enabled });

  const canPlanDecant = canSeeDashboardCard('planPurchaseDecant', principalFor(role));
  const decantsQ = useDecantations(station.id, 'PENDING_MEASUREMENT', {
    enabled: enabled && canPlanDecant,
  });
  const tolerance = useMemo(
    () => resolveDecantationSettings(station.settings).densityToleranceKgM3,
    [station.settings],
  );
  const canRecord = canRecordDensityFromDashboard(principalFor(role));
  const tankLevels = useTankLevelSettings(station.id);

  const fuels = pricingQ.data ?? [];

  return (
    <DashboardCard
      card="fuels"
      title="Fuels"
      variant="plain"
      query={pricingQ}
      placeholderHeight={320}
    >
      <div className="flex flex-col gap-3">
        {fuels.length === 0 && <p className="text-[12px] text-ink-muted">No fuels set up yet.</p>}
        {fuels.map((f, idx) => {
          const density: Part<{ state: DensityState; trend: number[] }> = densityQ.isError
            ? { status: 'error', retry: () => void densityQ.refetch() }
            : densityQ.data
              ? {
                  status: 'ready',
                  value: (() => {
                    const p = densityQ.data.products.find((x) => x.productId === f.productId);
                    return {
                      state: deriveDensityState(p, businessDate, tolerance),
                      trend: p?.trendValues ?? [],
                    };
                  })(),
                }
              : { status: 'loading' };
          const tanks: Part<FuelTank[]> = inventoryQ.isError
            ? { status: 'error', retry: () => void inventoryQ.refetch() }
            : inventoryQ.data
              ? {
                  status: 'ready',
                  value: deriveFuelTanks(
                    inventoryQ.data as InventoryTankRow[],
                    f.productId,
                    tankLevels,
                  ),
                }
              : { status: 'loading' };
          return (
            <FuelBlock
              key={f.productId}
              name={f.productName}
              code={f.productCode}
              price={Number(f.price) || 0}
              effectiveFrom={f.effectiveFrom}
              density={density}
              tanks={tanks}
              pendingDecant={
                canPlanDecant ? derivePendingDecant(decantsQ.data ?? [], f.productId) : null
              }
              timeZone={timeZone}
              businessDate={businessDate}
              swatch={fuelSwatch(f.productCode, f.productName, idx)}
              fuelColor={resolveFuelColorKey(f.productCode, f.productName, idx)}
              canRecord={canRecord}
              canDecant={canPlanDecant}
              canPlan={canPlanDecant}
              onRecord={() => onNavigate('/inventory', { focusInventoryTab: 'density' })}
              onDecant={() => onNavigate('/inventory', { focusInventoryTab: 'decantations' })}
              onPlan={() => onNavigate(ROUTES.suppliers, { openNewPurchase: true })}
            />
          );
        })}
      </div>
    </DashboardCard>
  );
};
