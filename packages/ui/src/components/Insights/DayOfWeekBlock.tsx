import React, { useMemo, useState } from 'react';
import type { InsightsDayOfWeekLine, InsightsSales } from '@pump/shared';
import {
  DataSection,
  Delta,
  EmptyState,
  InteractiveTable,
  Panel,
  SectionHeader,
  SegmentedControl,
  type SectionQuery,
  type TableColumn,
} from '../../pump-ds/index.js';
import { TrendChart } from '../../pump-ds/chart/index.js';
import { formatCompactMoney, formatQuantity } from '../../utils/format.js';
import {
  buildDayOfWeekChart,
  deltaFromPct,
  type InsightsFilterSelection,
  type InsightsMetric,
} from './insightsUtils.js';

export interface DayOfWeekBlockProps {
  query: SectionQuery & { data?: InsightsSales };
  filter: InsightsFilterSelection;
}

const METRIC_OPTIONS = [
  { value: 'sales', label: 'Sales (₹)' },
  { value: 'volume', label: 'Volume (L)' },
] as const;

/**
 * Day of Week Insights block (#832):
 * Mon–Sun grouped bar chart comparing current period vs comparison period averages,
 * plus a concise table. Responds to the toolbar's product/category filter and
 * loads/fails independently with Retry.
 */
export const DayOfWeekBlock: React.FC<DayOfWeekBlockProps> = ({ query, filter }) => {
  const [metric, setMetric] = useState<InsightsMetric>('sales');
  const rows = useMemo(() => query.data?.dayOfWeek ?? [], [query.data?.dayOfWeek]);
  const isEmpty = !!query.data && rows.every((r) => r.days === 0 && r.previousDays === 0);

  const chart = useMemo(() => buildDayOfWeekChart(rows, metric), [rows, metric]);

  const columns = useMemo<TableColumn<InsightsDayOfWeekLine>[]>(
    () => [
      {
        id: 'day',
        header: 'Day',
        kind: 'text',
        value: (row) => row.label,
        sortable: false,
      },
      {
        id: 'avgSales',
        header: 'Avg sales',
        kind: 'money',
        value: (row) => row.avgSales,
        total: false,
        sortable: false,
      },
      {
        id: 'previousAvgSales',
        header: 'Prev avg sales',
        kind: 'money',
        value: (row) => row.previousAvgSales,
        total: false,
        sortable: false,
      },
      {
        id: 'avgVolume',
        header: 'Avg volume',
        kind: 'qty',
        unit: 'L',
        value: (row) => row.avgVolume,
        total: false,
        sortable: false,
      },
      {
        id: 'days',
        header: 'Days',
        kind: 'text',
        align: 'right',
        value: (row) => row.days,
        cell: (row) => <span className="font-mono tabular-nums">{row.days}</span>,
        sortable: false,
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
        sortable: false,
      },
    ],
    [],
  );

  const formatMetric =
    metric === 'sales' ? formatCompactMoney : (n: number) => formatQuantity(n, 'L');

  return (
    <section className="flex flex-col gap-2" data-testid="insights-dow-section">
      <SectionHeader
        title="Day of week"
        subtitle={
          filter.label ? `Average per weekday · ${filter.label}` : 'Average per weekday (Mon–Sun)'
        }
      />

      <DataSection
        title="day-of-week sales"
        query={query}
        isEmpty={isEmpty}
        placeholderHeight={280}
        shape="cards"
        empty={
          <Panel>
            <EmptyState
              title="No weekday data in this range"
              description="Choose a wider period or include open days to compare Mon–Sun patterns."
            />
          </Panel>
        }
      >
        <Panel
          title="Average by day of week"
          action={
            <SegmentedControl
              aria-label="Day of week metric"
              options={METRIC_OPTIONS}
              value={metric}
              onChange={setMetric}
            />
          }
        >
          <div className="flex flex-col gap-4">
            <TrendChart
              labels={chart.labels}
              series={chart.series}
              format={formatMetric}
              defaultChartType="bar"
              height={260}
              aria-label="Day of week comparison"
            />
            <InteractiveTable<InsightsDayOfWeekLine>
              bare
              dense
              title="day of week breakdown"
              columns={columns}
              rows={rows}
              rowKey={(row) => String(row.weekday)}
              emptyMessage="No weekday breakdown available."
            />
          </div>
        </Panel>
      </DataSection>
    </section>
  );
};
