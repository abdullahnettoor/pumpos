import React, { useMemo } from 'react';
import { can, type InsightsMarginProductLine, type InsightsRangeFilter } from '@pump/shared';
import { principalFor } from '../../access/effectivePrincipal.js';
import { useInsightsMarginRange } from '../../query/hooks.js';
import {
  DataSection,
  Delta,
  EmptyState,
  InteractiveTable,
  KpiStrip,
  KpiTile,
  Panel,
  SectionHeader,
  StatusChip,
  type TableColumn,
} from '../../pump-ds/index.js';
import { TrendChart } from '../../pump-ds/chart/index.js';
import { formatCompactMoney, formatMoney, formatPercent } from '../../utils/format.js';
import {
  buildAlignedTrendChart,
  categoryLabel,
  deltaFromPct,
  deltaFromPp,
} from './insightsUtils.js';

export type MarginBlockRole = 'Owner' | 'Manager' | 'Accountant' | 'Staff' | 'Attendant';

export interface MarginBlockProps {
  stationId: string | null;
  filter: InsightsRangeFilter;
  userRole: MarginBlockRole;
  enabled?: boolean;
}

/**
 * Owner-only Margin Insights block (#834).
 *
 * Strictly gated on `finance.viewMargin` (Owner only): renders `null` and passes
 * `enabled: false` to `useInsightsMarginRange` for any other role so zero
 * requests are fired to `/reports/insights/margin`.
 */
export const MarginBlock: React.FC<MarginBlockProps> = ({
  stationId,
  filter,
  userRole,
  enabled = true,
}) => {
  const canViewMargin = can(principalFor(userRole), 'finance.viewMargin');
  const query = useInsightsMarginRange(stationId, filter, {
    enabled: enabled && canViewMargin && !!stationId,
  });

  const data = query.data;

  const isEmpty =
    !!data &&
    data.closedDays === 0 &&
    data.draftDays === 0 &&
    data.totalRevenue === 0 &&
    data.byProduct.length === 0;

  const trendChart = useMemo(
    () =>
      data
        ? buildAlignedTrendChart(
            data.trend,
            data.previousTrend,
            (cur) => cur.grossMargin,
            (prev) => prev.grossMargin,
          )
        : { labels: [], series: [] },
    [data],
  );

  const marginPpDelta = data?.marginPctDelta ?? null;

  const columns = useMemo<TableColumn<InsightsMarginProductLine>[]>(
    () => [
      {
        id: 'name',
        header: 'Product',
        kind: 'text',
        value: (row) => row.name,
        cell: (row) => (
          <div className="min-w-0">
            <div className="truncate text-ink-strong">{row.name}</div>
            {row.productCode && (
              <div className="truncate text-[12px] text-ink-muted">{row.productCode}</div>
            )}
          </div>
        ),
      },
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
        id: 'cogs',
        header: 'COGS',
        kind: 'money',
        value: (row) => row.cogs,
      },
      {
        id: 'grossMargin',
        header: 'Gross margin',
        kind: 'money',
        value: (row) => row.grossMargin,
      },
      {
        id: 'marginPct',
        header: 'Margin %',
        kind: 'text',
        align: 'right',
        value: (row) => row.marginPct ?? null,
        cell: (row) => (
          <span className="font-mono tabular-nums">{formatPercent(row.marginPct)}</span>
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

  if (!canViewMargin) return null;

  return (
    <section className="flex flex-col gap-2" data-testid="insights-margin-section">
      <SectionHeader
        title="Margin"
        subtitle={
          data
            ? `${data.closedDays} closed ${data.closedDays === 1 ? 'day' : 'days'}${
                data.draftDays > 0 ? ` · ${data.draftDays} draft` : ''
              } · Owner only`
            : 'Owner only'
        }
      />

      <DataSection
        title="margin"
        query={query}
        isEmpty={isEmpty}
        placeholderHeight={360}
        shape="cards"
        empty={
          <Panel>
            <EmptyState
              title="No margin data in this range"
              description="Close a business day with costed sales to view gross margin, or toggle Include open days to preview open days."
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
                data-testid="margin-draft-notice"
              >
                <StatusChip status="day-draft" size="xs" />
                <span>
                  Includes {data.draftDays} open (draft) business{' '}
                  {data.draftDays === 1 ? 'day' : 'days'} marked with * on the chart — figures may
                  change until closed.
                </span>
              </div>
            )}

            <KpiStrip columns={4} data-testid="insights-margin-kpis">
              <KpiTile
                label="Gross margin"
                value={formatMoney(data.grossMargin, { decimals: 0 })}
                delta={deltaFromPct(data.marginChangePct)}
                hint={data.marginChangePct != null ? 'daily avg vs comparison' : undefined}
              />
              <KpiTile
                label="Margin %"
                value={data.marginPct != null ? formatPercent(data.marginPct) : '—'}
                delta={deltaFromPp(marginPpDelta)}
                hint={marginPpDelta != null ? 'vs comparison' : undefined}
              />
              <KpiTile label="Revenue" value={formatMoney(data.totalRevenue, { decimals: 0 })} />
              <KpiTile label="COGS" value={formatMoney(data.totalCogs, { decimals: 0 })} />
            </KpiStrip>

            <Panel title="Gross margin over time">
              {trendChart.labels.length > 0 ? (
                <TrendChart
                  labels={trendChart.labels}
                  series={trendChart.series}
                  format={formatCompactMoney}
                  height={260}
                  aria-label="Gross margin over time"
                />
              ) : (
                <div className="py-8 text-center text-[13px] text-ink-muted">
                  No daily margin points for this period.
                </div>
              )}
            </Panel>

            <Panel title="Margin by product">
              <InteractiveTable<InsightsMarginProductLine>
                bare
                dense
                title="margin by product"
                columns={columns}
                rows={data.byProduct}
                rowKey={(row, idx) => row.productId ?? `${row.productCode}-${idx}`}
                emptyMessage="No product margin data in this period."
                totalRow={
                  data.byProduct.length > 0
                    ? {
                        label: 'Total',
                        values: {
                          revenue: data.totalRevenue,
                          cogs: data.totalCogs,
                          grossMargin: data.grossMargin,
                        },
                        cells: {
                          marginPct: (
                            <span className="font-mono tabular-nums">
                              {formatPercent(data.marginPct)}
                            </span>
                          ),
                        },
                        texts: {
                          marginPct: formatPercent(data.marginPct),
                        },
                      }
                    : false
                }
              />
            </Panel>
          </div>
        )}
      </DataSection>
    </section>
  );
};
