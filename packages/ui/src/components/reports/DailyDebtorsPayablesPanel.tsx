import React, { useMemo, useState } from 'react';
import {
  formatCalendarDate,
  round2,
  type DailyDebtorStatementRow,
  type DailyDebtorsPayablesPoint,
  type DailyPayableStatementRow,
} from '@pump/shared';
import {
  DataSection,
  EmptyState,
  ExportMenu,
  KpiStrip,
  KpiTile,
  Panel,
  Select,
  StatementTable,
  computeRange,
  type DateRange,
  type TableColumn,
} from '../../pump-ds/index.js';
import {
  useCustomers,
  useDailyDebtorsPayablesReport,
  useStationSuppliers,
} from '../../query/hooks.js';
import { exportCsv, type CsvColumn } from '../../services/exportCsv.js';
import type { PdfOutput } from '../../services/exportPdf.js';
import { generateDailyDebtorsPayablesPdf } from '../../services/reports/dailyDebtorsPayablesPdf.js';
import { formatMoney } from '../../utils/format.js';
import { useRunTask } from '../../utils/runTask.js';
import { ReportRangeBar } from './ReportRangeBar.js';

const EMPTY_PARTY_LIST: Array<{ id: string; name: string }> = [];

const DEBTOR_COLUMNS: TableColumn<DailyDebtorStatementRow>[] = [
  {
    id: 'customer',
    header: 'Customer',
    kind: 'text',
    emphasis: true,
    value: (r) => r.customerName,
    cell: (r) => r.customerName,
  },
  { id: 'opening', header: 'Opening', kind: 'money', value: (r) => r.opening },
  { id: 'creditSales', header: 'Credit sales', kind: 'money', value: (r) => r.creditSales },
  { id: 'payments', header: 'Payments recd', kind: 'money', value: (r) => r.paymentsReceived },
  { id: 'closing', header: 'Closing', kind: 'money', emphasis: true, value: (r) => r.closing },
  { id: 'd0', header: '0–30', kind: 'money', value: (r) => r.ageing.d0_30 },
  { id: 'd31', header: '31–60', kind: 'money', value: (r) => r.ageing.d31_60 },
  { id: 'd61', header: '61–90', kind: 'money', value: (r) => r.ageing.d61_90 },
  { id: 'd90', header: '90+', kind: 'money', value: (r) => r.ageing.d90_plus },
  {
    id: 'status',
    header: 'Status',
    kind: 'text',
    value: (r) =>
      r.overLimit && r.overdue
        ? 'Over limit · Overdue'
        : r.overLimit
          ? 'Over limit'
          : r.overdue
            ? 'Overdue'
            : 'Within limit',
    cell: (r) =>
      r.overLimit && r.overdue ? (
        <span className="font-medium text-danger-fg">Over limit · Overdue</span>
      ) : r.overLimit ? (
        <span className="font-medium text-danger-fg">Over limit</span>
      ) : r.overdue ? (
        <span className="font-medium text-warning-fg">Overdue</span>
      ) : (
        <span className="text-ink-muted">Within limit</span>
      ),
  },
];

const PAYABLE_COLUMNS: TableColumn<DailyPayableStatementRow>[] = [
  {
    id: 'supplier',
    header: 'Supplier',
    kind: 'text',
    emphasis: true,
    value: (r) => r.supplierName,
    cell: (r) => r.supplierName,
  },
  {
    id: 'opening',
    header: 'Opening',
    kind: 'money',
    value: (r) => r.opening,
    cell: (r) =>
      r.opening < 0 ? (
        <span className="text-success-fg">Adv {formatMoney(-r.opening, { decimals: 0 })}</span>
      ) : (
        formatMoney(r.opening, { decimals: 0 })
      ),
  },
  { id: 'purchases', header: 'Purchases', kind: 'money', value: (r) => r.purchases },
  { id: 'payments', header: 'Payments made', kind: 'money', value: (r) => r.paymentsMade },
  {
    id: 'closing',
    header: 'Closing',
    kind: 'money',
    emphasis: true,
    value: (r) => r.closing,
    cell: (r) =>
      r.closing < 0 ? (
        <span className="text-success-fg">Adv {formatMoney(-r.closing, { decimals: 0 })}</span>
      ) : (
        formatMoney(r.closing, { decimals: 0 })
      ),
  },
  {
    id: 'dueDate',
    header: 'Due date',
    kind: 'text',
    value: (r) => r.dueDate ?? '',
    cell: (r) =>
      r.dueDate
        ? formatCalendarDate(r.dueDate, { year: 'none' })
        : r.closing < 0
          ? 'Paid ahead'
          : '—',
  },
  {
    id: 'daysOverdue',
    header: 'Days overdue',
    kind: 'qty',
    value: (r) => r.daysOverdue,
    cell: (r) =>
      r.daysOverdue > 0 ? (
        <span className="font-medium text-danger-fg">{r.daysOverdue} d</span>
      ) : r.closing > 0 ? (
        <span className="text-ink-muted">Current</span>
      ) : (
        '—'
      ),
  },
];

