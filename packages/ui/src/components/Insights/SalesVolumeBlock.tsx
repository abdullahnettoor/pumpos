import React, { useMemo, useState } from 'react';
import type {
  InsightsCategoryBreakdownLine,
  InsightsProductBreakdownLine,
  InsightsSales,
} from '@pump/shared';
import {
  DataSection,
  Delta,
  EmptyState,
  InteractiveTable,
  KpiStrip,
  KpiTile,
  Panel,
  SectionHeader,
  SegmentedControl,
  StatusChip,
  type SectionQuery,
  type TableColumn,
} from '../../pump-ds/index.js';
import { TrendChart } from '../../pump-ds/chart/index.js';
import {
  formatBusinessDate,
  formatCompactMoney,
  formatMoney,
  formatPercent,
  formatQuantity,
  formatSignedMoney,
} from '../../utils/format.js';
import {
  buildDailyTrendChart,
  categoryLabel,
  deltaFromPct,
  type InsightsFilterSelection,
  type InsightsMetric,
} from './insightsUtils.js';

export interface SalesVolumeBlockProps {
  query: SectionQuery & { data?: InsightsSales };
  filter: InsightsFilterSelection;
  onFilterChange: (next: InsightsFilterSelection) => void;
}

const METRIC_OPTIONS = [
  { value: 'sales', label: 'Sales (₹)' },
  { value: 'volume', label: 'Volume (L)' },
] as const;

const MIX_OPTIONS = [
  { value: 'product', label: 'By product' },
  { value: 'category', label: 'By category' },
] as const;

type MixMode = 'product' | 'category';

/**
 * Sales & Volume Insights block (#832):
 * - KPI strip: Total sales, Total volume, Daily average, Best day
 * - Aligned day-by-day line/bar comparison chart (TrendChart)
 * - Product & Category mix bar chart + sortable InteractiveTable with click-to-filter
 */
