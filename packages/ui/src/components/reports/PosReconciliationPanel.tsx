import React, { useMemo, useState } from 'react';
import {
  POS_MODES,
  type PosMode,
  type PosReconciliationFilters,
  type PosReconciliationLine,
  type PosReconciliationModeTotal,
  type PosReconciliationReport,
} from '@pump/shared';
import { usePosReconciliationReport } from '../../query/hooks.js';
import {
  Button,
  DataSection,
  EmptyState,
  ExportMenu,
  Icon,
  InteractiveTable,
  KpiStrip,
  KpiTile,
  SectionHeader,
  Select,
  computeRange,
  type DateRange,
  type TableColumn,
} from '../../pump-ds/index.js';
import { ReportRangeBar } from './ReportRangeBar.js';
import { useRunTask } from '../../utils/runTask.js';
import { exportCsv, type CsvColumn } from '../../services/exportCsv.js';
import type { PdfOutput } from '../../services/exportPdf.js';
import {
  generatePosReconciliationPdf,
  posReconciliationFileName,
} from '../../services/reports/posReconciliationPdf.js';
import { formatBusinessDate, formatMoney, formatSignedMoney } from '../../utils/format.js';
import {
  parsePosReconciliationRoute,
  posReconciliationRoute,
  type PosReconciliationRouteFilters,
} from '../../nav-intent/routes.js';
import type { RouteNavigate } from '../../nav-intent/useRoutePath.js';

export interface PosReconciliationPanelProps {
  selectedStation: {
    id: string;
    name?: string;
    settings?: Record<string, unknown>;
  } | null;
  route?: string;
  onRouteChange?: RouteNavigate;
}

interface FilterState {
  settledTo: string;
  mode: PosMode | '';
  terminalId: string;
}

const EMPTY_FILTERS: FilterState = {
  settledTo: '',
  mode: '',
  terminalId: '',
};

function differenceCellContent(mode: PosMode, difference: number | null): React.ReactNode {
  if (difference === null) return <span className="font-mono text-ink-muted">—</span>;
  if (mode === 'Cash') {
    const cls =
      difference < -0.005
        ? 'font-mono font-medium text-danger-fg'
        : difference > 0.005
          ? 'font-mono font-medium text-warning-fg'
          : 'font-mono text-ink-muted';
    return (
      <span className={`block text-right tabular-nums ${cls}`}>
        {formatSignedMoney(difference, { plus: true })}
      </span>
    );
  }
  const cls =
    difference > 0.005 ? 'font-mono font-medium text-danger-fg' : 'font-mono text-ink-muted';
  return <span className={`block text-right tabular-nums ${cls}`}>{formatMoney(difference)}</span>;
}

const MODE_TOTAL_COLUMNS: TableColumn<PosReconciliationModeTotal>[] = [
  { id: 'mode', header: 'Mode', kind: 'text', emphasis: true, value: (m) => m.mode },
  { id: 'settlesInto', header: 'Settles into', kind: 'text', value: (m) => m.settlesInto },
  { id: 'recorded', header: 'Sales recorded', kind: 'money', value: (m) => m.recorded },
  { id: 'declared', header: 'Declared at handover', kind: 'money', value: (m) => m.declared },
  { id: 'settled', header: 'Settled', kind: 'money', value: (m) => m.settled },
  { id: 'charges', header: 'Bank charges', kind: 'money', value: (m) => m.charges },
  {
    id: 'difference',
    header: 'Unsettled / difference',
    kind: 'money',
    value: (m) => m.difference,
    cell: (m) => differenceCellContent(m.mode, m.difference),
  },
];

const DETAIL_COLUMNS: TableColumn<PosReconciliationLine>[] = [
  { id: 'date', header: 'Date', kind: 'date', value: (l) => l.date },
  { id: 'mode', header: 'Mode', kind: 'text', emphasis: true, value: (l) => l.mode },
  {
    id: 'terminal',
    header: 'Terminal / batch ref',
    kind: 'text',
    value: (l) => l.terminal,
    cell: (l) => (
      <span className="flex flex-col leading-tight">
        <span className="text-ink-strong">{l.terminal}</span>
        {l.remark && (
          <span
            className={
              l.status === 'difference'
                ? 'text-[12px] text-danger-fg'
                : l.status === 'pending'
                  ? 'text-[12px] text-warning-fg'
                  : 'text-[12px] text-ink-muted'
            }
          >
            {l.remark}
          </span>
        )}
      </span>
    ),
  },
  { id: 'recorded', header: 'Sales recorded', kind: 'money', value: (l) => l.recorded },
  { id: 'declared', header: 'Declared at handover', kind: 'money', value: (l) => l.declared },
  { id: 'settled', header: 'Settled', kind: 'money', value: (l) => l.settled },
  { id: 'charges', header: 'Bank charges', kind: 'money', value: (l) => l.charges },
  {
    id: 'difference',
    header: 'Unsettled / difference',
    kind: 'money',
    value: (l) => l.difference,
    cell: (l) => differenceCellContent(l.mode, l.difference),
  },
];

