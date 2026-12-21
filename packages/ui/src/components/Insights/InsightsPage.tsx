import React, { useMemo, useState } from 'react';
import {
  can,
  resolveInsightsComparisonRange,
  resolveInsightsPresetRange,
  type InsightsComparisonMode,
  type InsightsDateRange,
  type InsightsRangeFilter,
  type InsightsRangePreset,
  type Station,
} from '@pump/shared';
import { principalFor } from '../../access/effectivePrincipal.js';
import { ROUTES } from '../../nav-intent/routes.js';
import {
  useInsightsAttendantVarianceRange,
  useInsightsCreditHealthRange,
  useInsightsSalesRange,
  useInsightsStockLossRange,
  useProducts,
} from '../../query/hooks.js';
import { EmptyState, Panel } from '../../pump-ds/index.js';
import { PageFrame } from '../page-frame/index.js';
import { InsightsToolbar, type ProductOption } from './InsightsToolbar.js';
import { SalesVolumeBlock } from './SalesVolumeBlock.js';
import { DayOfWeekBlock } from './DayOfWeekBlock.js';
import { MarginBlock } from './MarginBlock.js';
import { ExpensesBlock } from './ExpensesBlock.js';
import { VarianceLossBlock } from './VarianceLossBlock.js';
import { CreditBlock } from './CreditBlock.js';
import {
  resolveActiveCompareRange,
  resolveActiveInsightsRange,
  resolveInsightsReferenceDate,
  type InsightsFilterSelection,
} from './insightsUtils.js';

export interface InsightsPageProps {
  selectedStation: Station | null;
  userRole: 'Owner' | 'Manager' | 'Accountant' | 'Staff';
}

/**
 * Insights page (#541 / #832): interactive analysis & period comparison built on
 * PageFrame, SectionHeader, DataSection, InteractiveTable and pump-ds/chart.
 *
 * Role gating: Reports roles (Owner, Manager, Accountant) via `pages.reports`.
 * Non-permitted roles see an access notice and no queries are fired.
 */
