import React, { useMemo, useState } from 'react';
import {
  CASH_BOOK_VOUCHER_TYPES,
  type CashBookEntryType,
  type CashBookReport,
  type CashBookReportDay,
  type CashBookReportEntry,
  type CashBookVoucherType,
} from '@pump/shared';
import { useCashBookReport } from '../../query/hooks.js';
import {
  Button,
  DataSection,
  EmptyState,
  ExportMenu,
  Icon,
  InteractiveTable,
  KpiStrip,
  KpiTile,
  Select,
  SectionHeader,
  computeRange,
  type DateRange,
  type TableColumn,
} from '../../pump-ds/index.js';
import { ReportRangeBar } from './ReportRangeBar.js';
import { useRunTask } from '../../utils/runTask.js';
import { exportCsv, type CsvColumn } from '../../services/exportCsv.js';
import type { PdfOutput } from '../../services/exportPdf.js';
import { cashBookFileName, generateCashBookPdf } from '../../services/reports/cashBookPdf.js';
import { formatMoney } from '../../utils/format.js';
import {
  cashBookReportRoute,
  parseCashBookReportRoute,
  type CashBookReportRouteFilters,
} from '../../nav-intent/routes.js';
import type { RouteNavigate } from '../../nav-intent/useRoutePath.js';

export interface CashBookReportPanelProps {
  selectedStation: { id: string; name?: string; settings?: Record<string, unknown> } | null;
  route?: string;
  onRouteChange?: RouteNavigate;
}
const ENTRY_TYPES: CashBookEntryType[] = [
  'Shift close',
  'Collection',
  'Expense',
  'Income',
  'Supplier payment',
  'Transfer',
  'Other',
];
const DETAIL_COLUMNS: TableColumn<CashBookReportEntry>[] = [
  { id: 'date', header: 'Date', kind: 'date', value: (row) => row.date },
  { id: 'voucher', header: 'Voucher no', kind: 'text', value: (row) => row.voucher },
  { id: 'type', header: 'Entry type', kind: 'text', value: (row) => row.type },
  {
    id: 'particulars',
    header: 'Particulars',
    kind: 'text',
    value: (row) => row.particulars,
    cell: (row) => (
      <div className="min-w-0">
        <div>{row.particulars}</div>
        {row.shiftCash ? (
          <div className="text-xs text-ink-muted">
            Counted {formatMoney(row.shiftCash.counted)} + drops {formatMoney(row.shiftCash.drops)}{' '}
            − floats {formatMoney(row.shiftCash.openingFloats)}
          </div>
        ) : row.detail ? (
          <div className="text-xs text-ink-muted">{row.detail}</div>
        ) : null}
      </div>
    ),
  },
  { id: 'receipt', header: 'Receipt', kind: 'money', value: (row) => row.receipt },
  { id: 'payment', header: 'Payment', kind: 'money', value: (row) => row.payment },
  { id: 'balance', header: 'Balance', kind: 'money', value: (row) => row.balance },
];
const SUMMARY_COLUMNS: TableColumn<CashBookReportDay>[] = [
  { id: 'date', header: 'Date', kind: 'date', value: (day) => day.date },
  { id: 'opening', header: 'Opening', kind: 'money', value: (day) => day.opening },
  { id: 'receipts', header: 'Receipts', kind: 'money', value: (day) => day.receipts },
  { id: 'payments', header: 'Payments', kind: 'money', value: (day) => day.payments },
  { id: 'closing', header: 'Closing', kind: 'money', value: (day) => day.closing },
];
const CSV_COLUMNS: CsvColumn<CashBookReportEntry>[] = [
  { header: 'Date', value: (row) => row.date },
  { header: 'Voucher no', value: (row) => row.voucher },
  { header: 'Voucher type', value: (row) => row.voucherType },
  { header: 'Entry type', value: (row) => row.type },
  { header: 'Particulars', value: (row) => row.particulars },
  { header: 'Receipt', value: (row) => row.receipt },
  { header: 'Payment', value: (row) => row.payment },
  { header: 'Balance', value: (row) => row.balance },
];

