import React, { useMemo, useState } from 'react';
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
  SegmentedControl,
  StatusChip,
  type TableColumn,
} from '../../pump-ds/index.js';
import { TrendChart, type TrendSeries, type TrendTone } from '../../pump-ds/chart/index.js';
import {
  formatCompactMoney,
  formatDayMonth,
  formatMoney,
  formatPercent,
} from '../../utils/format.js';
import { buildAlignedTrendChart, deltaFromPct, deltaFromPp } from './insightsUtils.js';

export type ExpensesBlockRole = 'Owner' | 'Manager' | 'Accountant' | 'Staff' | 'Attendant';

export interface ExpensesBlockProps {
  stationId: string | null;
  filter: InsightsRangeFilter;
  userRole?: ExpensesBlockRole;
  enabled?: boolean;
}

type ExpenseTrendMode = 'category' | 'total';

const TREND_MODE_OPTIONS = [
  { value: 'category', label: 'By category' },
  { value: 'total', label: 'Total vs comparison' },
] as const;

const EXPENSE_CATEGORY_TONES: readonly TrendTone[] = [
  'brand',
  'info',
  'warning',
  'success',
  'danger',
];

function buildExpensesByCategoryTrendChart(data: InsightsExpenses): {
  labels: string[];
  series: TrendSeries[];
} {
  const topCategories = data.byCategory.slice(0, 5);
  return {
    labels: data.trend.map((d) => formatDayMonth(d.date)),
    series: topCategories.map((cat, idx) => {
      const catKey = cat.categoryId ?? cat.categoryName;
      return {
        name: cat.categoryName,
        values: data.trend.map((d) => d.byCategory[catKey] ?? 0),
        tone: EXPENSE_CATEGORY_TONES[idx % EXPENSE_CATEGORY_TONES.length],
      };
    }),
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
  const [trendMode, setTrendMode] = useState<ExpenseTrendMode>('category');
  const canViewReports = userRole ? can(principalFor(userRole), 'reports.view') : true;
  const query = useInsightsExpensesRange(stationId, filter, {
    enabled: enabled && canViewReports && !!stationId,
  });

  const data = query.data;
  const hasCategories = !!data && data.byCategory.length > 0;
  const activeTrendMode: ExpenseTrendMode =
    trendMode === 'category' && hasCategories ? 'category' : 'total';

  const isEmpty =
    !!data &&
    data.totalExpenses === 0 &&
    data.previousTotalExpenses === 0 &&
    data.byCategory.length === 0 &&
    data.trend.every((d) => d.total === 0);

  const trendChart = useMemo(() => {
    if (!data) return { labels: [], series: [] };
    if (activeTrendMode === 'category') {
      return buildExpensesByCategoryTrendChart(data);
    }
    return buildAlignedTrendChart(
      data.trend,
      data.previousTrend,
      (cur) => cur.total,
      (prev) => prev.total,
    );
  }, [data, activeTrendMode]);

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
            {data.draftDays > 0 && (
              <div
                className="flex flex-wrap items-center gap-2 rounded-card border border-border-soft bg-warning-bg px-3 py-2 text-[12px] text-warning-fg"
                role="status"
                data-testid="expenses-draft-notice"
              >
                <StatusChip status="day-draft" size="xs" />
                <span>
                  Sales basis includes {data.draftDays} open (draft) business{' '}
                  {data.draftDays === 1 ? 'day' : 'days'} — expense ratio may change until closed.
                </span>
              </div>
            )}

            <div
              className="rounded-card border border-border-soft bg-surface-alt px-3 py-2 text-[12px] text-ink-muted"
              data-testid="expenses-anchor-note"
            >
              Expenses are anchored by Entry Date (office records). The expense ratio divides by{' '}
              {data.draftDays > 0 ? 'sales (incl. open days)' : 'closed-day sales'} anchored by
              Business Date.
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
                label={
                  data.draftDays > 0 ? 'Sales basis (incl. open days)' : 'Closed-day sales basis'
                }
                value={formatMoney(data.totalSales, { decimals: 0 })}
                hint={
                  data.draftDays > 0
                    ? `${data.closedDays} closed · ${data.draftDays} draft`
                    : data.closedDays > 0
                      ? `${data.closedDays} closed ${data.closedDays === 1 ? 'day' : 'days'}`
                      : 'No closed days'
                }
              />
            </KpiStrip>

            <Panel
              title="Expenses over time"
              action={
                hasCategories ? (
                  <SegmentedControl
                    aria-label="Expenses trend view"
                    options={TREND_MODE_OPTIONS}
                    value={activeTrendMode}
                    onChange={setTrendMode}
                  />
                ) : undefined
              }
            >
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
