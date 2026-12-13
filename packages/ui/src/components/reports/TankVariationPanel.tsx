import React, { Suspense, lazy, useMemo, useState } from 'react';

const VarianceChart = lazy(() =>
  import('../../pump-ds/chart/VarianceChart.js').then((module) => ({
    default: module.VarianceChart,
  })),
);
import {
  formatCalendarDate,
  type StockRemark,
  type TankVariationDayRow,
  type TankVariationReport,
  type TankVariationTankSummary,
} from '@pump/shared';
import { useTankVariationReport, useTanks } from '../../query/hooks.js';
import {
  Button,
  Chip,
  DataSection,
  EmptyState,
  ExportMenu,
  Icon,
  InteractiveTable,
  KpiStrip,
  KpiTile,
  Panel,
  SectionHeader,
  Select,
  StatusChip,
  computeRange,
  type ChipTone,
  type DateRange,
  type TableColumn,
} from '../../pump-ds/index.js';
import { InfoTip } from '../primitives/InfoTip.js';
import { ReportRangeBar } from './ReportRangeBar.js';
import { useRunTask } from '../../utils/runTask.js';
import { exportCsv, type CsvColumn } from '../../services/exportCsv.js';
import type { PdfOutput } from '../../services/exportPdf.js';
import {
  generateTankVariationPdf,
  tankVariationFileName,
} from '../../services/reports/tankVariationPdf.js';
import {
  formatBusinessDate,
  formatNumber,
  formatPercent,
  formatQuantity,
  formatMoney,
} from '../../utils/format.js';
import {
  parseTankVariationRoute,
  tankVariationRoute,
  type TankVariationRouteFilters,
} from '../../nav-intent/routes.js';
import type { RouteNavigate } from '../../nav-intent/useRoutePath.js';

export interface TankVariationPanelProps {
  selectedStation: {
    id: string;
    name?: string;
    settings?: Record<string, unknown>;
  } | null;
  route?: string;
  onRouteChange?: RouteNavigate;
}

interface FilterState {
  tankId: string;
  productId: string;
}

const EMPTY_FILTERS: FilterState = {
  tankId: '',
  productId: '',
};

const REMARK_TONE: Record<StockRemark, ChipTone> = {
  Loss: 'danger',
  Excess: 'success',
  'Evaporation Loss': 'warning',
  OK: 'success',
};

function fmtVarPct(variancePct: number | null, varianceL: number | null): string {
  if (varianceL === null) return '—';
  if (variancePct === null) return '∞';
  return formatPercent(variancePct, { decimals: 2, plus: true });
}

function fmtLitres(n: number | null, plus = false): string {
  if (n === null) return '—';
  return formatNumber(n, { decimals: 2, plus });
}

const SUMMARY_COLUMNS: TableColumn<TankVariationTankSummary>[] = [
  { id: 'tank', header: 'Tank', kind: 'text', value: (t) => t.tankName },
  { id: 'fuel', header: 'Fuel', kind: 'text', value: (t) => t.productCode },
  {
    id: 'opening',
    header: 'Opening (L)',
    kind: 'qty',
    decimals: 2,
    value: (t) => t.opening,
  },
  {
    id: 'receipts',
    header: 'Receipts (L)',
    kind: 'qty',
    decimals: 2,
    value: (t) => t.receipts,
  },
  {
    id: 'sales',
    header: 'Sales (L)',
    kind: 'qty',
    decimals: 2,
    value: (t) => t.sales,
  },
  {
    id: 'bookClosing',
    header: 'Book closing (L)',
    kind: 'qty',
    decimals: 2,
    value: (t) => t.bookClosing,
  },
  {
    id: 'dipClosing',
    header: 'Dip closing (L)',
    kind: 'qty',
    decimals: 2,
    value: (t) => t.dipClosing,
  },
  {
    id: 'gainL',
    header: 'Gain (L)',
    kind: 'qty',
    decimals: 2,
    value: (t) => t.gainL,
    cell: (t) => (
      <span className="block text-right font-mono tabular-nums text-success-fg">
        {fmtLitres(t.gainL, true)}
      </span>
    ),
  },
  {
    id: 'lossL',
    header: 'Loss (L)',
    kind: 'qty',
    decimals: 2,
    value: (t) => t.lossL,
    cell: (t) => (
      <span className="block text-right font-mono tabular-nums text-danger-fg">
        {fmtLitres(t.lossL)}
      </span>
    ),
  },
  {
    id: 'netL',
    header: 'Net var. (L)',
    kind: 'qty',
    decimals: 2,
    value: (t) => t.netL,
    cell: (t) => (
      <span
        className={`block text-right font-mono tabular-nums ${t.netL < 0 ? 'text-danger-fg' : t.netL > 0 ? 'text-success-fg' : ''}`}
      >
        {fmtLitres(t.netL, true)}
      </span>
    ),
  },
  {
    id: 'variancePct',
    header: '% of sales',
    kind: 'text',
    align: 'right',
    value: (t) => fmtVarPct(t.variancePct, t.netL),
    cell: (t) => (
      <span className="block text-right font-mono tabular-nums">
        {fmtVarPct(t.variancePct, t.netL)}
      </span>
    ),
  },
  {
    id: 'costPrice',
    header: 'Cost (₹/L)',
    kind: 'money',
    total: false,
    value: (t) => t.costPrice,
  },
  {
    id: 'netValue',
    header: 'Net var. (₹)',
    kind: 'money',
    value: (t) => t.netValue,
  },
  {
    id: 'daysOver',
    header: 'Days over',
    kind: 'text',
    align: 'right',
    value: (t) => t.daysOver,
    text: (t) => String(t.daysOver),
    cell: (t) => (
      <span
        className={`block text-right font-mono tabular-nums ${t.daysOver > 0 ? 'text-danger-fg' : 'text-ink-muted'}`}
      >
        {t.daysOver}
      </span>
    ),
  },
];

