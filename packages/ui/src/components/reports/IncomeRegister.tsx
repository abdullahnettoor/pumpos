import React, { useMemo, useState } from 'react';
import {
  HEAD_NATURE_LABEL,
  type HeadNature,
  type IncomeReportAccountTotal,
  type IncomeReportEntry,
  type IncomeReportHeadTotal,
} from '@pump/shared';
import {
  DataSection,
  EmptyState,
  ExportMenu,
  GroupedTable,
  InteractiveTable,
  KpiStrip,
  KpiTile,
  Panel,
  SectionHeader,
  Select,
  computeRange,
  type DateRange,
  type TableColumn,
  type TableGroup,
} from '../../pump-ds/index.js';
import { ReportRangeBar } from './ReportRangeBar.js';
import { useFundingAccounts, useIncomeCategories, useIncomeReport } from '../../query/hooks.js';
import { exportCsv, type CsvColumn } from '../../services/exportCsv.js';
import {
  generateIncomeReportPdf,
  incomeReportFileName,
} from '../../services/reports/incomeReportPdf.js';
import { useRunTask } from '../../utils/runTask.js';
import { formatMoney, formatPercent } from '../../utils/format.js';
import { isFeatureEnabled } from '../../utils/featureFlags.js';

export interface IncomeRegisterProps {
  selectedStation: { id: string; name?: string; settings?: Record<string, unknown> } | null;
  /** R13 requires `reports.view`; hidden reports render nothing. */
  canViewReports?: boolean;
}

type TypeFilter = '' | HeadNature;

const REGISTER_COLUMNS: TableColumn<IncomeReportEntry>[] = [
  { id: 'date', header: 'Date', kind: 'date', value: (entry) => entry.date },
  { id: 'head', header: 'Head', kind: 'text', value: (entry) => entry.head },
  {
    id: 'type',
    header: 'Type',
    kind: 'text',
    value: (entry) => HEAD_NATURE_LABEL[entry.type],
  },
  {
    id: 'payer',
    header: 'Payer',
    kind: 'text',
    value: (entry) => entry.payer || '—',
  },
  { id: 'account', header: 'Funding Account', kind: 'text', value: (entry) => entry.account },
  { id: 'taxable', header: 'Taxable', kind: 'money', value: (entry) => entry.taxable },
  { id: 'gst', header: 'GST', kind: 'money', value: (entry) => entry.gst },
  { id: 'amount', header: 'Amount', kind: 'money', value: (entry) => entry.amount },
];

const CSV_COLUMNS: CsvColumn<IncomeReportEntry>[] = [
  { header: 'Date', value: (entry) => entry.date },
  { header: 'Head', value: (entry) => entry.head },
  { header: 'Type', value: (entry) => HEAD_NATURE_LABEL[entry.type] },
  { header: 'Payer', value: (entry) => entry.payer },
  { header: 'Funding Account', value: (entry) => entry.account },
  { header: 'Taxable', value: (entry) => entry.taxable },
  { header: 'GST', value: (entry) => entry.gst },
  { header: 'Amount', value: (entry) => entry.amount },
];

const HEAD_SUMMARY_COLUMNS: TableColumn<IncomeReportHeadTotal>[] = [
  { id: 'head', header: 'Head', kind: 'text', value: (row) => row.head },
  {
    id: 'type',
    header: 'Type',
    kind: 'text',
    value: (row) => HEAD_NATURE_LABEL[row.type],
  },
  { id: 'entries', header: 'Entries', kind: 'text', value: (row) => row.entries },
  { id: 'taxable', header: 'Taxable', kind: 'money', value: (row) => row.taxable },
  { id: 'gst', header: 'GST', kind: 'money', value: (row) => row.gst },
  { id: 'amount', header: 'Amount', kind: 'money', value: (row) => row.amount },
  {
    id: 'share',
    header: 'Share',
    kind: 'text',
    value: (row) => row.share,
    cell: (row) => formatPercent(row.share),
  },
];

const ACCOUNT_COLUMNS: TableColumn<IncomeReportAccountTotal>[] = [
  { id: 'account', header: 'Funding Account', kind: 'text', value: (row) => row.account },
  { id: 'entries', header: 'Entries', kind: 'text', value: (row) => row.entries },
  { id: 'amount', header: 'Amount', kind: 'money', value: (row) => row.amount },
  {
    id: 'share',
    header: 'Share',
    kind: 'text',
    value: (row) => row.share,
    cell: (row) => formatPercent(row.share),
  },
];

