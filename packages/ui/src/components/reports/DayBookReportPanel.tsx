import React, { useState } from 'react';
import {
  DAY_BOOK_VOUCHER_TYPES,
  resolveEntryDate,
  type DayBookEntry,
  type DayBookSummary,
  type DayBookVoucherType,
} from '@pump/shared';
import { useDayBookReport, useFinancialAccounts } from '../../query/hooks.js';
import {
  DataSection,
  EmptyState,
  ExportMenu,
  Icon,
  InteractiveTable,
  KpiStrip,
  KpiTile,
  SectionHeader,
  Select,
  SearchInput,
  Panel,
  ControlBar,
  type TableColumn,
} from '../../pump-ds/index.js';
import { DayPicker } from './DayPicker.js';
import { useRunTask } from '../../utils/runTask.js';
import { exportCsv, type CsvColumn } from '../../services/exportCsv.js';
import type { PdfOutput } from '../../services/exportPdf.js';
import { dayBookFileName, generateDayBookPdf } from '../../services/reports/dayBookPdf.js';
import { formatMoney, formatBusinessDate } from '../../utils/format.js';

export interface DayBookReportPanelProps {
  selectedStation: { id: string; name?: string; settings?: Record<string, unknown> } | null;
}

const DETAIL_COLUMNS: TableColumn<DayBookEntry>[] = [
  { id: 'time', header: 'Time', kind: 'text', value: (row) => row.time },
  { id: 'type', header: 'Voucher type', kind: 'text', value: (row) => row.type },
  { id: 'voucher', header: 'Voucher no', kind: 'text', value: (row) => row.voucherNo },
  { id: 'shift', header: 'Shift', kind: 'text', value: (row) => row.shift ?? '' },
  { id: 'party', header: 'Party / Account', kind: 'text', value: (row) => row.party },
  {
    id: 'particulars',
    header: 'Particulars',
    kind: 'text',
    value: (row) => row.particulars,
    cell: (row) => (
      <div className="min-w-0">
        <div>{row.particulars}</div>
        {row.detail ? <div className="text-xs text-ink-muted">{row.detail}</div> : null}
      </div>
    ),
  },
  {
    id: 'debit',
    header: 'Debit · in',
    kind: 'money',
    value: (row) => row.debit ?? 0,
    cell: (row) => (row.debit == null ? '' : formatMoney(row.debit)),
  },
  {
    id: 'credit',
    header: 'Credit · out',
    kind: 'money',
    value: (row) => row.credit ?? 0,
    cell: (row) => (row.credit == null ? '' : formatMoney(row.credit)),
  },
];

const SUMMARY_COLUMNS: TableColumn<DayBookSummary>[] = [
  { id: 'type', header: 'Voucher type', kind: 'text', value: (row) => row.type },
  { id: 'world', header: 'World', kind: 'text', value: (row) => row.world },
  { id: 'entries', header: 'Entries', kind: 'text', value: (row) => String(row.entries) },
  { id: 'debit', header: 'Debit · in', kind: 'money', value: (row) => row.debit },
  { id: 'credit', header: 'Credit · out', kind: 'money', value: (row) => row.credit },
];

const CSV_COLUMNS: CsvColumn<DayBookEntry>[] = [
  { header: 'Time', value: (row) => row.time },
  { header: 'Voucher type', value: (row) => row.type },
  { header: 'Voucher no', value: (row) => row.voucherNo },
  { header: 'Shift', value: (row) => row.shift ?? '' },
  { header: 'Party / Account', value: (row) => row.party },
  { header: 'Particulars', value: (row) => row.particulars },
  { header: 'Debit', value: (row) => row.debit ?? '' },
  { header: 'Credit', value: (row) => row.credit ?? '' },
];

