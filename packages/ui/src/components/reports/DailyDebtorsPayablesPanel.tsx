import React, { Suspense, lazy, useMemo, useState } from 'react';

const TrendChart = lazy(() =>
  import('../../pump-ds/chart/TrendChart.js').then((module) => ({ default: module.TrendChart })),
);
import {
  debtorStatusLabel,
  formatCalendarDate,
  formatCalendarRange,
  round2,
  type DailyDebtorStatementRow,
  type DailyPayableStatementRow,
} from '@pump/shared';
import {
  Chip,
  DataSection,
  SectionHeader,
  EmptyState,
  ExportMenu,
  KpiStrip,
  KpiTile,
  Panel,
  Select,
  InteractiveTable,
  StatusChip,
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
import { formatMoney, formatSignedMoney } from '../../utils/format.js';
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
    value: (r) => debtorStatusLabel(r.overLimit, r.overdue),
    cell: (r) =>
      r.overLimit && r.overdue ? (
        <span className="inline-flex items-center gap-1">
          <StatusChip status="over-limit" />
          <StatusChip status="overdue" />
        </span>
      ) : r.overLimit ? (
        <StatusChip status="over-limit" />
      ) : r.overdue ? (
        <StatusChip status="overdue" />
      ) : (
        <Chip tone="neutral">Within limit</Chip>
      ),
  },
];