interface CsvPartyRow {
  side: 'Debtor' | 'Payable';
  party: string;
  opening: number;
  debits: number;
  credits: number;
  closing: number;
  detail: string;
}

const CSV_COLUMNS: CsvColumn<CsvPartyRow>[] = [
  { header: 'Type', value: (r) => r.side },
  { header: 'Party', value: (r) => r.party },
  { header: 'Opening', value: (r) => r.opening },
  { header: 'Sales / Purchases', value: (r) => r.debits },
  { header: 'Payments', value: (r) => r.credits },
  { header: 'Closing', value: (r) => r.closing },
  { header: 'Status / Due', value: (r) => r.detail },
];

const ScreenTrendChart: React.FC<{ points: DailyDebtorsPayablesPoint[] }> = ({ points }) => {
  if (points.length === 0) return null;
  const width = 760;
  const height = 160;
  const padL = 64;
  const padR = 16;
  const padT = 14;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const vals = points.flatMap((p) => [p.debtors, p.payables]);
  const maxVal = Math.max(1000, ...vals);
  const minVal = Math.min(0, ...vals);
  const span = Math.max(1, maxVal - minVal);
  const xAt = (i: number) =>
    padL + (points.length <= 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);
  const yAt = (v: number) => padT + ((maxVal - v) / span) * plotH;

  const coord = (n: number) => Math.round(n * 10) / 10;
  const debtorLine = points.map((p, i) => `${coord(xAt(i))},${coord(yAt(p.debtors))}`).join(' ');
  const payableLine = points.map((p, i) => `${coord(xAt(i))},${coord(yAt(p.payables))}`).join(' ');
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => minVal + span * t);

  return (
    <div className="rounded-card border border-border-soft bg-surface p-3">
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="font-medium text-ink">Daily closing balances</span>
        <div className="flex items-center gap-4 text-xs text-ink-muted">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-3 bg-info-fg" /> Debtors
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-3 bg-success-fg" /> Payables
          </span>
        </div>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-40 w-full overflow-visible"
        role="img"
        aria-label="Daily debtors versus payables trend"
      >
        {yTicks.map((t, i) => {
          const y = yAt(t);
          return (
            <g key={i}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke="currentColor"
                className="text-border-soft"
                strokeWidth={0.75}
              />
              <text
                x={padL - 8}
                y={y + 3}
                textAnchor="end"
                fill="currentColor"
                className="font-mono text-xs text-ink-muted"
              >
                {formatMoney(Math.round(t), { decimals: 0 })}
              </text>
            </g>
          );
        })}
        <polyline
          points={payableLine}
          fill="none"
          stroke="currentColor"
          className="text-success-fg"
          strokeWidth={2}
        />
        <polyline
          points={debtorLine}
          fill="none"
          stroke="currentColor"
          className="text-info-fg"
          strokeWidth={2}
        />
        {points.map((p, i) =>
          i === 0 || i === points.length - 1 || (i + 1) % 4 === 0 ? (
            <text
              key={p.date}
              x={xAt(i)}
              y={height - 6}
              textAnchor="middle"
              fill="currentColor"
              className="text-xs text-ink-muted"
            >
              {formatCalendarDate(p.date, { year: 'none' })}
            </text>
          ) : null,
        )}
      </svg>
    </div>
  );
};