export const SalesVolumeBlock: React.FC<SalesVolumeBlockProps> = ({
  query,
  filter,
  onFilterChange,
}) => {
  const [metric, setMetric] = useState<InsightsMetric>('sales');
  const [mixMode, setMixMode] = useState<MixMode>('product');
  const data = query.data;

  const isEmpty =
    !!data &&
    data.closedDays === 0 &&
    data.draftDays === 0 &&
    data.total === 0 &&
    data.productBreakdown.length === 0;

  const dailyChart = useMemo(
    () => (data ? buildDailyTrendChart(data, metric) : { labels: [], series: [] }),
    [data, metric],
  );

  const mixChart = useMemo(() => {
    if (!data) return { labels: [], series: [] };
    if (mixMode === 'product') {
      const top = data.productBreakdown.slice(0, 8);
      return {
        labels: top.map((p) => p.productCode || p.name),
        series: [
          {
            name: 'Current period',
            values: top.map((p) => p.revenue),
            tone: 'brand' as const,
          },
          {
            name: 'Comparison period',
            values: top.map((p) => p.previousRevenue),
            tone: 'muted' as const,
            dashed: true,
          },
        ],
      };
    }
    const cats = data.categoryBreakdown;
    return {
      labels: cats.map((c) => categoryLabel(c.category)),
      series: [
        {
          name: 'Current period',
          values: cats.map((c) => c.revenue),
          tone: 'brand' as const,
        },
        {
          name: 'Comparison period',
          values: cats.map((c) => c.previousRevenue),
          tone: 'muted' as const,
          dashed: true,
        },
      ],
    };
  }, [data, mixMode]);

  const productColumns = useMemo<TableColumn<InsightsProductBreakdownLine>[]>(
    () => [
      {
        id: 'name',
        header: 'Product',
        kind: 'text',
        value: (row) => row.name,
        cell: (row) => (
          <div className="min-w-0">
            <div className="truncate text-ink-strong">{row.name}</div>
            <div className="truncate text-[12px] text-ink-muted">
              {categoryLabel(row.category)}
              {row.productCode ? ` · ${row.productCode}` : ''}
            </div>
          </div>
        ),
      },
      {
        id: 'revenue',
        header: 'Revenue',
        kind: 'money',
        value: (row) => row.revenue,
      },
      {
        id: 'quantity',
        header: 'Volume / Qty',
        kind: 'qty',
        unit: (row) => row.unit,
        value: (row) => row.quantity,
        total: false,
      },
      {
        id: 'share',
        header: 'Share',
        kind: 'text',
        align: 'right',
        value: (row) => row.revenueShare,
        cell: (row) => (
          <span className="font-mono tabular-nums">{formatPercent(row.revenueShare)}</span>
        ),
      },
      {
        id: 'change',
        header: 'vs Comparison',
        kind: 'text',
        align: 'right',
        value: (row) => row.revenueChangePct ?? null,
        cell: (row) => {
          const d = deltaFromPct(row.revenueChangePct);
          return d ? <Delta value={d.value} direction={d.direction} size="xs" /> : '—';
        },
      },
    ],
    [],
  );

  const categoryColumns = useMemo<TableColumn<InsightsCategoryBreakdownLine>[]>(
    () => [
      {
        id: 'category',
        header: 'Category',
        kind: 'text',
        value: (row) => categoryLabel(row.category),
      },
      {
        id: 'revenue',
        header: 'Revenue',
        kind: 'money',
        value: (row) => row.revenue,
      },
      {
        id: 'quantity',
        header: 'Volume / Qty',
        kind: 'text',
        align: 'right',
        value: (row) => row.quantity,
        cell: (row) => (
          <span className="font-mono tabular-nums">
            {row.category === 'FUEL' ? formatQuantity(row.quantity, 'L') : row.quantity}
          </span>
        ),
      },
      {
        id: 'share',
        header: 'Share',
        kind: 'text',
        align: 'right',
        value: (row) => row.share,
        cell: (row) => <span className="font-mono tabular-nums">{formatPercent(row.share)}</span>,
      },
      {
        id: 'change',
        header: 'vs Comparison',
        kind: 'text',
        align: 'right',
        value: (row) => row.changePct ?? null,
        cell: (row) => {
          const d = deltaFromPct(row.changePct);
          return d ? <Delta value={d.value} direction={d.direction} size="xs" /> : '—';
        },
      },
    ],
    [],
  );

  const formatMetric =
    metric === 'sales'
      ? formatCompactMoney
      : (n: number) => formatQuantity(n, 'L', { decimals: 0 });

  const salesDiff =
    data && (data.changePct != null || data.previousTotal > 0)
      ? data.total - data.previousTotal
      : null;
  const volumeDiff =
    data && (data.volumeChangePct != null || data.previousTotalVolume > 0)
      ? data.totalVolume - data.previousTotalVolume
      : null;

  const selectedProductRowId = filter.productId ?? null;
  const selectedCategoryRowId = filter.category ?? null;

  return (
    <section className="flex flex-col gap-2" data-testid="insights-sales-section">
      <SectionHeader
        title="Sales & volume"
        subtitle={
          data
            ? `${data.closedDays} closed ${data.closedDays === 1 ? 'day' : 'days'}${
                data.draftDays > 0 ? ` · ${data.draftDays} draft` : ''
              }`
            : undefined
        }
      />

      <DataSection
        title="sales and volume"
        query={query}
        isEmpty={isEmpty}
        placeholderHeight={360}
        shape="cards"
        empty={
          <Panel>
            <EmptyState
              title="No closed business days in this range"
              description="Close a business day to see sales trends, or toggle Include open days to preview open days."
            />
          </Panel>
        }
      >
        {data && (
          <div className="flex flex-col gap-3">
            {data.draftDays > 0 && (
              <div
                className="flex flex-wrap items-center gap-2 rounded-card border border-border-soft bg-warning-bg px-3 py-2 text-[12px] text-warning-fg"
                role="status"
                data-testid="sales-draft-notice"
              >
                <StatusChip status="day-draft" size="xs" />
                <span>
                  Includes {data.draftDays} open (draft) business{' '}
                  {data.draftDays === 1 ? 'day' : 'days'} marked with * on the chart — figures may
                  change until closed.
                </span>
              </div>
            )}

            <KpiStrip columns={4} data-testid="insights-sales-kpis">
              <KpiTile
                label="Total sales"
                value={formatMoney(data.total, { decimals: 0 })}
                delta={deltaFromPct(data.changePct)}
                hint={
                  salesDiff != null
                    ? `${formatSignedMoney(salesDiff, { decimals: 0, plus: true })} vs comparison`
                    : undefined
                }
              />
              <KpiTile
                label="Total volume"
                value={formatQuantity(data.totalVolume, 'L')}
                delta={deltaFromPct(data.volumeChangePct)}
                hint={
                  volumeDiff != null
                    ? `${formatQuantity(volumeDiff, 'L', { plus: true, decimals: 0 })} vs comparison`
                    : undefined
                }
              />
              <KpiTile
                label="Daily average"
                value={formatMoney(data.average, { decimals: 0 })}
                delta={deltaFromPct(data.changePct)}
                hint={data.draftDays > 0 ? 'per included day' : 'per closed day'}
              />
              <KpiTile
                label="Best day"
                value={data.best ? formatMoney(data.best.sales, { decimals: 0 }) : '—'}
                hint={data.best ? formatBusinessDate(data.best.date) : 'No closed days'}
              />
            </KpiStrip>

            <Panel
              title="Daily trend"
              action={
                <SegmentedControl
                  aria-label="Daily trend metric"
                  options={METRIC_OPTIONS}
                  value={metric}
                  onChange={setMetric}
                />
              }
            >
              {dailyChart.labels.length > 0 ? (
                <TrendChart
                  labels={dailyChart.labels}
                  series={dailyChart.series}
                  format={formatMetric}
                  height={280}
                  aria-label="Daily sales and volume trend"
                />
              ) : (
                <div className="py-8 text-center text-[13px] text-ink-muted">
                  No daily points for this period.
                </div>
              )}
            </Panel>

            <Panel
              title="Product & category mix"
              action={
                <SegmentedControl
                  aria-label="Mix breakdown mode"
                  options={MIX_OPTIONS}
                  value={mixMode}
                  onChange={setMixMode}
                />
              }
            >
              <div className="flex flex-col gap-4">
                {mixChart.labels.length > 0 && (
                  <TrendChart
                    labels={mixChart.labels}
                    series={mixChart.series}
                    format={formatCompactMoney}
                    defaultChartType="bar"
                    height={240}
                    aria-label={
                      mixMode === 'product' ? 'Sales mix by product' : 'Sales mix by category'
                    }
                  />
                )}

                {mixMode === 'product' ? (
                  <InteractiveTable<InsightsProductBreakdownLine>
                    bare
                    dense
                    title="product mix"
                    columns={productColumns}
                    rows={data.productBreakdown}
                    rowKey={(row, idx) => row.productId ?? `${row.productCode}-${idx}`}
                    selectedRowId={selectedProductRowId}
                    emptyMessage="No product sales recorded in this period."
                    rowLabel={(row) => `Filter insights by ${row.name}`}
                    onRowClick={(row) => {
                      if (!row.productId) return;
                      if (filter.productId === row.productId) {
                        onFilterChange({});
                      } else {
                        onFilterChange({ productId: row.productId, label: row.name });
                      }
                    }}
                    totalRow={
                      data.productBreakdown.length > 0
                        ? { label: 'Total', values: { revenue: data.total } }
                        : false
                    }
                  />
                ) : (
                  <InteractiveTable<InsightsCategoryBreakdownLine>
                    bare
                    dense
                    title="category mix"
                    columns={categoryColumns}
                    rows={data.categoryBreakdown}
                    rowKey={(row) => row.category}
                    selectedRowId={selectedCategoryRowId}
                    emptyMessage="No category sales recorded in this period."
                    rowLabel={(row) => `Filter insights by ${categoryLabel(row.category)}`}
                    onRowClick={(row) => {
                      if (filter.category === row.category) {
                        onFilterChange({});
                      } else {
                        onFilterChange({
                          category: row.category,
                          label: categoryLabel(row.category),
                        });
                      }
                    }}
                    totalRow={
                      data.categoryBreakdown.length > 0
                        ? { label: 'Total', values: { revenue: data.total } }
                        : false
                    }
                  />
                )}

                {data.otherUnitFuels.length > 0 && (
                  <div className="text-[12px] text-ink-muted">
                    Other fuel units:{' '}
                    {data.otherUnitFuels
                      .map((f) => `${f.productCode} ${formatQuantity(f.quantity, f.unit)}`)
                      .join(' · ')}
                  </div>
                )}
              </div>
            </Panel>
          </div>
        )}
      </DataSection>
    </section>
  );
};
