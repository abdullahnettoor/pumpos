import React, { useMemo } from 'react';
import type {
  InsightsAttendantVariance,
  InsightsSales,
  InsightsShiftTemplate,
  InsightsStockLoss,
} from '@pump/shared';
import {
  DataSection,
  EmptyState,
  InteractiveTable,
  Panel,
  SectionHeader,
  StatusChip,
  VarianceChip,
  type SectionQuery,
  type TableColumn,
} from '../../pump-ds/index.js';
import { TrendChart } from '../../pump-ds/chart/index.js';
import { formatPercent, formatQuantity, formatSignedMoney } from '../../utils/format.js';
import { formatStockVariance, formatVariance } from '../../utils/variance.js';

export interface VarianceLossBlockProps {
  shiftTemplateQuery: SectionQuery & { data?: InsightsSales };
  attendantQuery: SectionQuery & { data?: InsightsAttendantVariance[] };
  stockLossQuery: SectionQuery & { data?: InsightsStockLoss[] };
  /** Strict UI gate matching `reports.attendant`. When false, hidden with zero requests. */
  canViewAttendant: boolean;
  /** Whether the active filter includes open (draft) business days. */
  includeDrafts?: boolean;
  /** Count of open (draft) business days included in the range. */
  draftDays?: number;
}

/**
 * Variance & Loss Insights block (#833):
 * - Cash variance by shift template (from sales range query)
 * - Cash variance by attendant (strictly gated on `reports.attendant`)
 * - Stock loss by tank (bar chart via TrendChart + tolerance & cost table)
 *
 * Each sub-block loads, empties, and fails independently with Retry.
 */
