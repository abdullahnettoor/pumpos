import React, { useMemo } from 'react';
import {
  HEAD_NATURE_LABEL,
  can,
  type InsightsExpenseCategoryLine,
  type InsightsExpenses,
  type InsightsRangeFilter,
} from '@pump/shared';
import { principalFor } from '../../access/effectivePrincipal.js';
import { useInsightsExpensesRange } from '../../query/hooks.js';
import {
  DataSection,
  Delta,
  EmptyState,
  InteractiveTable,
  KpiStrip,
  KpiTile,
  Panel,
  SectionHeader,
  type DeltaDirection,
  type TableColumn,
} from '../../pump-ds/index.js';
import { TrendChart, type TrendSeries } from '../../pump-ds/chart/index.js';
import {
  formatCompactMoney,
  formatDayMonth,
  formatMoney,
  formatNumber,
  formatPercent,
} from '../../utils/format.js';
import { deltaFromPct } from './insightsUtils.js';

export type ExpensesBlockRole = 'Owner' | 'Manager' | 'Accountant' | 'Staff' | 'Attendant';

export interface ExpensesBlockProps {
  stationId: string | null;
  filter: InsightsRangeFilter;
  userRole?: ExpensesBlockRole;
  enabled?: boolean;
}

function deltaFromPp(
  pp: number | null | undefined,
): { value: string; direction: DeltaDirection } | undefined {
  if (pp == null || !Number.isFinite(pp)) return undefined;
  const direction: DeltaDirection = Math.abs(pp) < 0.05 ? 'flat' : pp > 0 ? 'up' : 'down';
  return {
    value: `${formatNumber(pp, { decimals: 1, plus: direction === 'up' })} pp`,
    direction,
  };
}

function buildExpensesTrendChart(data: InsightsExpenses): {
  labels: string[];
  series: TrendSeries[];
} {
  const len = Math.max(data.trend.length, data.previousTrend.length);
  const labels: string[] = [];
  const current: number[] = [];
  const previous: number[] = [];

  for (let i = 0; i < len; i++) {
    const cur = data.trend[i];
    const prev = data.previousTrend[i];
    labels.push(cur ? formatDayMonth(cur.date) : `Day ${i + 1}`);
    current.push(cur?.total ?? 0);
    previous.push(prev?.total ?? 0);
  }

  return {
    labels,
    series: [
      { name: 'Current period', values: current, tone: 'brand' },
      { name: 'Comparison period', values: previous, tone: 'muted', dashed: true },
    ],
  };
}

function buildCategoryChart(rows: readonly InsightsExpenseCategoryLine[]): {
  labels: string[];
  series: TrendSeries[];
} {
  const top = rows.slice(0, 8);
  return {
    labels: top.map((c) => c.categoryName),
    series: [
      { name: 'Current period', values: top.map((c) => c.total), tone: 'brand' },
      {
        name: 'Comparison period',
        values: top.map((c) => c.previousTotal),
        tone: 'muted',
        dashed: true,
      },
    ],
  };
}

/**
 * Expenses Insights block (#834):
 * - Visible to Reports roles (`reports.view`)
 * - Total expenses, Expense ratio (`expenses ÷ sales`), closed-day sales basis
 * - Notes Entry Date anchoring (expenses) vs Business Date (sales ratio)
 * - Expenses over time chart (`TrendChart`, current vs comparison)
 * - Expenses by category bar chart + `InteractiveTable`
 */