const REGISTER_COLUMNS: TableColumn<TankVariationDayRow>[] = [
  {
    id: 'date',
    header: 'Date',
    kind: 'date',
    value: (d) => d.date,
    cell: (d) => (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <span>{formatCalendarDate(d.date, { year: 'none' })}</span>
        {d.isPreview ? <StatusChip status="shift-live" label="Preview" size="md" /> : null}
      </span>
    ),
  },
  { id: 'tank', header: 'Tank', kind: 'text', value: (d) => d.tankName },
  { id: 'fuel', header: 'Fuel', kind: 'text', value: (d) => d.productCode },
  {
    id: 'openingBook',
    header: 'Opening (L)',
    kind: 'qty',
    decimals: 2,
    value: (d) => d.openingBook,
  },
  {
    id: 'receipts',
    header: 'Receipts (L)',
    kind: 'qty',
    decimals: 2,
    value: (d) => (d.receipts ? d.receipts : null),
  },
  {
    id: 'sales',
    header: 'Sales (L)',
    kind: 'qty',
    decimals: 2,
    value: (d) => d.sales,
  },
  {
    id: 'bookClosing',
    header: 'Expected (L)',
    kind: 'qty',
    decimals: 2,
    value: (d) => d.bookClosing,
  },
  {
    id: 'dipClosing',
    header: 'Actual dip (L)',
    kind: 'qty',
    decimals: 2,
    value: (d) => d.dipClosing,
    emphasis: true,
  },
  {
    id: 'varianceL',
    header: 'Variance (L)',
    kind: 'qty',
    decimals: 2,
    value: (d) => d.varianceL,
    cell: (d) => {
      if (d.varianceL === null) {
        return <span className="block text-right font-mono tabular-nums text-ink-muted">—</span>;
      }
      const cls =
        d.varianceL < 0
          ? 'text-danger-fg'
          : d.varianceL > 0
            ? 'text-success-fg'
            : 'text-ink-default';
      return (
        <span className={`block text-right font-mono tabular-nums ${cls}`}>
          {fmtLitres(d.varianceL, true)}
        </span>
      );
    },
  },
  {
    id: 'variancePct',
    header: 'Var. %',
    kind: 'text',
    align: 'right',
    value: (d) => fmtVarPct(d.variancePct, d.varianceL),
    cell: (d) => (
      <span className="block text-right font-mono tabular-nums">
        {fmtVarPct(d.variancePct, d.varianceL)}
      </span>
    ),
  },
  {
    id: 'remark',
    header: 'Remark',
    kind: 'text',
    value: (d) => d.remark ?? '',
    cell: (d) =>
      d.remark ? (
        <Chip tone={REMARK_TONE[d.remark]} size="sm">
          {d.remark}
        </Chip>
      ) : (
        <span className="text-ink-muted">No dip</span>
      ),
  },
  {
    id: 'reason',
    header: 'Reason',
    kind: 'text',
    value: (d) => d.reason ?? '',
    cell: (d) => d.reason ?? <span className="text-ink-muted">—</span>,
  },
];