/** R13 Income Report (#748). */
const IncomeReportRegister: React.FC<IncomeRegisterProps> = ({ selectedStation }) => {
  const runTask = useRunTask();
  const timeZone =
    typeof selectedStation?.settings?.timezone === 'string'
      ? selectedStation.settings.timezone
      : undefined;
  const clock = useMemo(() => ({ timeZone }), [timeZone]);
  const [range, setRange] = useState<DateRange>(() => computeRange('this-month', clock));
  const [headId, setHeadId] = useState('');
  const [type, setType] = useState<TypeFilter>('');
  const [fundingAccountId, setFundingAccountId] = useState('');

  const stationId = selectedStation?.id ?? null;
  const incomeQ = useIncomeReport({
    stationId,
    from: range.from,
    to: range.to,
    headId: headId || undefined,
    type: type || undefined,
    fundingAccountId: fundingAccountId || undefined,
  });
  const headsQ = useIncomeCategories();
  const accountsQ = useFundingAccounts(stationId);

  const heads = useMemo(
    () =>
      (headsQ.data ?? [])
        .map((head: { id: string; name?: string }) => ({
          id: head.id,
          name: head.name || 'General',
        }))
        .sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)),
    [headsQ.data],
  );
  const accounts = useMemo(
    () =>
      (accountsQ.data ?? [])
        .map((account) => ({ id: account.id, name: account.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [accountsQ.data],
  );

  const report = incomeQ.data;
  const registerGroups = useMemo<TableGroup<IncomeReportEntry>[]>(
    () =>
      (report?.registerGroups ?? []).map((group) => ({
        key: group.headId,
        header: (
          <span>
            {group.head} · {HEAD_NATURE_LABEL[group.type]}
          </span>
        ),
        rows: group.entries,
        subtotal: {
          label: `${group.head} subtotal`,
          values: { taxable: group.taxable, gst: group.gst, amount: group.amount },
          derive: false,
        },
      })),
    [report],
  );

  const canExport = !!report && report.entries.length > 0;
  const runExport = (task: Promise<void>, message: string): void => runTask(task, message);

  const onCsv = (): void => {
    if (!report) return;
    runExport(
      exportCsv(CSV_COLUMNS, report.entries, incomeReportFileName(range)),
      'Could not export Income Report CSV.',
    );
  };
  const onPdf = (): void => {
    if (!report) return;
    runExport(
      generateIncomeReportPdf(selectedStation, report, 'save'),
      'Could not generate Income Report PDF.',
    );
  };
  const onPrint = (): void => {
    if (!report) return;
    runExport(
      generateIncomeReportPdf(selectedStation, report, 'print'),
      'Could not print Income Report.',
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <ReportRangeBar
        value={range}
        onChange={setRange}
        clock={clock}
        filters={
          <>
            <Select
              aria-label="Head"
              value={headId}
              onChange={(event) => setHeadId(event.target.value)}
            >
              <option value="">All heads</option>
              {heads.map((head: { id: string; name: string }) => (
                <option key={head.id} value={head.id}>
                  {head.name}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Type"
              value={type}
              onChange={(event) => setType(event.target.value as TypeFilter)}
            >
              <option value="">All types</option>
              <option value="DIRECT">Direct</option>
              <option value="INDIRECT">Indirect</option>
            </Select>
            <Select
              aria-label="Funding Account"
              value={fundingAccountId}
              onChange={(event) => setFundingAccountId(event.target.value)}
            >
              <option value="">All Funding Accounts</option>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </Select>
          </>
        }
        exportMenu={
          <ExportMenu
            onCsv={canExport ? onCsv : undefined}
            onPdf={canExport ? onPdf : undefined}
            onPrint={canExport ? onPrint : undefined}
            aria-label="Export Income Report"
          />
        }
        note="Income by head with taxable, GST and total; Direct / Indirect / Grand totals; Funding Account totals. Entry Date, not Business Day or Shift; VOIDED records excluded. Head type is read live. Customer Collections are not income."
      />

      <DataSection
        title="Income Report"
        query={incomeQ}
        placeholderHeight={260}
        flush
        shape="cards"
        isEmpty={!report || report.entries.length === 0}
        empty={
          <div className="p-3">
            <EmptyState
              compact
              title="No income"
              description="No income in this period matches the filters."
            />
          </div>
        }
      >
        {report && (
          <div className="flex flex-col gap-4 p-3">
            <KpiStrip columns="auto">
              <KpiTile label="Total income" value={formatMoney(report.totals.grand.amount)} />
              <KpiTile label="Direct income" value={formatMoney(report.totals.direct.amount)} />
              <KpiTile label="Indirect income" value={formatMoney(report.totals.indirect.amount)} />
              <KpiTile label="GST collected" value={formatMoney(report.totals.grand.gst)} />
            </KpiStrip>

            <KpiStrip columns="auto">
              <KpiTile
                label="Taxable at 18% GST"
                value={formatMoney(report.totals.taxableAt18Gst)}
              />
            </KpiStrip>

            <section className="flex flex-col gap-2">
              <SectionHeader title="Direct / Indirect totals" />
              <KpiStrip columns="auto">
                <KpiTile label="Direct taxable" value={formatMoney(report.totals.direct.taxable)} />
                <KpiTile label="Direct GST" value={formatMoney(report.totals.direct.gst)} />
                <KpiTile
                  label="Indirect taxable"
                  value={formatMoney(report.totals.indirect.taxable)}
                />
                <KpiTile label="Indirect GST" value={formatMoney(report.totals.indirect.gst)} />
              </KpiStrip>
            </section>

            <section className="flex flex-col gap-2">
              <SectionHeader title="Income by head" />
              <Panel flush>
                <GroupedTable
                  columns={REGISTER_COLUMNS}
                  groups={registerGroups}
                  rowKey={(entry, index) => entry.id || String(index)}
                  totalRow={{
                    label: 'Grand total',
                    values: {
                      taxable: report.totals.grand.taxable,
                      gst: report.totals.grand.gst,
                      amount: report.totals.grand.amount,
                    },
                    derive: false,
                  }}
                  label="Income by head with subtotals"
                />
              </Panel>
            </section>

            <section className="flex flex-col gap-2">
              <SectionHeader title="Summary by head" />
              <Panel flush>
                <InteractiveTable
                  bare
                  dense
                  columns={HEAD_SUMMARY_COLUMNS}
                  rows={report.byHead}
                  rowKey={(row) => row.headId}
                  totalRow={{
                    label: 'Total',
                    values: {
                      taxable: report.totals.grand.taxable,
                      gst: report.totals.grand.gst,
                      amount: report.totals.grand.amount,
                    },
                    cells: {
                      entries: String(report.totals.entries),
                      share: formatPercent(report.totals.grand.amount > 0 ? 100 : 0),
                    },
                    texts: {
                      entries: String(report.totals.entries),
                      share: formatPercent(report.totals.grand.amount > 0 ? 100 : 0),
                    },
                    derive: false,
                  }}
                  title="Summary by head"
                />
              </Panel>
            </section>

            <section className="flex flex-col gap-2">
              <SectionHeader title="By Funding Account" />
              <Panel flush>
                <InteractiveTable
                  bare
                  dense
                  columns={ACCOUNT_COLUMNS}
                  rows={report.byAccount}
                  rowKey={(row) => row.accountId}
                  totalRow={{
                    label: 'Total',
                    values: { amount: report.totals.grand.amount },
                    cells: {
                      entries: String(report.totals.entries),
                      share: formatPercent(report.totals.grand.amount > 0 ? 100 : 0),
                    },
                    texts: {
                      entries: String(report.totals.entries),
                      share: formatPercent(report.totals.grand.amount > 0 ? 100 : 0),
                    },
                    derive: false,
                  }}
                  title="Funding Account totals"
                />
              </Panel>
            </section>
          </div>
        )}
      </DataSection>
    </div>
  );
};

/** R13 Income Report once `reports.wave6` + `reports.view`. */
export const IncomeRegister: React.FC<IncomeRegisterProps> = ({
  selectedStation,
  canViewReports = true,
}) => {
  if (!isFeatureEnabled('reports.wave6') || !canViewReports) return null;
  return <IncomeReportRegister selectedStation={selectedStation} />;
};