export const ExpensesBlock: React.FC<ExpensesBlockProps> = ({
  stationId,
  filter,
  userRole,
  enabled = true,
}) => {
  const canViewReports = userRole ? can(principalFor(userRole), 'reports.view') : true;
  const query = useInsightsExpensesRange(stationId, filter, {
    enabled: enabled && canViewReports && !!stationId,
  });

  const data = query.data;

  const isEmpty =
    !!data &&
    data.totalExpenses === 0 &&
    data.previousTotalExpenses === 0 &&
    data.byCategory.length === 0 &&
    data.trend.every((d) => d.total === 0);

  const trendChart = useMemo(
    () => (data ? buildExpensesTrendChart(data) : { labels: [], series: [] }),
    [data],
  );

  const categoryChart = useMemo(
    () => (data ? buildCategoryChart(data.byCategory) : { labels: [], series: [] }),
    [data],
  );

  const totalDelta = deltaFromPct(data?.changePct);
  const ratioDelta = deltaFromPp(data?.expenseRatioDelta);

  const columns = useMemo<TableColumn<InsightsExpenseCategoryLine>[]>(
    () => [
      {
        id: 'categoryName',
        header: 'Category',
        kind: 'text',
        value: (row) => row.categoryName,
      },
      {
        id: 'kind',
        header: 'Type',
        kind: 'text',
        value: (row) => HEAD_NATURE_LABEL[row.kind] ?? row.kind,
      },
      {
        id: 'total',
        header: 'Total',
        kind: 'money',
        value: (row) => row.total,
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
          return d ? <Delta value={d.value} direction={d.direction} invert size="xs" /> : '—';
        },
      },
    ],
    [],
  );

  if (!canViewReports) return null;

  return (
    <section className="flex flex-col gap-2" data-testid="insights-expenses-section">
      <SectionHeader
        title="Expenses"
        subtitle="By category (Entry Date) · ratio vs closed-day sales (Business Date)"
      />

      <DataSection
        title="expenses"
        query={query}
        isEmpty={isEmpty}
        placeholderHeight={360}
        shape="cards"
        empty={
          <Panel>
            <EmptyState
              title="No expenses in this range"
              description="Record expenses to analyse spending by category and expense ratio over this period."
            />
          </Panel>
        }
      >
        {data && (
          <div className="flex flex-col gap-3">
            <div
              className="rounded-card border border-border-soft bg-surface-alt px-3 py-2 text-[12px] text-ink-muted"
              data-testid="expenses-anchor-note"
            >
              Expenses are anchored by Entry Date (office records). The expense ratio divides by
              closed-day sales anchored by Business Date.
            </div>

            <KpiStrip columns={3} data-testid="insights-expenses-kpis">
              <KpiTile
                label="Total expenses"
                value={formatMoney(data.totalExpenses, { decimals: 0 })}
                delta={totalDelta ? { ...totalDelta, invert: true } : undefined}
                hint={data.changePct != null ? 'vs comparison' : undefined}
              />
              <KpiTile
                label="Expense ratio"
                value={data.expenseRatio != null ? formatPercent(data.expenseRatio) : '—'}
                delta={ratioDelta ? { ...ratioDelta, invert: true } : undefined}
                hint={data.expenseRatioDelta != null ? 'vs comparison' : 'expenses ÷ sales'}
              />
              <KpiTile
                label="Closed-day sales basis"
                value={formatMoney(data.totalSales, { decimals: 0 })}
                hint={
                  data.closedDays > 0
                    ? `${data.closedDays} closed ${data.closedDays === 1 ? 'day' : 'days'}`
                    : 'No closed days'
                }
              />
            </KpiStrip>

            <Panel title="Expenses over time">
              {trendChart.labels.length > 0 ? (
                <TrendChart
                  labels={trendChart.labels}
                  series={trendChart.series}
                  format={formatCompactMoney}
                  height={260}
                  aria-label="Expenses over time"
                />
              ) : (
                <div className="py-8 text-center text-[13px] text-ink-muted">
                  No daily expense points for this period.
                </div>
              )}
            </Panel>

            <Panel title="Expenses by category">
              <div className="flex flex-col gap-4">
                {categoryChart.labels.length > 0 && (
                  <TrendChart
                    labels={categoryChart.labels}
                    series={categoryChart.series}
                    format={formatCompactMoney}
                    defaultChartType="bar"
                    height={240}
                    aria-label="Expenses by category"
                  />
                )}

                <InteractiveTable<InsightsExpenseCategoryLine>
                  bare
                  dense
                  title="expenses by category"
                  columns={columns}
                  rows={data.byCategory}
                  rowKey={(row, idx) => row.categoryId ?? `${row.categoryName}-${idx}`}
                  emptyMessage="No expenses by category in this period."
                  totalRow={
                    data.byCategory.length > 0
                      ? { label: 'Total', values: { total: data.totalExpenses } }
                      : false
                  }
                />
              </div>
            </Panel>
          </div>
        )}
      </DataSection>
    </section>
  );
};