const CSV_COLUMNS: CsvColumn<TankVariationDayRow>[] = [
  { header: 'Date', value: (d) => d.date },
  { header: 'Day status', value: (d) => (d.isPreview ? 'Open (Preview)' : 'Closed') },
  { header: 'Tank', value: (d) => d.tankName },
  { header: 'Fuel', value: (d) => d.productName },
  { header: 'Code', value: (d) => d.productCode },
  { header: 'Opening (L)', value: (d) => d.openingBook },
  { header: 'Receipts (L)', value: (d) => d.receipts },
  { header: 'Sales (L)', value: (d) => d.sales },
  { header: 'Adjustments (L)', value: (d) => d.adjusted },
  { header: 'Expected closing (L)', value: (d) => d.bookClosing },
  { header: 'Actual dip (L)', value: (d) => d.dipClosing ?? '' },
  { header: 'Variance (L)', value: (d) => d.varianceL ?? '' },
  { header: 'Variance %', value: (d) => (d.variancePct !== null ? d.variancePct : '') },
  { header: 'Tolerance %', value: (d) => d.tolerancePct },
  { header: 'Abnormal', value: (d) => (d.overLimit ? 'Yes' : 'No') },
  { header: 'Remark', value: (d) => d.remark ?? '' },
  { header: 'Reason', value: (d) => d.reason ?? '' },
  { header: 'Note', value: (d) => d.note ?? '' },
];

/**
 * Reports → Fuel Tank Stock & Variation Register (R04, #736).
 *
 * Per tank, per day: opening book, receipts, sales, expected vs closing dip,
 * variance in litres and %, per-product tolerance remark, fixed reason,
 * per-tank summary, abnormal days, and daily variation chart.
 */