export const CashBookReportPanel: React.FC<CashBookReportPanelProps> = ({
  selectedStation,
  route,
  onRouteChange,
}) => {
  const settings = selectedStation?.settings ?? {};
  const clock = {
    timeZone: typeof settings.timezone === 'string' ? settings.timezone : 'Asia/Kolkata',
    dayStartsAt:
      typeof settings.business_day_starts_at === 'string'
        ? settings.business_day_starts_at
        : '00:00',
  };
  const parsedRoute = useMemo(() => (route ? parseCashBookReportRoute(route) : null), [route]);
  const [range, setRange] = useState<DateRange>(() =>
    parsedRoute?.from && parsedRoute.to
      ? { from: parsedRoute.from, to: parsedRoute.to }
      : computeRange('this-month', clock),
  );
  const [filters, setFilters] = useState<{
    accountId: string;
    entryType: string;
    voucherType: CashBookVoucherType | '';
  }>({
    accountId: parsedRoute?.accountId ?? '',
    entryType: parsedRoute?.entryType ?? '',
    voucherType: parsedRoute?.voucherType ?? '',
  });
  const [previousRoute, setPreviousRoute] = useState(route);
  if (route !== previousRoute) {
    setPreviousRoute(route);
    if (parsedRoute) {
      if (parsedRoute.from && parsedRoute.to)
        setRange({ from: parsedRoute.from, to: parsedRoute.to });
      setFilters({
        accountId: parsedRoute.accountId ?? '',
        entryType: parsedRoute.entryType ?? '',
        voucherType: parsedRoute.voucherType ?? '',
      });
    }
  }
  const runTask = useRunTask();
  const syncRoute = (nextRange: DateRange, next: typeof filters) => {
    const value: CashBookReportRouteFilters = {
      from: nextRange.from,
      to: nextRange.to,
      accountId: next.accountId || undefined,
      entryType: (next.entryType || undefined) as CashBookEntryType | undefined,
      voucherType: next.voucherType || undefined,
    };
    onRouteChange?.(cashBookReportRoute(value), { replace: true });
  };
  const updateFilters = (patch: Partial<typeof filters>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    syncRoute(range, next);
  };
  const updateRange = (next: DateRange) => {
    setRange(next);
    syncRoute(next, filters);
  };
  const query = useCashBookReport({
    stationId: selectedStation?.id,
    from: range.from,
    to: range.to,
    accountId: filters.accountId || undefined,
    entryType: (filters.entryType || undefined) as CashBookEntryType | undefined,
    voucherType: filters.voucherType || undefined,
  });
  const report: CashBookReport | undefined = query.data;
  const entries = report?.days.flatMap((day) => day.entries) ?? [];
  const activeFilters = !!filters.accountId || !!filters.entryType || !!filters.voucherType;
  const clear = () => updateFilters({ accountId: '', entryType: '', voucherType: '' });
  const exportPdf = (output: PdfOutput) => {
    if (report)
      runTask(
        generateCashBookPdf(selectedStation, report, output),
        'Could not export Cash Book PDF.',
      );
  };
  const exportCsvFile = () => {
    if (report)
      runTask(
        exportCsv(CSV_COLUMNS, entries, cashBookFileName(report)),
        'Could not export Cash Book CSV.',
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
              className="min-w-[160px]"
              aria-label="Cash account"
              value={filters.accountId}
              onChange={(e) => updateFilters({ accountId: e.target.value })}
            >
              <option value="">Cash in Hand (default)</option>
              {report?.accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </Select>
            <Select
              inputSize="sm"
              className="min-w-[150px]"
              aria-label="Entry type"
              value={filters.entryType}
              onChange={(e) => updateFilters({ entryType: e.target.value })}
            >
              <option value="">All entry types</option>
              {ENTRY_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </Select>
            <Select
              inputSize="sm"
              className="min-w-[130px]"
              aria-label="Voucher type"
              value={filters.voucherType}
              onChange={(e) =>
                updateFilters({ voucherType: (e.target.value || '') as CashBookVoucherType | '' })
              }
            >
              <option value="">All voucher types</option>
              {CASH_BOOK_VOUCHER_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </Select>
            {activeFilters && (
              <Button variant="secondary" size="sm" onClick={clear}>
                Clear
              </Button>
            )}
          </div>
        }
        exportMenu={
          <ExportMenu
            disabled={!report}
            onPdf={() => exportPdf('save')}
            onPrint={() => exportPdf('print')}
            onCsv={exportCsvFile}
          />
        }
        note="Office records use station calendar Entry Date. Shift cash is posted at Shift close; floats and attendant shortages are not ledger receipts. Filters apply to detail rows; balances and daily totals include all entries."
      />
      <DataSection title="Cash Book summary" query={query} shape="cards" placeholderHeight={80}>
        {report && (
          <KpiStrip columns={4}>
            <KpiTile label="Opening balance" value={formatMoney(report.opening)} />
            <KpiTile label="Receipts" value={formatMoney(report.receipts)} />
            <KpiTile label="Payments" value={formatMoney(report.payments)} />
            <KpiTile label="Closing balance" value={formatMoney(report.closing)} />
          </KpiStrip>
        )}
      </DataSection>
      <section className="flex flex-col gap-2">
        <SectionHeader title="Daily entries" />
        <DataSection
          title="Cash Book entries"
          query={query}
          placeholderHeight={180}
          flush
          isEmpty={!!report && (report.accounts.length === 0 || entries.length === 0)}
          empty={
            <div className="p-3">
              <EmptyState
                compact
                icon={<Icon name="book-open" size="md" />}
                title={report?.accounts.length ? 'No cash entries' : 'No cash accounts'}
                description={
                  report?.accounts.length
                    ? 'Ledger entries appear here for the selected period and filters.'
                    : 'Set up Cash in Hand or Petty Cash under Accounts to see this report.'
                }
              />
            </div>
          }
        >
          <InteractiveTable
            bare
            dense
            columns={DETAIL_COLUMNS}
            rows={entries}
            rowKey={(row) => row.id}
            title="cash book entries"
          />
        </DataSection>
      </section>
      <section className="flex flex-col gap-2">
        <SectionHeader title="Day-wise summary" />
        <DataSection
          title="Cash Book by day"
          query={query}
          placeholderHeight={180}
          flush
          isEmpty={!!report && (report.accounts.length === 0 || report.days.length === 0)}
          empty={
            <div className="p-3">
              <EmptyState
                compact
                icon={<Icon name="calendar" size="md" />}
                title={report?.accounts.length ? 'No days in this period' : 'No cash accounts'}
                description={
                  report?.accounts.length
                    ? 'Choose another reporting period.'
                    : 'Set up Cash in Hand or Petty Cash under Accounts to see this report.'
                }
              />
            </div>
          }
        >
          {report && (
            <InteractiveTable
              bare
              dense
              columns={SUMMARY_COLUMNS}
              rows={report.days}
              rowKey={(day) => day.date}
              title="cash book day-wise summary"
              totalRow={{
                label: 'Period',
                derive: false,
                values: {
                  opening: report.opening,
                  receipts: report.receipts,
                  payments: report.payments,
                  closing: report.closing,
                },
              }}
            />
          )}
        </DataSection>
      </section>
    </div>
  );
};
