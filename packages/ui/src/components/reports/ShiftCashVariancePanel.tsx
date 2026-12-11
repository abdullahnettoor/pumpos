import React, { useMemo, useState } from 'react';
import {
  INDIAN_CASH_DENOMINATIONS,
  type ShiftCashVarianceDay,
  type ShiftCashVarianceDenominationLine,
  type ShiftCashVarianceReport,
  type ShiftCashVarianceShift,
} from '@pump/shared';
import { useShiftCashVarianceReport } from '../../query/hooks.js';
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
  generateShiftCashVariancePdf,
  shiftCashVarianceFileName,
} from '../../services/reports/shiftCashVariancePdf.js';
import { formatBusinessDate, formatMoney } from '../../utils/format.js';
import {
  parseShiftCashVarianceRoute,
  shiftCashVarianceRoute,
  type ShiftCashVarianceRouteFilters,
} from '../../nav-intent/routes.js';
import type { RouteNavigate } from '../../nav-intent/useRoutePath.js';

export interface ShiftCashVariancePanelProps {
  selectedStation: {
    id: string;
    name?: string;
    settings?: Record<string, unknown>;
  } | null;
  route?: string;
  onRouteChange?: RouteNavigate;
}

interface FilterState {
  shiftId: string;
  attendantId: string;
  duId: string;
  varianceOnly: boolean;
}

const EMPTY_FILTERS: FilterState = {
  shiftId: '',
  attendantId: '',
  duId: '',
  varianceOnly: false,
};