export const InsightsPage: React.FC<InsightsPageProps> = ({ selectedStation, userRole }) => {
  const principal = principalFor(userRole);
  const canView = can(principal, 'pages.reports');
  const canViewMargin = canView && can(principal, 'finance.viewMargin');
  const canViewAttendant = canView && can(principal, 'reports.attendant');
  const stationId = selectedStation?.id ?? null;

  const referenceDate = useMemo(
    () => resolveInsightsReferenceDate(selectedStation),
    [selectedStation],
  );

  const [preset, setPreset] = useState<InsightsRangePreset>('last_30_days');
  const [customRange, setCustomRange] = useState<InsightsDateRange>(() =>
    resolveInsightsPresetRange('last_30_days', referenceDate),
  );
  const [comparisonMode, setComparisonMode] = useState<InsightsComparisonMode>('previous_period');
  const [customCompareRange, setCustomCompareRange] = useState<InsightsDateRange>(() => {
    const initialRange = resolveInsightsPresetRange('last_30_days', referenceDate);
    return resolveInsightsComparisonRange(initialRange, 'previous_period');
  });
  const [filter, setFilter] = useState<InsightsFilterSelection>({});
  const [includeDrafts, setIncludeDrafts] = useState(false);

  const range = useMemo(
    () => resolveActiveInsightsRange(preset, referenceDate, customRange),
    [preset, referenceDate, customRange],
  );

  const compareRange = useMemo(
    () => resolveActiveCompareRange(range, comparisonMode, customCompareRange),
    [range, comparisonMode, customCompareRange],
  );

  const queryFilter = useMemo<InsightsRangeFilter>(
    () => ({
      from: range.from,
      to: range.to,
      compareFrom: compareRange.from,
      compareTo: compareRange.to,
      ...(filter.productId ? { productId: filter.productId } : {}),
      ...(filter.category ? { category: filter.category } : {}),
      ...(includeDrafts ? { includeDrafts: true } : {}),
    }),
    [range, compareRange, filter, includeDrafts],
  );

  // Station-wide blocks ignore product/category filters so changing mix filters
  // does not needlessly split cache keys or refetch variance/loss/credit/margin/expenses data.
  const dateOnlyFilter = useMemo<InsightsRangeFilter>(
    () => ({
      from: range.from,
      to: range.to,
      ...(includeDrafts ? { includeDrafts: true } : {}),
    }),
    [range, includeDrafts],
  );

  const rangeOnlyFilter = useMemo<InsightsRangeFilter>(
    () => ({
      from: range.from,
      to: range.to,
      compareFrom: compareRange.from,
      compareTo: compareRange.to,
      ...(includeDrafts ? { includeDrafts: true } : {}),
    }),
    [range, compareRange, includeDrafts],
  );

  const queryEnabled = canView && !!stationId;
  // Separate hook invocations share the identical queryKey in production so
  // TanStack Query deduplicates into one network request while each block owns
  // its independent DataSection state & Retry control.
  const salesQuery = useInsightsSalesRange(stationId, queryFilter, { enabled: queryEnabled });
  const dayOfWeekQuery = useInsightsSalesRange(stationId, queryFilter, { enabled: queryEnabled });
  const shiftTemplateQuery = useInsightsSalesRange(stationId, rangeOnlyFilter, {
    enabled: queryEnabled,
  });
  const attendantQuery = useInsightsAttendantVarianceRange(stationId, dateOnlyFilter, {
    enabled: canViewAttendant && !!stationId,
  });
  const stockLossQuery = useInsightsStockLossRange(stationId, dateOnlyFilter, {
    enabled: queryEnabled,
  });
  const creditQuery = useInsightsCreditHealthRange(stationId, rangeOnlyFilter, {
    enabled: queryEnabled,
  });
  const productsQuery = useProducts({ enabled: queryEnabled });

  const productOptions = useMemo<ProductOption[]>(() => {
    const list = (productsQuery.data ?? []) as Array<{
      id: string;
      name: string;
      productCode?: string | null;
      isActive?: boolean;
    }>;
    return list
      .filter((p) => p && p.id && p.name && p.isActive !== false)
      .map((p) => ({ id: p.id, name: p.name, productCode: p.productCode }));
  }, [productsQuery.data]);

  const handlePresetChange = (next: InsightsRangePreset) => {
    if (next === 'custom' && preset !== 'custom') {
      setCustomRange(range);
    }
    setPreset(next);
  };

  const handleComparisonModeChange = (next: InsightsComparisonMode) => {
    if (next === 'custom' && comparisonMode !== 'custom') {
      setCustomCompareRange(compareRange);
    }
    setComparisonMode(next);
  };

  if (!canView) {
    return (
      <PageFrame route={ROUTES.insights} subtitle="Interactive analysis and comparisons">
        <Panel>
          <EmptyState
            title="You don't have access to Insights"
            description="Insights is available to Owner, Manager, and Accountant roles."
          />
        </Panel>
      </PageFrame>
    );
  }

  return (
    <PageFrame
      route={ROUTES.insights}
      subtitle={selectedStation?.name ?? 'Interactive analysis and comparisons'}
      toolbar={
        <InsightsToolbar
          referenceDate={referenceDate}
          preset={preset}
          onPresetChange={handlePresetChange}
          range={range}
          onCustomRangeChange={setCustomRange}
          comparisonMode={comparisonMode}
          onComparisonModeChange={handleComparisonModeChange}
          compareRange={compareRange}
          onCustomCompareRangeChange={setCustomCompareRange}
          products={productOptions}
          filter={filter}
          onFilterChange={setFilter}
          includeDrafts={includeDrafts}
          onIncludeDraftsChange={setIncludeDrafts}
          closedDays={salesQuery.data?.closedDays}
          draftDays={salesQuery.data?.draftDays ?? 0}
        />
      }
    >
      <div className="flex flex-col gap-6" data-testid="insights-sections">
        <SalesVolumeBlock query={salesQuery} filter={filter} onFilterChange={setFilter} />

        <DayOfWeekBlock query={dayOfWeekQuery} filter={filter} />

        <VarianceLossBlock
          shiftTemplateQuery={shiftTemplateQuery}
          attendantQuery={attendantQuery}
          stockLossQuery={stockLossQuery}
          canViewAttendant={canViewAttendant}
          includeDrafts={includeDrafts}
          draftDays={salesQuery.data?.draftDays ?? 0}
        />

        <CreditBlock query={creditQuery} />

        {canViewMargin && (
          <MarginBlock
            stationId={stationId}
            filter={rangeOnlyFilter}
            userRole={userRole}
            enabled={queryEnabled}
          />
        )}

        <ExpensesBlock
          stationId={stationId}
          filter={rangeOnlyFilter}
          userRole={userRole}
          enabled={queryEnabled}
        />
      </div>
    </PageFrame>
  );
};
