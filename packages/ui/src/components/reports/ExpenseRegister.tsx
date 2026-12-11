import React, { useMemo, useState } from 'react';
import {
  HEAD_NATURE_LABEL,
  type ExpenseReportAccountTotal,
  type ExpenseReportEntry,
  type ExpenseReportHeadTotal,
  type HeadNature,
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
import { useExpenseCategories, useExpenseReport, useFundingAccounts } from '../../query/hooks.js';
import { exportCsv, type CsvColumn } from '../../services/exportCsv.js';
import {
  expenseReportFileName,
  generateExpenseReportPdf,
} from '../../services/reports/expenseReportPdf.js';
import { CategoryAnalytics } from '../expenses/CategoryAnalytics.js';
import { useRunTask } from '../../utils/runTask.js';
import { formatMoney, formatPercent } from '../../utils/format.js';
import { isFeatureEnabled } from '../../utils/featureFlags.js';

export interface ExpenseRegisterProps {
  selectedStation: { id: string; name?: string; settings?: Record<string, unknown> } | null;
  /** R12 requires `reports.view`; flag-off legacy rendering keeps its existing behavior. */
  canViewReports?: boolean;
}

type TypeFilter = '' | HeadNature;

const REGISTER_COLUMNS: TableColumn<ExpenseReportEntry>[] = [
  { id: 'date', header: 'Date', kind: 'date', value: (entry) => entry.date },
  { id: 'head', header: 'Head', kind: 'text', value: (entry) => entry.head },
  {
    id: 'type',
    header: 'Type',
    kind: 'text',
    value: (entry) => HEAD_NATURE_LABEL[entry.type],
  },
  {
    id: 'payee',
    header: 'Payee / description',
    kind: 'text',
    value: (entry) => entry.payee || '—',
  },
  { id: 'account', header: 'Funding account', kind: 'text', value: (entry) => entry.account },
  { id: 'amount', header: 'Amount', kind: 'money', value: (entry) => entry.amount },
];

const CSV_COLUMNS: CsvColumn<ExpenseReportEntry>[] = [
  { header: 'Date', value: (entry) => entry.date },
  { header: 'Head', value: (entry) => entry.head },
  { header: 'Type', value: (entry) => HEAD_NATURE_LABEL[entry.type] },
  { header: 'Payee / description', value: (entry) => entry.payee },
  { header: 'Funding account', value: (entry) => entry.account },
  { header: 'Amount', value: (entry) => entry.amount },
];

const HEAD_SUMMARY_COLUMNS: TableColumn<ExpenseReportHeadTotal>[] = [
  { id: 'head', header: 'Head', kind: 'text', value: (row) => row.head },
  {
    id: 'type',
    header: 'Type',
    kind: 'text',
    value: (row) => HEAD_NATURE_LABEL[row.type],
  },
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

const ACCOUNT_COLUMNS: TableColumn<ExpenseReportAccountTotal>[] = [
  { id: 'account', header: 'Funding account', kind: 'text', value: (row) => row.account },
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

/** R12 Expense Report (#747); the shared legacy view stays in place until `reports.wave6`. */
const ExpenseReportRegister: React.FC<ExpenseRegisterProps> = ({ selectedStation }) => {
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
  const expenseQ = useExpenseReport({
    stationId,
    from: range.from,
    to: range.to,
    headId: headId || undefined,
    type: type || undefined,
    fundingAccountId: fundingAccountId || undefined,
  });
  const headsQ = useExpenseCategories();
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

  const report = expenseQ.data;
  const registerGroups = useMemo<TableGroup<ExpenseReportEntry>[]>(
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
          values: { amount: group.subtotal },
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
      exportCsv(CSV_COLUMNS, report.entries, expenseReportFileName(range)),
      'Could not export Expense Report CSV.',
    );
  };
  const onPdf = (): void => {
    if (!report) return;
    runExport(
      generateExpenseReportPdf(selectedStation, report, 'save'),
      'Could not generate Expense Report PDF.',
    );
  };
  const onPrint = (): void => {
    if (!report) return;
    runExport(
      generateExpenseReportPdf(selectedStation, report, 'print'),
      'Could not print Expense Report.',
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
              aria-label="Funding account"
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
            aria-label="Export Expense Report"
          />
        }
        note="Expenses by head with per-head subtotals; Direct / Indirect / Grand totals; Funding Account totals. Entry Date, not Business Day or Shift; VOIDED records excluded. Head type is read live."
      />

      <DataSection
        title="Expense Report"
        query={expenseQ}
        placeholderHeight={260}
        flush
        shape="cards"
        isEmpty={!report || report.entries.length === 0}
        empty={
          <div className="p-3">
            <EmptyState
              compact
              title="No expenses"
              description="No Expenses in this period match the filters."
            />
          </div>
        }
      >
        {report && (
          <div className="flex flex-col gap-4 p-3">
            <KpiStrip columns="auto">
              <KpiTile label="Direct expenses" value={formatMoney(report.totals.direct)} />
              <KpiTile label="Indirect expenses" value={formatMoney(report.totals.indirect)} />
              <KpiTile label="Grand total" value={formatMoney(report.totals.grand)} />
              <KpiTile label="Direct share" value={formatPercent(report.totals.directShare)} />
            </KpiStrip>

            <section className="flex flex-col gap-2">
              <SectionHeader title="Expenses by head" />
              <Panel flush>
                <GroupedTable
                  columns={REGISTER_COLUMNS}
                  groups={registerGroups}
                  rowKey={(entry, index) => entry.id || String(index)}
                  totalRow={{
                    label: 'Grand total',
                    values: { amount: report.totals.grand },
                    derive: false,
                  }}
                  label="Expenses by head with subtotals"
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
                    values: { amount: report.totals.grand },
                    cells: { entries: String(report.totals.entries) },
                    texts: { entries: String(report.totals.entries) },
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
                    values: { amount: report.totals.grand },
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

/** Existing Expense register until Wave 6; R12 Expense Report once `reports.wave6` + `reports.view`. */
export const ExpenseRegister: React.FC<ExpenseRegisterProps> = ({
  selectedStation,
  canViewReports = true,
}) => {
  const expenseReportWaveEnabled = isFeatureEnabled('reports.wave6');
  if (!expenseReportWaveEnabled) return <CategoryAnalytics selectedStation={selectedStation} />;
  if (!canViewReports) return null;
  return <ExpenseReportRegister selectedStation={selectedStation} />;
};