export const VarianceLossBlock: React.FC<VarianceLossBlockProps> = ({
  shiftTemplateQuery,
  attendantQuery,
  stockLossQuery,
  canViewAttendant,
  includeDrafts = false,
  draftDays,
}) => {
  const resolvedDraftDays = draftDays ?? shiftTemplateQuery.data?.draftDays ?? 0;
  const showDraftNotice = resolvedDraftDays > 0 || (includeDrafts && draftDays === undefined);
  const shiftTemplates = useMemo(
    () => shiftTemplateQuery.data?.shiftTemplates ?? [],
    [shiftTemplateQuery.data?.shiftTemplates],
  );
  const attendants = useMemo(() => attendantQuery.data ?? [], [attendantQuery.data]);
  const stockLossRows = useMemo(() => stockLossQuery.data ?? [], [stockLossQuery.data]);

  const shiftTemplateColumns = useMemo<TableColumn<InsightsShiftTemplate>[]>(
    () => [
      {
        id: 'name',
        header: 'Shift template',
        kind: 'text',
        value: (row) => row.name,
      },
      {
        id: 'shifts',
        header: 'Shifts',
        kind: 'text',
        align: 'right',
        value: (row) => row.shifts,
        cell: (row) => <span className="font-mono tabular-nums">{row.shifts}</span>,
      },
      {
        id: 'avgSales',
        header: 'Avg sales',
        kind: 'money',
        value: (row) => row.avgSales,
        total: false,
      },
      {
        id: 'avgVolume',
        header: 'Avg volume',
        kind: 'qty',
        unit: 'L',
        value: (row) => row.avgVolume,
        total: false,
      },
      {
        id: 'avgCashVariance',
        header: 'Avg cash variance',
        kind: 'text',
        align: 'right',
        value: (row) => row.avgCashVariance,
        cell: (row) => <VarianceChip amount={row.avgCashVariance} kind="cash" size="sm" />,
        text: (row) => formatVariance(row.avgCashVariance, 'cash').text,
      },
    ],
    [],
  );

  const attendantColumns = useMemo<TableColumn<InsightsAttendantVariance>[]>(
    () => [
      {
        id: 'name',
        header: 'Attendant',
        kind: 'text',
        value: (row) => row.name,
      },
      {
        id: 'shifts',
        header: 'Shifts',
        kind: 'text',
        align: 'right',
        value: (row) => row.shifts,
        cell: (row) => <span className="font-mono tabular-nums">{row.shifts}</span>,
      },
      {
        id: 'shortShifts',
        header: 'Short shifts',
        kind: 'text',
        align: 'right',
        value: (row) => row.shortShifts,
        cell: (row) => <span className="font-mono tabular-nums">{row.shortShifts}</span>,
      },
      {
        id: 'overShifts',
        header: 'Over shifts',
        kind: 'text',
        align: 'right',
        value: (row) => row.overShifts,
        cell: (row) => <span className="font-mono tabular-nums">{row.overShifts}</span>,
      },
      {
        id: 'netVariance',
        header: 'Net variance',
        kind: 'text',
        align: 'right',
        value: (row) => row.netVariance,
        cell: (row) => <VarianceChip amount={row.netVariance} kind="cash" size="sm" />,
        text: (row) => formatVariance(row.netVariance, 'cash').text,
      },
    ],
    [],
  );

  const stockLossColumns = useMemo<TableColumn<InsightsStockLoss>[]>(
    () => [
      {
        id: 'tank',
        header: 'Tank',
        kind: 'text',
        value: (row) => row.tankName,
        cell: (row) => (
          <div className="min-w-0">
            <div className="truncate text-ink-strong">{row.tankName}</div>
            <div className="truncate text-[12px] text-ink-muted">
              Limit ±{formatPercent(row.tolerancePct, { decimals: 2 })}
            </div>
          </div>
        ),
      },
      {
        id: 'product',
        header: 'Product',
        kind: 'text',
        value: (row) => row.productCode,
      },
      {
        id: 'dips',
        header: 'Dips',
        kind: 'text',
        align: 'right',
        value: (row) => row.dips,
        cell: (row) => <span className="font-mono tabular-nums">{row.dips}</span>,
      },
      {
        id: 'varianceLitres',
        header: 'Variance (L)',
        kind: 'text',
        align: 'right',
        value: (row) => row.varianceLitres,
        cell: (row) => (
          <span className="font-mono tabular-nums">
            {formatStockVariance(row.varianceLitres, 'L')}
          </span>
        ),
        text: (row) => formatStockVariance(row.varianceLitres, 'L'),
      },
      {
        id: 'pctOfSold',
        header: '% of sold',
        kind: 'text',
        align: 'right',
        value: (row) => row.pctOfSold ?? null,
        cell: (row) => (
          <span className="font-mono tabular-nums">
            {row.pctOfSold == null
              ? '—'
              : formatPercent(row.pctOfSold, { decimals: 2, plus: row.pctOfSold > 0 })}
          </span>
        ),
        text: (row) =>
          row.pctOfSold == null
            ? '—'
            : formatPercent(row.pctOfSold, { decimals: 2, plus: row.pctOfSold > 0 }),
      },
      {
        id: 'valueAtCost',
        header: 'Value at cost',
        kind: 'text',
        align: 'right',
        value: (row) => row.valueAtCost ?? null,
        cell: (row) => (
          <span className="font-mono tabular-nums">
            {row.valueAtCost == null ? '—' : formatSignedMoney(row.valueAtCost)}
          </span>
        ),
        text: (row) => (row.valueAtCost == null ? '—' : formatSignedMoney(row.valueAtCost)),
      },
      {
        id: 'tolerance',
        header: 'Status',
        kind: 'text',
        value: (row) => (row.withinTolerance ? 'Within tolerance' : 'Outside tolerance'),
        cell: (row) =>
          row.withinTolerance ? (
            <StatusChip status="within-tolerance" size="xs" />
          ) : (
            <StatusChip status="variance" label="Outside tolerance" size="xs" />
          ),
      },
    ],
    [],
  );

  const stockChart = useMemo(
    () => ({
      labels: stockLossRows.map((row) => row.tankName),
      series: [
        {
          name: 'Variance (L)',
          values: stockLossRows.map((row) => row.varianceLitres),
          tone: 'info' as const,
        },
      ],
    }),
    [stockLossRows],
  );

  return (
    <section className="flex flex-col gap-4" data-testid="insights-variance-loss-section">
      <SectionHeader
        title="Variance & loss"
        subtitle="Cash drawer variance and tank dip stock loss"
      />

      {showDraftNotice && (
        <div
          className="flex flex-wrap items-center gap-2 rounded-card border border-border-soft bg-warning-bg px-3 py-2 text-[12px] text-warning-fg"
          role="status"
          data-testid="variance-loss-draft-notice"
        >
          <StatusChip status="day-draft" size="xs" />
          <span>
            {resolvedDraftDays > 0
              ? `Includes ${resolvedDraftDays} open (draft) business ${
                  resolvedDraftDays === 1 ? 'day' : 'days'
                } — variance and stock loss figures may change until closed.`
              : 'Open (draft) business days are included — variance and stock loss figures may change until closed.'}
          </span>
        </div>
      )}

      {/* Sub-block 1: Cash variance by shift template */}
      <div className="flex flex-col gap-2" data-testid="insights-shift-template-variance-section">
        <DataSection
          title="shift template variance"
          query={shiftTemplateQuery}
          isEmpty={!!shiftTemplateQuery.data && shiftTemplates.length === 0}
          placeholderHeight={180}
          shape="cards"
          empty={
            <Panel title="Cash variance by shift template">
              <EmptyState
                title="No closed shifts in this range"
                description="Close shifts to compare average sales, volume, and office cash variance by template."
              />
            </Panel>
          }
        >
          <Panel title="Cash variance by shift template" flush>
            <InteractiveTable<InsightsShiftTemplate>
              bare
              dense
              title="cash variance by shift template"
              columns={shiftTemplateColumns}
              rows={shiftTemplates}
              rowKey={(row, idx) => row.templateId ?? `untemplated-${idx}`}
              emptyMessage="No shift template variance recorded in this period."
            />
          </Panel>
        </DataSection>
      </div>

      {/* Sub-block 2: Cash variance by attendant (strictly gated on reports.attendant) */}
      {canViewAttendant && (
        <div className="flex flex-col gap-2" data-testid="insights-attendant-variance-section">
          <DataSection
            title="attendant variance"
            query={attendantQuery}
            enabled={canViewAttendant}
            isEmpty={!!attendantQuery.data && attendants.length === 0}
            placeholderHeight={180}
            shape="cards"
            empty={
              <Panel title="Cash variance by attendant">
                <EmptyState
                  title="No attendant handovers in this range"
                  description="Handed-over drawers from closed shifts appear here with short/over counts and net variance."
                />
              </Panel>
            }
          >
            <Panel title="Cash variance by attendant" flush>
              <InteractiveTable<InsightsAttendantVariance>
                bare
                dense
                title="cash variance by attendant"
                columns={attendantColumns}
                rows={attendants}
                rowKey={(row) => row.attendantId}
                emptyMessage="No attendant variance recorded in this period."
              />
            </Panel>
          </DataSection>
        </div>
      )}

      {/* Sub-block 3: Stock loss by tank */}
      <div className="flex flex-col gap-2" data-testid="insights-stock-loss-section">
        <DataSection
          title="stock loss by tank"
          query={stockLossQuery}
          isEmpty={!!stockLossQuery.data && stockLossRows.length === 0}
          placeholderHeight={300}
          shape="cards"
          empty={
            <Panel title="Stock loss by tank">
              <EmptyState
                title="No active tanks in this range"
                description="Add tanks and record tank dips to track dip variance and tolerance across closed days."
              />
            </Panel>
          }
        >
          <Panel title="Stock loss by tank">
            <div className="flex flex-col gap-4">
              {stockChart.labels.length > 0 && (
                <TrendChart
                  labels={stockChart.labels}
                  series={stockChart.series}
                  format={(n) => formatQuantity(n, 'L')}
                  defaultChartType="bar"
                  height={240}
                  aria-label="Stock variance by tank"
                />
              )}
              <InteractiveTable<InsightsStockLoss>
                bare
                dense
                title="stock loss by tank"
                columns={stockLossColumns}
                rows={stockLossRows}
                rowKey={(row) => row.tankId}
                emptyMessage="No tank dip variance recorded in this period."
              />
            </div>
          </Panel>
        </DataSection>
      </div>
    </section>
  );
};