export const DailyDebtorsPayablesPanel: React.FC<{
  station: { id: string; name?: string; settings?: unknown };
  clock?: { timeZone?: string; businessDayStartsAt?: string };
}> = ({ station, clock }) => {
  const runTask = useRunTask();
  const [range, setRange] = useState<DateRange>(() => computeRange('last-7', clock));
  const [customerId, setCustomerId] = useState('');
  const [supplierId, setSupplierId] = useState('');

  const customersQ = useCustomers(true);
  const suppliersQ = useStationSuppliers(station.id, true);
  const reportQ = useDailyDebtorsPayablesReport({
    stationId: station.id,
    from: range.from,
    to: range.to,
    customerId: customerId || undefined,
    supplierId: supplierId || undefined,
  });

  const report = reportQ.data;
  const customers =
    (customersQ.data as Array<{ id: string; name: string }> | undefined) ?? EMPTY_PARTY_LIST;
  const suppliers =
    (suppliersQ.data as Array<{ id: string; name: string }> | undefined) ?? EMPTY_PARTY_LIST;

  const customerLabel = useMemo(
    () => customers.find((c) => c.id === customerId)?.name ?? 'All customers',
    [customers, customerId],
  );
  const supplierLabel = useMemo(
    () => suppliers.find((s) => s.id === supplierId)?.name ?? 'All suppliers',
    [suppliers, supplierId],
  );
  const periodLabel = `${formatCalendarDate(range.from)} – ${formatCalendarDate(range.to)}`;

  const onCsv = () => {
    if (!report) return;
    const rows: CsvPartyRow[] = [
      ...report.debtors.map((d) => ({
        side: 'Debtor' as const,
        party: d.customerName,
        opening: d.opening,
        debits: d.creditSales,
        credits: d.paymentsReceived,
        closing: d.closing,
        detail: d.overLimit ? 'Over limit' : d.overdue ? 'Overdue' : 'Within limit',
      })),
      ...report.payables.map((p) => ({
        side: 'Payable' as const,
        party: p.supplierName,
        opening: p.opening,
        debits: p.purchases,
        credits: p.paymentsMade,
        closing: p.closing,
        detail: p.daysOverdue > 0 ? `${p.daysOverdue}d overdue` : (p.dueDate ?? 'Current'),
      })),
    ];
    void exportCsv(CSV_COLUMNS, rows, `Daily_Debtors_Payables_${report.from}_${report.to}`);
  };

  const onPdf = (output: PdfOutput) => {
    if (!report) return;
    runTask(
      generateDailyDebtorsPayablesPdf(
        station,
        report,
        { period: periodLabel, customer: customerLabel, supplier: supplierLabel },
        output,
      ),
      output === 'print'
        ? 'Could not print the daily debtors & payables statement.'
        : 'Could not export the daily debtors & payables statement.',
    );
  };

  const delta = report?.summary.changeFromYesterday ?? 0;
  const deltaText =
    delta === 0
      ? 'No change'
      : `${delta > 0 ? '+' : '−'}${formatMoney(Math.abs(round2(delta)), { decimals: 0 })}`;

  return (
    <Panel title="Daily debtors & payables">
      <ReportRangeBar
        value={range}
        onChange={setRange}
        clock={clock}
        note="Closing = Opening + Sales/Purchases − Payments. Daily trend uses sealed day-close party balance snapshots (backfilled lazily for past days)."
        filters={
          <>
            <Select
              aria-label="Customer filter"
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
            >
              <option value="">All customers</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Supplier filter"
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
            >
              <option value="">All suppliers</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </>
        }
        exportMenu={
          <ExportMenu
            disabled={!report}
            onCsv={onCsv}
            onPdf={() => onPdf('save')}
            onPrint={() => onPdf('print')}
          />
        }
      />

      {report ? (
        <div className="mt-4 flex flex-col gap-4">
          <KpiStrip>
            <KpiTile
              label="Total debtors"
              value={formatMoney(report.summary.totalDebtors, { decimals: 0 })}
            />
            <KpiTile
              label="Total payables"
              value={formatMoney(report.summary.totalPayables, { decimals: 0 })}
            />
            <KpiTile
              label="Net position"
              value={formatMoney(report.summary.netPosition, { decimals: 0 })}
              alert={report.summary.netPosition < 0 ? 'danger' : undefined}
            />
            <KpiTile label="Change from yesterday" value={deltaText} />
          </KpiStrip>

          <ScreenTrendChart points={report.dailyTrend} />

          <DataSection title={`Debtors (${report.debtors.length})`} placeholderHeight={160}>
            {report.debtors.length > 0 ? (
              <StatementTable
                columns={DEBTOR_COLUMNS}
                rows={report.debtors}
                rowKey={(r) => r.customerId}
              />
            ) : (
              <EmptyState
                title="No debtor activity"
                description="No customer balances or movements in this period."
              />
            )}
          </DataSection>

          <DataSection title={`Payables (${report.payables.length})`} placeholderHeight={160}>
            {report.payables.length > 0 ? (
              <StatementTable
                columns={PAYABLE_COLUMNS}
                rows={report.payables}
                rowKey={(r) => r.supplierId}
              />
            ) : (
              <EmptyState
                title="No payable activity"
                description="No supplier balances or movements in this period."
              />
            )}
          </DataSection>
        </div>
      ) : reportQ.isLoading ? (
        <p className="mt-4 text-[13px] text-ink-muted">Loading daily debtors &amp; payables…</p>
      ) : null}
    </Panel>
  );
};