export const DayBookReportPanel: React.FC<DayBookReportPanelProps> = ({ selectedStation }) => {
  const settings = selectedStation?.settings ?? {};
  const timeZone = typeof settings.timezone === 'string' ? settings.timezone : 'Asia/Kolkata';
  const [today] = useState(() => resolveEntryDate({ timeZone }));
  const [date, setDate] = useState(today);
  const [voucherType, setVoucherType] = useState<DayBookVoucherType | ''>('');
  const [party, setParty] = useState('');
  const [accountId, setAccountId] = useState('');
  const [accountName, setAccountName] = useState('');
  const accountsQuery = useFinancialAccounts(selectedStation?.id);
  const runTask = useRunTask();
  const query = useDayBookReport({
    stationId: selectedStation?.id,
    date,
    voucherType: voucherType || undefined,
    party: party.trim() || undefined,
    accountId: accountId || undefined,
    accountName: accountName || undefined,
  });
  const report = query.data;
  const entries = report ? [...report.forecourt, ...report.office] : [];

  const exportPdf = (output: PdfOutput) => {
    if (report)
      runTask(
        generateDayBookPdf(selectedStation, report, output),
        'Could not export Day Book PDF.',
      );
  };
  const exportCsvFile = () => {
    if (report)
      runTask(
        exportCsv(CSV_COLUMNS, entries, dayBookFileName(report)),
        'Could not export Day Book CSV.',
      );
  };

  return (
    <div className="flex flex-col gap-4">
      <SectionHeader
        title="Day Book"
        subtitle={formatBusinessDate(date)}
        controls={{
          range: (
            <DayPicker value={date} onChange={setDate} max={today} aria-label="Day Book date" />
          ),
          actions: (
            <ExportMenu
              disabled={!report}
              onPdf={() => exportPdf('save')}
              onPrint={() => exportPdf('print')}
              onCsv={exportCsvFile}
            />
          ),
        }}
      />
      <ControlBar
        search={
          <SearchInput
            inputSize="sm"
            aria-label="Account or party"
            placeholder="Account or party"
            value={party}
            onChange={setParty}
          />
        }
        filters={
          <>
            <Select
              inputSize="sm"
              className="min-w-[170px]"
              aria-label="Financial account"
              value={accountId}
              onChange={(event) => {
                setAccountId(event.target.value);
                const account = (accountsQuery.data ?? []).find(
                  (item: { id: string; name: string }) => item.id === event.target.value,
                );
                setAccountName(account?.name ?? '');
              }}
            >
              <option value="">All accounts</option>
              {accountsQuery.isError && (
                <option value="" disabled>
                  Could not load accounts
                </option>
              )}
              {(accountsQuery.data ?? []).map((account: { id: string; name: string }) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </Select>
            <Select
              inputSize="sm"
              className="min-w-[150px]"
              aria-label="Voucher type"
              value={voucherType}
              onChange={(event) =>
                setVoucherType(
                  DAY_BOOK_VOUCHER_TYPES.find((type) => type === event.target.value) ?? '',
                )
              }
            >
              <option value="">All voucher types</option>
              {DAY_BOOK_VOUCHER_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </Select>
          </>
        }
      />

      <DataSection title="Day Book summary" query={query} shape="cards" placeholderHeight={80}>
        {report && (
          <KpiStrip columns={4}>
            <KpiTile label="Sales (incl. credit)" value={formatMoney(report.kpis.sales)} />
            <KpiTile
              label="Collections + income"
              value={formatMoney(report.kpis.collectionsIncome)}
            />
            <KpiTile label="Purchases" value={formatMoney(report.kpis.purchases)} />
            <KpiTile
              label="Expenses + supplier payments"
              value={formatMoney(report.kpis.expensesSupplierPayments)}
            />
          </KpiStrip>
        )}
      </DataSection>

      <section className="flex flex-col gap-2">
        <SectionHeader title="Register" />
        <DataSection
          title="Day Book entries"
          query={query}
          placeholderHeight={220}
          flush
          isEmpty={!!report && entries.length === 0}
          empty={
            <div className="p-3">
              <EmptyState
                compact
                icon={<Icon name="book-open" size="md" />}
                title="No vouchers"
                description="No forecourt, office or stock vouchers match this date and filters."
              />
            </div>
          }
        >
          {report && (
            <div className="flex flex-col gap-4 p-3">
              <section className="flex flex-col gap-2">
                <SectionHeader title="Forecourt" />
                <Panel flush>
                  <InteractiveTable
                    bare
                    dense
                    columns={DETAIL_COLUMNS}
                    rows={report.forecourt}
                    rowKey={(row) => row.id}
                    title="forecourt day book entries"
                    totalRow={{
                      label: 'Forecourt subtotal',
                      derive: false,
                      values: { debit: report.forecourtDebit, credit: report.forecourtCredit },
                    }}
                  />
                </Panel>
              </section>
              <section className="flex flex-col gap-2">
                <SectionHeader title="Office & stock" />
                <Panel flush>
                  <InteractiveTable
                    bare
                    dense
                    columns={DETAIL_COLUMNS}
                    rows={report.office}
                    rowKey={(row) => row.id}
                    title="office and stock day book entries"
                    totalRow={{
                      label: 'Office & stock subtotal',
                      derive: false,
                      values: { debit: report.officeDebit, credit: report.officeCredit },
                    }}
                  />
                </Panel>
              </section>
            </div>
          )}
        </DataSection>
      </section>

      <section className="flex flex-col gap-2">
        <SectionHeader title="Day totals by voucher type" />
        <DataSection title="Day Book totals" query={query} placeholderHeight={220} flush>
          {report && (
            <Panel flush>
              <InteractiveTable
                bare
                dense
                columns={SUMMARY_COLUMNS}
                rows={report.summary}
                rowKey={(row) => row.type}
                title="day book totals"
                totalRow={{
                  label: 'Day total',
                  derive: false,
                  values: {
                    entries: entries.length,
                    debit: report.totalDebit,
                    credit: report.totalCredit,
                  },
                }}
              />
            </Panel>
          )}
        </DataSection>
      </section>
    </div>
  );
};