export const TankVariationPanel: React.FC<TankVariationPanelProps> = ({
  selectedStation,
  route,
  onRouteChange,
}) => {
  const stationId = selectedStation?.id ?? null;
  const s = selectedStation?.settings ?? {};
  const clock = useMemo(
    () => ({
      timeZone: s.timezone as string | undefined,
      dayStartsAt: s.business_day_starts_at as string | undefined,
    }),
    [s.timezone, s.business_day_starts_at],
  );

  const parsedRoute = useMemo(() => (route ? parseTankVariationRoute(route) : null), [route]);

  const [ownRange, setOwnRange] = useState<DateRange>(() =>
    parsedRoute?.from && parsedRoute?.to
      ? { from: parsedRoute.from, to: parsedRoute.to }
      : computeRange('this-month', clock),
  );
  const [ownFilters, setOwnFilters] = useState<FilterState>(() => ({
    tankId: parsedRoute?.tankId ?? '',
    productId: parsedRoute?.productId ?? '',
  }));
  const [selectedChartTankId, setSelectedChartTankId] = useState<string>('');

  const range: DateRange = useMemo(
    () =>
      parsedRoute?.from && parsedRoute?.to
        ? { from: parsedRoute.from, to: parsedRoute.to }
        : ownRange,
    [parsedRoute, ownRange],
  );
  const filters: FilterState = useMemo(
    () =>
      parsedRoute
        ? {
            tankId: parsedRoute.tankId ?? '',
            productId: parsedRoute.productId ?? '',
          }
        : ownFilters,
    [parsedRoute, ownFilters],
  );

  const commitRoute = (nextRange: DateRange, nextFilters: FilterState) => {
    setOwnRange(nextRange);
    setOwnFilters(nextFilters);
    if (!onRouteChange) return;
    const payload: TankVariationRouteFilters = {
      from: nextRange.from,
      to: nextRange.to,
      tankId: nextFilters.tankId || undefined,
      productId: nextFilters.productId || undefined,
    };
    onRouteChange(tankVariationRoute(payload), { replace: true });
  };

  const handleRangeChange = (next: DateRange) => commitRoute(next, filters);
  const updateFilter = <K extends keyof FilterState>(key: K, value: FilterState[K]) =>
    commitRoute(range, { ...filters, [key]: value });
  const clearFilters = () => commitRoute(range, EMPTY_FILTERS);

  const reportQ = useTankVariationReport(
    {
      stationId,
      from: range.from,
      to: range.to,
      tankId: filters.tankId || undefined,
      productId: filters.productId || undefined,
    },
    { enabled: !!stationId },
  );
  const report: TankVariationReport | undefined = reportQ.data;

  const { data: setupTanks = [] } = useTanks(stationId ?? undefined);
  const avail = report?.availableFilters;

  interface TankOptionSource {
    id: string;
    name: string;
    productId?: string;
    productName?: string;
    productCode?: string;
  }

  const tankOptions = useMemo(() => {
    const list =
      avail?.tanks ??
      (setupTanks as TankOptionSource[]).map((t) => ({
        id: t.id,
        name: t.name,
        productId: t.productId,
        productName: t.productName ?? '',
        productCode: t.productCode ?? '',
      }));
    return list.map((t) => ({
      value: t.id,
      label: t.productCode ? `${t.name} (${t.productCode})` : t.name,
    }));
  }, [avail?.tanks, setupTanks]);

  const fuelOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; code: string }>();
    for (const f of avail?.fuels ?? []) {
      map.set(f.id, f);
    }
    return [...map.values()].map((f) => ({
      value: f.id,
      label: f.code ? `${f.name} (${f.code})` : f.name,
    }));
  }, [avail?.fuels]);

  const activeChartTank = useMemo(() => {
    if (!report || report.tanks.length === 0) return null;
    const explicit = report.tanks.find((t) => t.tankId === selectedChartTankId);
    if (explicit) return explicit;
    return [...report.tanks].sort(
      (a, b) => b.daysOver - a.daysOver || a.tankName.localeCompare(b.tankName),
    )[0];
  }, [report, selectedChartTankId]);

  const chartPoints = useMemo(() => {
    if (!report || !activeChartTank) return [];
    return report.days
      .filter((d) => d.tankId === activeChartTank.tankId && d.varianceL !== null)
      .map((d) => ({
        label: formatCalendarDate(d.date, { year: 'none' }),
        value: d.varianceL ?? 0,
        abnormal: d.overLimit,
      }));
  }, [report, activeChartTank]);

  const runTask = useRunTask();

  const filterLabels = useMemo(
    () => ({
      tank: filters.tankId
        ? (tankOptions.find((o) => o.value === filters.tankId)?.label ?? filters.tankId)
        : undefined,
      fuel: filters.productId
        ? (fuelOptions.find((o) => o.value === filters.productId)?.label ?? filters.productId)
        : undefined,
    }),
    [filters, tankOptions, fuelOptions],
  );

  const exportPdf = (output: PdfOutput) => {
    if (!report) return;
    runTask(
      generateTankVariationPdf(
        selectedStation,
        report,
        filterLabels,
        activeChartTank?.tankId,
        output,
      ),
      output === 'print'
        ? 'Could not print the tank variation report.'
        : 'Could not export the tank variation report.',
    );
  };

  const handleExportCsv = () => {
    if (!report) return;
    runTask(
      exportCsv(CSV_COLUMNS, report.days, tankVariationFileName(report)),
      'Could not export the CSV file.',
    );
  };

  const hasFilters = Boolean(filters.tankId || filters.productId);

  return (
    <div className="flex flex-col gap-4">
      <ReportRangeBar
        value={range}
        onChange={handleRangeChange}
        clock={clock}
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              inputSize="sm"
              className="min-w-[150px]"
              value={filters.tankId}
              onChange={(e) => updateFilter('tankId', e.target.value)}
              aria-label="Filter by tank"
            >
              <option value="">All tanks</option>
              {tankOptions.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </Select>
            <Select
              inputSize="sm"
              className="min-w-[150px]"
              value={filters.productId}
              onChange={(e) => updateFilter('productId', e.target.value)}
              aria-label="Filter by fuel"
            >
              <option value="">All fuels</option>
              {fuelOptions.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </Select>
            {hasFilters ? (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : null}
          </div>
        }
        exportMenu={
          <ExportMenu
            onPdf={() => exportPdf('save')}
            onCsv={handleExportCsv}
            onPrint={() => exportPdf('print')}
            disabled={!report || (report.tanks.length === 0 && report.days.length === 0)}
          />
        }
        info={
          <InfoTip label="About fuel tank stock & variation" placement="bottom">
            Compares daily book stock (opening + receipts − sales) against each tank’s recorded
            closing dip. Variance is judged against each fuel’s tolerance % of litres sold.
          </InfoTip>
        }
        note={
          report && report.previewDates.length > 0
            ? `Includes open Business Day(s) as a preview: ${report.previewDates.map(formatBusinessDate).join(', ')}.`
            : undefined
        }
      />

      <DataSection
        title="Fuel Tank Stock & Variation Register"
        query={reportQ}
        shape="cards"
        placeholderHeight={320}
        isEmpty={!!report && report.tanks.length === 0}
        empty={
          <Panel>
            <EmptyState
              compact
              icon={<Icon name="tank" size="md" />}
              title="No tanks found"
              description="No active tanks matched the selected period and filters."
            />
          </Panel>
        }
      >
        {report && (
          <div className="flex flex-col gap-4">
            <KpiStrip columns={3}>
              <KpiTile label="Total excess" value={formatQuantity(report.kpis.totalExcessL, 'L')} />
              <KpiTile label="Total loss" value={formatQuantity(report.kpis.totalLossL, 'L')} />
              <KpiTile label="Net variance" value={formatQuantity(report.kpis.netVarianceL, 'L')} />
            </KpiStrip>
            <KpiStrip columns={2}>
              <KpiTile
                label="Net variance at cost"
                value={
                  report.kpis.netVarianceValue === null
                    ? '—'
                    : formatMoney(report.kpis.netVarianceValue, { decimals: 0 })
                }
              />
              <KpiTile
                label="Abnormal days"
                value={String(report.kpis.abnormalDays)}
                hint={
                  report.uniformTolerancePct !== null
                    ? `Over ${formatPercent(report.uniformTolerancePct)} of sales`
                    : 'Over per-product tolerance'
                }
              />
            </KpiStrip>

            <section className="flex flex-col gap-2">
              <SectionHeader
                title="Per-tank summary"
                subtitle={`${report.tanks.length} tank${report.tanks.length === 1 ? '' : 's'}`}
              />
              <Panel flush>
                <InteractiveTable
                  bare
                  dense
                  columns={SUMMARY_COLUMNS}
                  rows={report.tanks}
                  rowKey={(t) => t.tankId}
                  onRowClick={(t) => setSelectedChartTankId(t.tankId)}
                />
              </Panel>
            </section>

            {activeChartTank ? (
              <section className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <SectionHeader
                    title={`Daily stock variation — ${activeChartTank.tankName} (${activeChartTank.productCode})`}
                  />
                  {report.tanks.length > 1 ? (
                    <Select
                      inputSize="sm"
                      aria-label="Chart tank"
                      value={activeChartTank.tankId}
                      onChange={(e) => setSelectedChartTankId(e.target.value)}
                    >
                      {report.tanks.map((t) => (
                        <option key={t.tankId} value={t.tankId}>
                          {t.tankName} ({t.productCode})
                        </option>
                      ))}
                    </Select>
                  ) : null}
                </div>
                <Panel className="p-4">
                  {chartPoints.length > 0 ? (
                    <Suspense
                      fallback={<div className="h-[200px]" aria-label="Loading variance chart" />}
                    >
                      <VarianceChart
                        points={chartPoints}
                        unit="L"
                        aria-label={`Daily stock variation chart for ${activeChartTank.tankName}`}
                      />
                    </Suspense>
                  ) : (
                    <div className="p-4">
                      <p className="m-0 text-[12px] text-ink-muted">
                        No recorded tank dips for {activeChartTank.tankName} in this period.
                      </p>
                    </div>
                  )}
                </Panel>
              </section>
            ) : null}

            <section className="flex flex-col gap-2">
              <SectionHeader
                title="Abnormal days over tolerance"
                subtitle={`${report.abnormalRows.length} day${report.abnormalRows.length === 1 ? '' : 's'}`}
              />
              <Panel flush>
                {report.abnormalRows.length === 0 ? (
                  <EmptyState
                    compact
                    title="No abnormal days"
                    description="All recorded tank dips in this period are within tolerance."
                  />
                ) : (
                  <InteractiveTable
                    bare
                    dense
                    columns={REGISTER_COLUMNS}
                    rows={report.abnormalRows}
                    rowKey={(d) => `ab:${d.date}:${d.tankId}`}
                  />
                )}
              </Panel>
            </section>

            <section className="flex flex-col gap-2">
              <SectionHeader
                title="Daily register"
                subtitle={`${report.days.length} row${report.days.length === 1 ? '' : 's'}`}
              />
              <Panel flush>
                {report.days.length === 0 ? (
                  <EmptyState
                    compact
                    title="No Business Days in range"
                    description="No business days were recorded in the selected date range."
                  />
                ) : (
                  <InteractiveTable
                    bare
                    dense
                    columns={REGISTER_COLUMNS}
                    rows={report.days}
                    rowKey={(d) => `${d.date}:${d.tankId}`}
                  />
                )}
              </Panel>
            </section>
          </div>
        )}
      </DataSection>
    </div>
  );
};