const formatPayableBalance = (n: number) =>
  n < 0 ? `Adv ${formatMoney(-n, { decimals: 0 })}` : formatMoney(n, { decimals: 0 });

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
    cell: (r) => formatPayableBalance(r.opening),
  },
  { id: 'purchases', header: 'Purchases', kind: 'money', value: (r) => r.purchases },
  { id: 'payments', header: 'Payments made', kind: 'money', value: (r) => r.paymentsMade },
  {
    id: 'closing',
    header: 'Closing',
    kind: 'money',
    emphasis: true,
    value: (r) => r.closing,
    cell: (r) => formatPayableBalance(r.closing),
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
    kind: 'text',
    value: (r) => r.daysOverdue,
    text: (r) => (r.daysOverdue > 0 ? `${r.daysOverdue} d` : r.closing > 0 ? 'Current' : '—'),
    cell: (r) =>
      r.daysOverdue > 0 ? (
        <StatusChip status="overdue" label={`${r.daysOverdue} d`} />
      ) : r.closing > 0 ? (
        <Chip tone="neutral">Current</Chip>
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
  d0_30: number | '';
  d31_60: number | '';
  d61_90: number | '';
  d90_plus: number | '';
  dueDate: string;
  daysOverdue: number | '';
  status: string;
}

const CSV_COLUMNS: CsvColumn<CsvPartyRow>[] = [
  { header: 'Type', value: (r) => r.side },
  { header: 'Party', value: (r) => r.party },
  { header: 'Opening', value: (r) => r.opening },
  { header: 'Sales / Purchases', value: (r) => r.debits },
  { header: 'Payments', value: (r) => r.credits },
  { header: 'Closing', value: (r) => r.closing },
  { header: '0–30', value: (r) => r.d0_30 },
  { header: '31–60', value: (r) => r.d31_60 },
  { header: '61–90', value: (r) => r.d61_90 },
  { header: '90+', value: (r) => r.d90_plus },
  { header: 'Due date', value: (r) => r.dueDate },
  { header: 'Days overdue', value: (r) => r.daysOverdue },
  { header: 'Status', value: (r) => r.status },
];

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
  const periodLabel = formatCalendarRange(range.from, range.to);

  const onCsv = () => {
    if (!report) return;
    const rows: CsvPartyRow[] = [
      ...report.debtors.map((d): CsvPartyRow => ({
        side: 'Debtor' as const,
        party: d.customerName,
        opening: d.opening,
        debits: d.creditSales,
        credits: d.paymentsReceived,
        closing: d.closing,
        d0_30: d.ageing.d0_30,
        d31_60: d.ageing.d31_60,
        d61_90: d.ageing.d61_90,
        d90_plus: d.ageing.d90_plus,
        dueDate: '',
        daysOverdue: '' as const,
        status: debtorStatusLabel(d.overLimit, d.overdue),
      })),
      ...report.payables.map((p): CsvPartyRow => ({
        side: 'Payable' as const,
        party: p.supplierName,
        opening: p.opening,
        debits: p.purchases,
        credits: p.paymentsMade,
        closing: p.closing,
        d0_30: '',
        d31_60: '',
        d61_90: '',
        d90_plus: '',
        dueDate: p.dueDate ?? '',
        daysOverdue: p.daysOverdue,
        status:
          p.closing < 0
            ? 'Paid ahead'
            : p.daysOverdue > 0
              ? 'Overdue'
              : p.closing > 0
                ? 'Current'
                : '—',
      })),
    ];
    runTask(
      exportCsv(CSV_COLUMNS, rows, `Daily_Debtors_Payables_${report.from}_${report.to}`),
      'Could not export the daily debtors & payables CSV.',
    );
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

  const delta = round2(report?.summary.changeFromYesterday ?? 0);
  const deltaText = delta === 0 ? 'No change' : formatSignedMoney(delta, { decimals: 0 });

  const trendLabels = useMemo(
    () => (report?.dailyTrend ?? []).map((p) => formatCalendarDate(p.date, { year: 'none' })),
    [report?.dailyTrend],
  );
  const trendSeries = useMemo(
    () => [
      {
        name: 'Debtors',
        values: (report?.dailyTrend ?? []).map((p) => p.debtors),
        tone: 'info' as const,
      },
      {
        name: 'Payables',
        values: (report?.dailyTrend ?? []).map((p) => p.payables),
        tone: 'success' as const,
      },
    ],
    [report?.dailyTrend],
  );

  return (
    <div className="flex flex-col gap-4">
      <ReportRangeBar
        value={range}
        onChange={setRange}
        clock={clock}
        note="Closing = Opening + Sales/Purchases − Payments. Daily trend uses sealed day-close party balance snapshots (backfilled lazily for past days)."
        filters={
          <>
            <Select
              inputSize="sm"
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
              inputSize="sm"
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

      <DataSection
        title="Daily debtors & payables"
        query={reportQ}
        placeholderHeight={320}
        shape="bare"
      >
        {report && (
          <div className="flex flex-col gap-4">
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
                value={formatSignedMoney(report.summary.netPosition, { decimals: 0 })}
              />
              <KpiTile label="Change from yesterday" value={deltaText} />
            </KpiStrip>

            <section className="flex flex-col gap-2">
              <SectionHeader title="Daily trend" />
              <Panel className="p-4">
                <Suspense fallback={<div className="h-[200px]" aria-label="Loading trend chart" />}>
                  <TrendChart
                    labels={trendLabels}
                    series={trendSeries}
                    format={(n) => formatMoney(Math.round(n), { decimals: 0 })}
                    aria-label="Daily debtors versus payables trend"
                  />
                </Suspense>
              </Panel>
            </section>

            <section className="flex flex-col gap-2">
              <SectionHeader title={`Debtors (${report.debtors.length})`} />
              <Panel flush>
                {report.debtors.length > 0 ? (
                  <InteractiveTable
                    columns={DEBTOR_COLUMNS}
                    rows={report.debtors}
                    rowKey={(r) => r.customerId}
                    bare
                    dense
                  />
                ) : (
                  <EmptyState
                    title="No debtor activity"
                    description="No customer balances or movements in this period."
                  />
                )}
              </Panel>
            </section>

            <section className="flex flex-col gap-2">
              <SectionHeader title={`Payables (${report.payables.length})`} />
              <Panel flush>
                {report.payables.length > 0 ? (
                  <InteractiveTable
                    columns={PAYABLE_COLUMNS}
                    rows={report.payables}
                    rowKey={(r) => r.supplierId}
                    bare
                    dense
                  />
                ) : (
                  <EmptyState
                    title="No payable activity"
                    description="No supplier balances or movements in this period."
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