const CSV_COLUMNS: CsvColumn<PosReconciliationLine>[] = [
  { header: 'Date', value: (l) => l.date },
  { header: 'Mode', value: (l) => l.mode },
  { header: 'Terminal / batch ref', value: (l) => l.terminal },
  { header: 'Remark', value: (l) => l.remark ?? '' },
  { header: 'Sales recorded', value: (l) => l.recorded },
  { header: 'Declared at handover', value: (l) => l.declared ?? '' },
  { header: 'Settled', value: (l) => l.settled ?? '' },
  { header: 'Bank charges', value: (l) => l.charges ?? '' },
  { header: 'Unsettled / difference', value: (l) => l.difference ?? '' },
];

export const PosReconciliationPanel: React.FC<PosReconciliationPanelProps> = ({
  selectedStation,
  route,
  onRouteChange,
}) => {
  const settings = (selectedStation?.settings ?? {}) as {
    timezone?: string;
    business_day_starts_at?: string;
  };
  const clock = { timeZone: settings.timezone, dayStartsAt: settings.business_day_starts_at };
  const runTask = useRunTask();
  const parsedRoute = useMemo<PosReconciliationRouteFilters | null>(
    () => (route ? parsePosReconciliationRoute(route) : null),
    [route],
  );

  const [range, setRange] = useState<DateRange>(() => {
    if (parsedRoute?.from && parsedRoute?.to) {
      return { from: parsedRoute.from, to: parsedRoute.to, preset: 'custom' };
    }
    return computeRange('this-month', clock);
  });

  const [filters, setFilters] = useState<FilterState>(() => ({
    settledTo: parsedRoute?.settledTo ?? '',
    mode: parsedRoute?.mode ?? '',
    terminalId: parsedRoute?.terminalId ?? '',
  }));

  const syncRoute = (nextRange: DateRange, nextFilters: FilterState) => {
    if (!onRouteChange) return;
    const routeFilters: PosReconciliationFilters & { from?: string; to?: string } = {
      from: nextRange.from,
      to: nextRange.to,
      settledTo: nextFilters.settledTo || undefined,
      mode: nextFilters.mode || undefined,
      terminalId: nextFilters.terminalId || undefined,
    };
    onRouteChange(posReconciliationRoute(routeFilters), { replace: true });
  };

  const updateRange = (nextRange: DateRange) => {
    setRange(nextRange);
    syncRoute(nextRange, filters);
  };

  const updateFilters = (patch: Partial<FilterState>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    syncRoute(range, next);
  };

  const stationId = selectedStation?.id;

  const reportQ = usePosReconciliationReport({
    stationId,
    from: range.from,
    to: range.to,
    settledTo: filters.settledTo || undefined,
    mode: filters.mode || undefined,
    terminalId: filters.terminalId || undefined,
  });

  const report: PosReconciliationReport | undefined = reportQ.data;
  const summary = report?.summary;
  const modeTotals = report?.modeTotals ?? [];
  const lines = report?.lines ?? [];
  const terminals = report?.terminals ?? [];

  const hasActiveFilters = !!filters.settledTo || !!filters.mode || !!filters.terminalId;

  const filterLabels = {
    period: `${formatBusinessDate(range.from)} – ${formatBusinessDate(range.to)}`,
    settledTo: formatBusinessDate(filters.settledTo || report?.settledTo || range.to),
    mode: filters.mode || 'All modes',
    terminal: terminals.find((t) => t.id === filters.terminalId)?.label ?? 'All terminals',
  };

  const handleExportCsv = () => {
    if (!report) return;
    runTask(
      exportCsv(CSV_COLUMNS, lines, posReconciliationFileName(report)),
      'Could not export POS Reconciliation CSV.',
    );
  };

  const handleExportPdf = (output: PdfOutput) => {
    if (!report) return;
    runTask(
      generatePosReconciliationPdf(selectedStation, report, filterLabels, output),
      'Could not generate POS Reconciliation PDF.',
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <ReportRangeBar
        value={range}
        onChange={updateRange}
        clock={clock}
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex h-8 items-center gap-1.5 rounded-button border border-border-strong bg-surface px-2.5 text-[12px] text-ink-muted">
              <span>Settled to</span>
              <input
                type="date"
                aria-label="Settlements up to"
                min={range.from}
                value={filters.settledTo || range.to}
                onChange={(e) => updateFilters({ settledTo: e.target.value })}
                className="bg-transparent font-mono text-[12px] text-ink-strong focus:outline-none"
              />
            </label>
            <Select
              inputSize="sm"
              className="min-w-[140px]"
              aria-label="Mode"
              value={filters.mode}
              onChange={(e) => updateFilters({ mode: e.target.value as PosMode | '' })}
            >
              <option value="">All modes</option>
              {POS_MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>
            <Select
              inputSize="sm"
              className="min-w-[160px]"
              aria-label="Terminal"
              value={filters.terminalId}
              onChange={(e) => updateFilters({ terminalId: e.target.value })}
            >
              <option value="">All terminals</option>
              {terminals.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </Select>
            {hasActiveFilters && (
              <Button variant="ghost" size="sm" onClick={() => updateFilters(EMPTY_FILTERS)}>
                Clear
              </Button>
            )}
          </div>
        }
        exportMenu={
          <ExportMenu
            disabled={!report || lines.length === 0}
            onPdf={() => handleExportPdf('save')}
            onPrint={() => handleExportPdf('print')}
            onCsv={handleExportCsv}
          />
        }
      />

      <DataSection
        title="POS reconciliation summary"
        query={reportQ}
        shape="cards"
        placeholderHeight={90}
      >
        {summary && (
          <KpiStrip columns={4}>
            <KpiTile label="Card + UPI sales" value={formatMoney(summary.cardUpiSales)} />
            <KpiTile label="Settled to bank" value={formatMoney(summary.settledToBank)} />
            <KpiTile label="MDR / bank charges" value={formatMoney(summary.bankCharges)} />
            <KpiTile
              label="Unsettled"
              value={formatMoney(summary.unsettled)}
              hint={summary.unsettled > 0.005 ? 'Pending bank credit' : undefined}
            />
          </KpiStrip>
        )}
      </DataSection>

      <section className="flex flex-col gap-2">
        <SectionHeader title="Totals by mode" />
        <DataSection
          title="Totals by mode"
          query={reportQ}
          placeholderHeight={180}
          flush
          isEmpty={modeTotals.length === 0}
          empty={
            <div className="p-3">
              <EmptyState
                compact
                icon={<Icon name="credit-card" size="md" />}
                title="No POS collections in this period"
                description="Mode totals appear here once shifts are closed."
              />
            </div>
          }
        >
          {summary && (
            <InteractiveTable
              bare
              dense
              columns={MODE_TOTAL_COLUMNS}
              rows={modeTotals}
              rowKey={(m) => m.mode}
              title="totals by mode"
              totalRow={{
                label: 'All modes',
                derive: false,
                values: {
                  recorded: summary.totalRecorded,
                  declared: summary.totalDeclared,
                  settled: summary.totalSettled,
                  charges: summary.totalCharges,
                  difference: summary.totalUnsettled,
                },
              }}
            />
          )}
        </DataSection>
      </section>

      <section className="flex flex-col gap-2">
        <SectionHeader title="By date and mode" />
        <DataSection
          title="By date and mode"
          query={reportQ}
          placeholderHeight={200}
          flush
          isEmpty={lines.length === 0}
          empty={
            <div className="p-3">
              <EmptyState
                compact
                icon={<Icon name="credit-card" size="md" />}
                title="No POS collections match the filters"
                description="Try another period, mode, or terminal."
              />
            </div>
          }
        >
          <InteractiveTable
            bare
            dense
            columns={DETAIL_COLUMNS}
            rows={lines}
            rowKey={(l, idx) => `${l.date}:${l.mode}:${l.terminalId ?? idx}`}
            title="by date and mode"
          />
        </DataSection>
      </section>
    </div>
  );
};