interface DetailRow {
  key: string;
  kind: 'drawer' | 'office';
  date: string;
  shiftLabel: string;
  shiftTemplateName: string | null;
  label: string;
  openingFloat: number | null;
  cashSales: number | null;
  cashDrops: number | null;
  expected: number;
  declared: number;
  variance: number;
  remark: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function formatSignedMoney(n: number): string {
  if (n > 0.005) return `+${formatMoney(n)}`;
  return formatMoney(n);
}

function varianceClass(n: number): string {
  if (n < -0.005) return 'font-mono font-medium text-danger-fg';
  if (n > 0.005) return 'font-mono font-medium text-warning-fg';
  return 'font-mono text-ink-muted';
}

function buildDetailRows(shifts: ShiftCashVarianceShift[]): DetailRow[] {
  const rows: DetailRow[] = [];
  for (const s of shifts) {
    for (const d of s.drawers) {
      rows.push({
        key: `${s.shiftId}:drawer:${d.attendantId}:${d.duId}`,
        kind: 'drawer',
        date: s.date,
        shiftLabel: s.shiftLabel,
        shiftTemplateName: s.shiftTemplateName,
        label: `${d.attendantName} · ${d.duName}`,
        openingFloat: d.openingFloat,
        cashSales: d.cashSales,
        cashDrops: d.cashDrops || null,
        expected: d.expected,
        declared: d.declared,
        variance: d.variance,
        remark:
          d.variance < -0.005
            ? 'Short at Handover'
            : d.variance > 0.005
              ? 'Excess at Handover'
              : 'Tallied',
      });
    }
    rows.push({
      key: `${s.shiftId}:office`,
      kind: 'office',
      date: s.date,
      shiftLabel: s.shiftLabel,
      shiftTemplateName: s.shiftTemplateName,
      label: 'Office count',
      openingFloat: null,
      cashSales: null,
      cashDrops: s.unnamedCloseDrops || null,
      expected: s.officeExpected,
      declared: s.officeCounted,
      variance: s.officeVariance,
      remark:
        Math.abs(s.officeVariance) < 0.005 ? 'Counted = declared total' : 'Office count variance',
    });
  }
  return rows;
}

function buildDenomLines(counts: Record<string, number> | null): {
  counted: number;
  lines: ShiftCashVarianceDenominationLine[];
} {
  if (!counts) return { counted: 0, lines: [] };
  const lines: ShiftCashVarianceDenominationLine[] = [];
  let counted = 0;
  for (const denom of INDIAN_CASH_DENOMINATIONS) {
    const count = Number(counts[String(denom)] ?? 0);
    if (!Number.isFinite(count) || count <= 0) continue;
    const value = round2(denom * count);
    counted = round2(counted + value);
    lines.push({ denomination: denom, label: `₹${denom}`, count, value });
  }
  return { counted, lines };
}

const DETAIL_COLUMNS: TableColumn<DetailRow>[] = [
  { id: 'date', header: 'Date', kind: 'date', value: (r) => r.date },
  {
    id: 'shift',
    header: 'Shift',
    kind: 'text',
    value: (r) => r.shiftLabel,
    cell: (r) => (
      <span className="flex flex-col leading-tight">
        <span className="font-mono text-ink-strong">{r.shiftLabel}</span>
        {r.shiftTemplateName && (
          <span className="text-[12px] text-ink-muted">{r.shiftTemplateName}</span>
        )}
      </span>
    ),
  },
  {
    id: 'party',
    header: 'Attendant / DU',
    kind: 'text',
    value: (r) => r.label,
    cell: (r) =>
      r.kind === 'office' ? (
        <span className="font-medium text-success-fg">{r.label}</span>
      ) : (
        <span className="text-ink-strong">{r.label}</span>
      ),
  },
  { id: 'openingFloat', header: 'Opening float', kind: 'money', value: (r) => r.openingFloat },
  { id: 'cashSales', header: 'Cash sales', kind: 'money', value: (r) => r.cashSales },
  { id: 'cashDrops', header: 'Cash drops', kind: 'money', value: (r) => r.cashDrops },
  { id: 'expected', header: 'Expected', kind: 'money', value: (r) => r.expected },
  { id: 'declared', header: 'Declared / counted', kind: 'money', value: (r) => r.declared },
  {
    id: 'variance',
    header: 'Variance',
    kind: 'money',
    value: (r) => r.variance,
    cell: (r) => (
      <span className={`block text-right tabular-nums ${varianceClass(r.variance)}`}>
        {formatSignedMoney(r.variance)}
      </span>
    ),
  },
  { id: 'remark', header: 'Remarks', kind: 'text', value: (r) => r.remark },
];

const DAY_COLUMNS: TableColumn<ShiftCashVarianceDay>[] = [
  { id: 'date', header: 'Date', kind: 'date', value: (d) => d.date },
  {
    id: 'shifts',
    header: 'Shifts',
    kind: 'qty',
    decimals: 0,
    value: (d) => d.shifts,
  },
  {
    id: 'attendantVariance',
    header: 'Attendant',
    kind: 'money',
    value: (d) => d.attendantVariance,
    cell: (d) => (
      <span className={`block text-right tabular-nums ${varianceClass(d.attendantVariance)}`}>
        {formatSignedMoney(d.attendantVariance)}
      </span>
    ),
  },
  {
    id: 'officeVariance',
    header: 'Office',
    kind: 'money',
    value: (d) => d.officeVariance,
    cell: (d) => (
      <span className={`block text-right tabular-nums ${varianceClass(d.officeVariance)}`}>
        {formatSignedMoney(d.officeVariance)}
      </span>
    ),
  },
  {
    id: 'totalVariance',
    header: 'Total',
    kind: 'money',
    value: (d) => d.totalVariance,
    cell: (d) => (
      <span
        className={`block text-right tabular-nums font-semibold ${varianceClass(d.totalVariance)}`}
      >
        {formatSignedMoney(d.totalVariance)}
      </span>
    ),
  },
];

const DENOM_COLUMNS: TableColumn<ShiftCashVarianceDenominationLine>[] = [
  { id: 'label', header: 'Denomination', kind: 'text', value: (l) => l.label },
  { id: 'count', header: 'Count', kind: 'qty', decimals: 0, value: (l) => l.count },
  { id: 'value', header: 'Value', kind: 'money', value: (l) => l.value },
];

const CSV_COLUMNS: CsvColumn<DetailRow>[] = [
  { header: 'Date', value: (r) => r.date },
  { header: 'Shift', value: (r) => r.shiftLabel },
  { header: 'Level', value: (r) => (r.kind === 'office' ? 'Office' : 'Drawer') },
  { header: 'Attendant / DU', value: (r) => r.label },
  { header: 'Opening float', value: (r) => r.openingFloat ?? '' },
  { header: 'Cash sales', value: (r) => r.cashSales ?? '' },
  { header: 'Cash drops', value: (r) => r.cashDrops ?? '' },
  { header: 'Expected', value: (r) => r.expected },
  { header: 'Declared / counted', value: (r) => r.declared },
  { header: 'Variance', value: (r) => r.variance },
  { header: 'Remarks', value: (r) => r.remark },
];

export const ShiftCashVariancePanel: React.FC<ShiftCashVariancePanelProps> = ({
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
  const parsedRoute = useMemo<ShiftCashVarianceRouteFilters | null>(
    () => (route ? parseShiftCashVarianceRoute(route) : null),
    [route],
  );

  const [range, setRange] = useState<DateRange>(() => {
    if (parsedRoute?.from && parsedRoute?.to) {
      return { from: parsedRoute.from, to: parsedRoute.to, preset: 'custom' };
    }
    return computeRange('this-month', clock);
  });

  const [filters, setFilters] = useState<FilterState>(() => ({
    shiftId: parsedRoute?.shiftId ?? '',
    attendantId: parsedRoute?.attendantId ?? '',
    duId: parsedRoute?.duId ?? '',
    varianceOnly: parsedRoute?.varianceOnly ?? false,
  }));

  const [selectedDenomShiftId, setSelectedDenomShiftId] = useState<string>('');

  const syncRoute = (nextRange: DateRange, nextFilters: FilterState) => {
    if (!onRouteChange) return;
    onRouteChange(
      shiftCashVarianceRoute({
        from: nextRange.from,
        to: nextRange.to,
        shiftId: nextFilters.shiftId || undefined,
        attendantId: nextFilters.attendantId || undefined,
        duId: nextFilters.duId || undefined,
        varianceOnly: nextFilters.varianceOnly || undefined,
      }),
      { replace: true },
    );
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

  const fullReportQ = useShiftCashVarianceReport({
    stationId,
    from: range.from,
    to: range.to,
  });

  const reportQ = useShiftCashVarianceReport({
    stationId,
    from: range.from,
    to: range.to,
    shiftId: filters.shiftId || undefined,
    attendantId: filters.attendantId || undefined,
    duId: filters.duId || undefined,
    varianceOnly: filters.varianceOnly || undefined,
  });

  const fullReport: ShiftCashVarianceReport | undefined = fullReportQ.data;
  const report: ShiftCashVarianceReport | undefined = reportQ.data;

  const pickerOptions = useMemo(() => {
    const shifts = fullReport?.shifts ?? [];
    const shiftOptions = shifts.map((s) => ({
      value: s.shiftId,
      label: s.shiftTemplateName ? `${s.shiftLabel} (${s.shiftTemplateName})` : s.shiftLabel,
    }));
    const attendants = new Map<string, string>();
    const dus = new Map<string, string>();
    for (const s of shifts) {
      for (const d of s.drawers) {
        attendants.set(d.attendantId, d.attendantName);
        dus.set(d.duId, d.duName);
      }
    }
    return {
      shifts: shiftOptions,
      attendants: [...attendants.entries()].map(([value, label]) => ({ value, label })),
      dus: [...dus.entries()].map(([value, label]) => ({ value, label })),
    };
  }, [fullReport]);

  const detailRows = useMemo(() => buildDetailRows(report?.shifts ?? []), [report]);
  const summary = report?.summary ?? {
    shiftCount: 0,
    drawerCount: 0,
    attendantVariance: 0,
    officeVariance: 0,
    netVariance: 0,
    shiftsWithVariance: 0,
    largestShort: null,
  };
  const days = report?.days ?? [];

  const shiftsWithDenoms = useMemo(
    () =>
      (report?.shifts ?? []).filter(
        (s) => s.denominationCount && buildDenomLines(s.denominationCount).lines.length > 0,
      ),
    [report],
  );

  const activeDenom = useMemo(() => {
    if (selectedDenomShiftId) {
      const match = shiftsWithDenoms.find((s) => s.shiftId === selectedDenomShiftId);
      if (match) {
        const built = buildDenomLines(match.denominationCount);
        return {
          shiftId: match.shiftId,
          shiftLabel: match.shiftLabel,
          date: match.date,
          ...built,
        };
      }
    }
    return report?.denominations ?? null;
  }, [selectedDenomShiftId, shiftsWithDenoms, report]);

  const hasActiveFilters =
    !!filters.shiftId || !!filters.attendantId || !!filters.duId || filters.varianceOnly;

  const filterLabels = {
    period: `${formatBusinessDate(range.from)} – ${formatBusinessDate(range.to)}`,
    shift: pickerOptions.shifts.find((s) => s.value === filters.shiftId)?.label ?? 'All shifts',
    attendant:
      pickerOptions.attendants.find((a) => a.value === filters.attendantId)?.label ??
      'All attendants',
    du: pickerOptions.dus.find((d) => d.value === filters.duId)?.label ?? 'All DUs',
    varianceOnly: filters.varianceOnly ? 'Yes' : 'No',
  };

  const handleExportCsv = () => {
    if (!report) return;
    runTask(
      exportCsv(CSV_COLUMNS, detailRows, shiftCashVarianceFileName(report)),
      'Could not export Shift Cash Variance CSV.',
    );
  };

  const handleExportPdf = (output: PdfOutput) => {
    if (!report) return;
    runTask(
      generateShiftCashVariancePdf(selectedStation, report, filterLabels, output),
      'Could not generate Shift Cash Variance PDF.',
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
            <Select
              inputSize="sm"
              className="min-w-[150px]"
              aria-label="Shift"
              value={filters.shiftId}
              onChange={(e) => updateFilters({ shiftId: e.target.value })}
            >
              <option value="">All shifts</option>
              {pickerOptions.shifts.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
            <Select
              inputSize="sm"
              className="min-w-[150px]"
              aria-label="Attendant"
              value={filters.attendantId}
              onChange={(e) => updateFilters({ attendantId: e.target.value })}
            >
              <option value="">All attendants</option>
              {pickerOptions.attendants.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
            <Select
              inputSize="sm"
              className="min-w-[130px]"
              aria-label="DU"
              value={filters.duId}
              onChange={(e) => updateFilters({ duId: e.target.value })}
            >
              <option value="">All DUs</option>
              {pickerOptions.dus.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
            <label className="flex h-8 cursor-pointer items-center gap-2 rounded-button border border-border-strong bg-surface px-2.5 text-[12px] font-medium text-ink-strong select-none">
              <input
                type="checkbox"
                checked={filters.varianceOnly}
                onChange={(e) => updateFilters({ varianceOnly: e.target.checked })}
                className="h-3.5 w-3.5 accent-brand"
              />
              Variance only
            </label>
            {hasActiveFilters && (
              <Button variant="ghost" size="sm" onClick={() => updateFilters(EMPTY_FILTERS)}>
                Clear
              </Button>
            )}
          </div>
        }
        exportMenu={
          <ExportMenu
            disabled={!report || detailRows.length === 0}
            onPdf={() => handleExportPdf('save')}
            onPrint={() => handleExportPdf('print')}
            onCsv={handleExportCsv}
          />
        }
      />

      <KpiStrip columns={4}>
        <KpiTile
          label="Attendant variance (net)"
          value={formatSignedMoney(summary.attendantVariance)}
        />
        <KpiTile label="Office variance (net)" value={formatSignedMoney(summary.officeVariance)} />
        <KpiTile
          label="Shifts with a variance"
          value={`${summary.shiftsWithVariance} of ${summary.shiftCount}`}
        />
        <KpiTile
          label={
            summary.largestShort
              ? `Largest short · ${summary.largestShort.attendantName}`
              : 'Largest short'
          }
          value={summary.largestShort ? formatMoney(summary.largestShort.amount) : formatMoney(0)}
          hint={summary.largestShort ? summary.largestShort.shiftLabel : undefined}
        />
      </KpiStrip>

      <section className="flex flex-col gap-2">
        <SectionHeader title="Shift cash variance detail" />
        <DataSection
          title="Shift cash variance detail"
          query={reportQ}
          placeholderHeight={180}
          flush
          isEmpty={detailRows.length === 0}
          empty={
            <div className="p-3">
              <EmptyState
                compact
                icon={<Icon name="clipboard" size="md" />}
                title={
                  filters.varianceOnly
                    ? 'No shifts with cash variance'
                    : 'No closed shifts in this period'
                }
                description="Shift cash variance appears here once shifts are closed."
              />
            </div>
          }
        >
          <InteractiveTable
            bare
            dense
            columns={DETAIL_COLUMNS}
            rows={detailRows}
            rowKey={(r) => r.key}
            title="shift cash variance detail"
          />
        </DataSection>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className="flex flex-col gap-2 lg:col-span-2">
          <SectionHeader title="Day summary" />
          <DataSection
            title="Day summary"
            query={reportQ}
            placeholderHeight={140}
            flush
            isEmpty={days.length === 0}
            empty={
              <div className="p-3">
                <EmptyState
                  compact
                  icon={<Icon name="calendar" size="md" />}
                  title="No closed shifts in period"
                  description="Daily totals appear once shifts are closed."
                />
              </div>
            }
          >
            <InteractiveTable
              bare
              dense
              columns={DAY_COLUMNS}
              rows={days}
              rowKey={(d) => d.date}
              title="day summary"
              totalRow={{
                label: 'Period',
                derive: false,
                texts: { shifts: String(summary.shiftCount) },
                values: {
                  attendantVariance: summary.attendantVariance,
                  officeVariance: summary.officeVariance,
                  totalVariance: summary.netVariance,
                },
              }}
            />
          </DataSection>
        </section>

        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <SectionHeader title="Denomination count" />
            {shiftsWithDenoms.length > 1 && (
              <Select
                inputSize="sm"
                aria-label="Denomination shift"
                value={activeDenom?.shiftId ?? ''}
                onChange={(e) => setSelectedDenomShiftId(e.target.value)}
              >
                {shiftsWithDenoms.map((s) => (
                  <option key={s.shiftId} value={s.shiftId}>
                    {s.shiftLabel}
                  </option>
                ))}
              </Select>
            )}
          </div>
          <DataSection
            title="Denomination count"
            query={reportQ}
            placeholderHeight={140}
            flush
            isEmpty={!activeDenom || activeDenom.lines.length === 0}
            empty={
              <div className="p-3">
                <EmptyState
                  compact
                  icon={<Icon name="wallet" size="md" />}
                  title="No denomination count recorded"
                  description="Office note/coin counts recorded at shift close appear here."
                />
              </div>
            }
          >
            {activeDenom && (
              <InteractiveTable
                bare
                dense
                columns={DENOM_COLUMNS}
                rows={activeDenom.lines}
                rowKey={(l) => String(l.denomination)}
                title={`denomination count for ${activeDenom.shiftLabel}`}
                totalRow={{
                  label: `Counted (${activeDenom.shiftLabel})`,
                  derive: false,
                  values: { value: activeDenom.counted },
                }}
              />
            )}
          </DataSection>
        </section>
      </div>
    </div>
  );
};
