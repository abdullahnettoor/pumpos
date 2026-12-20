import React, { useMemo } from 'react';
import type { InsightsAgingPoint, InsightsCreditHealth } from '@pump/shared';
import {
  DataSection,
  EmptyState,
  InteractiveTable,
  KpiStrip,
  KpiTile,
  Panel,
  SectionHeader,
  StatusChip,
  type SectionQuery,
  type TableColumn,
} from '../../pump-ds/index.js';
import { TrendChart } from '../../pump-ds/chart/index.js';
import {
  formatCompactMoney,
  formatDayMonth,
  formatMoney,
  formatPercent,
  formatSignedMoney,
} from '../../utils/format.js';
import { deltaFromPct } from './insightsUtils.js';

export interface CreditBlockProps {
  query: SectionQuery & { data?: InsightsCreditHealth };
}

/**
 * Credit & Receivables Insights block (#833):
 * - KPI strip: Credit given (Business Date), Collected (Entry Date),
 *   Net difference (creditGiven − collected), Credit share of sales (%)
 * - Credit given vs collected over time chart (TrendChart)
 * - Receivable aging over time chart (0–30, 31–60, 61–90, 90+ buckets) + table
 *
 * Loads, empties, and fails independently with Retry inside DataSection.
 */
export const CreditBlock: React.FC<CreditBlockProps> = ({ query }) => {
  const data = query.data;

  const isEmpty =
    !!data &&
    data.closedDays === 0 &&
    data.draftDays === 0 &&
    data.creditGiven === 0 &&
    data.collected === 0 &&
    data.agingOverTime.every((point) => point.total === 0);

  const flowChart = useMemo(() => {
    if (!data || data.trend.length === 0) return { labels: [], series: [] };
    return {
      labels: data.trend.map((p) => formatDayMonth(p.date)),
      series: [
        {
          name: 'Credit given (Business Date)',
          values: data.trend.map((p) => p.creditGiven),
          tone: 'info' as const,
        },
        {
          name: 'Collected (Entry Date)',
          values: data.trend.map((p) => p.collected),
          tone: 'brand' as const,
        },
      ],
    };
  }, [data]);

  const agingChart = useMemo(() => {
    if (!data || data.agingOverTime.length === 0) return { labels: [], series: [] };
    return {
      labels: data.agingOverTime.map((p) => formatDayMonth(p.asOf)),
      series: [
        {
          name: '0–30 days',
          values: data.agingOverTime.map((p) => p.bucket0To30),
          tone: 'brand' as const,
        },
        {
          name: '31–60 days',
          values: data.agingOverTime.map((p) => p.bucket31To60),
          tone: 'info' as const,
        },
        {
          name: '61–90 days',
          values: data.agingOverTime.map((p) => p.bucket61To90),
          tone: 'warning' as const,
        },
        {
          name: '90+ days',
          values: data.agingOverTime.map((p) => p.bucket90Plus),
          tone: 'danger' as const,
        },
      ],
    };
  }, [data]);

  const agingColumns = useMemo<TableColumn<InsightsAgingPoint>[]>(
    () => [
      {
        id: 'asOf',
        header: 'As of',
        kind: 'date',
        value: (row) => row.asOf,
        sortable: false,
      },
      {
        id: 'bucket0To30',
        header: '0–30 days',
        kind: 'money',
        value: (row) => row.bucket0To30,
        total: false,
        sortable: false,
      },
      {
        id: 'bucket31To60',
        header: '31–60 days',
        kind: 'money',
        value: (row) => row.bucket31To60,
        total: false,
        sortable: false,
      },
      {
        id: 'bucket61To90',
        header: '61–90 days',
        kind: 'money',
        value: (row) => row.bucket61To90,
        total: false,
        sortable: false,
      },
      {
        id: 'bucket90Plus',
        header: '90+ days',
        kind: 'money',
        value: (row) => row.bucket90Plus,
        total: false,
        sortable: false,
      },
      {
        id: 'total',
        header: 'Total',
        kind: 'money',
        value: (row) => row.total,
        total: false,
        emphasis: true,
        sortable: false,
      },
    ],
    [],
  );

  const creditDelta = deltaFromPct(data?.creditGivenChangePct);
  const collectedDelta = deltaFromPct(data?.collectedChangePct);

  return (
    <section className="flex flex-col gap-2" data-testid="insights-credit-section">
      <SectionHeader
        title="Credit & receivables"
        subtitle="Credit sales by Business Date · collections by Entry Date"
      />

      <DataSection
        title="credit and receivables"
        query={query}
        isEmpty={isEmpty}
        placeholderHeight={360}
        shape="cards"
        empty={
          <Panel>
            <EmptyState
              title="No credit activity in this range"
              description="Credit sales on closed business days and customer collections by entry date appear here."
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
                data-testid="credit-draft-notice"
              >
                <StatusChip status="day-draft" size="xs" />
                <span>
                  Includes {data.draftDays} open (draft) business{' '}
                  {data.draftDays === 1 ? 'day' : 'days'} — credit given and aging figures may
                  change until closed.
                </span>
              </div>
            )}

            <KpiStrip columns={4} data-testid="insights-credit-kpis">
              <KpiTile
                label="Credit given"
                value={formatMoney(data.creditGiven, { decimals: 0 })}
                delta={creditDelta ? { ...creditDelta, neutral: true } : undefined}
                hint={creditDelta ? 'Business Date · daily avg vs comparison' : 'Business Date'}
              />
              <KpiTile
                label="Collected"
                value={formatMoney(data.collected, { decimals: 0 })}
                delta={collectedDelta}
                hint={collectedDelta ? 'Entry Date · vs comparison' : 'Entry Date'}
              />
              <KpiTile
                label="Net difference"
                value={formatSignedMoney(data.receivablesChange, { decimals: 0, plus: true })}
                hint="Credit given − collected (not book movement)"
              />
              <KpiTile
                label="Credit share of sales"
                value={
                  data.creditShareOfSales == null
                    ? '—'
                    : formatPercent(data.creditShareOfSales, { decimals: 1 })
                }
                hint="of total sales"
              />
            </KpiStrip>

            <Panel title="Credit given vs collected">
              {flowChart.labels.length > 0 ? (
                <TrendChart
                  labels={flowChart.labels}
                  series={flowChart.series}
                  format={formatCompactMoney}
                  height={260}
                  aria-label="Credit given vs collected trend"
                />
              ) : (
                <div className="py-8 text-center text-[13px] text-ink-muted">
                  No daily credit or collection entries for this period.
                </div>
              )}
            </Panel>

            <Panel title="Receivable aging over time">
              <div className="flex flex-col gap-4">
                {agingChart.labels.length > 0 ? (
                  <TrendChart
                    labels={agingChart.labels}
                    series={agingChart.series}
                    format={formatCompactMoney}
                    height={260}
                    aria-label="Receivable aging over time"
                  />
                ) : (
                  <div className="py-8 text-center text-[13px] text-ink-muted">
                    No receivable aging checkpoints for this period.
                  </div>
                )}

                <InteractiveTable<InsightsAgingPoint>
                  bare
                  dense
                  title="receivable aging over time"
                  columns={agingColumns}
                  rows={data.agingOverTime}
                  rowKey={(row) => row.asOf}
                  emptyMessage="No receivable aging checkpoints available."
                />
              </div>
            </Panel>
          </div>
        )}
      </DataSection>
    </section>
  );
};
