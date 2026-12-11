import React, { useMemo, useState } from 'react';
import {
  LEDGER_TYPES,
  LEDGER_TYPE_LABELS,
  type LedgerReportRow,
  type LedgerSection,
  type LedgerType,
} from '@pump/shared';
import {
  useCustomers,
  useExpenseCategories,
  useFinancialAccounts,
  useIncomeCategories,
  useLedgerReport,
  useStationSuppliers,
} from '../../query/hooks.js';
import {
  DataSection,
  ExportMenu,
  InteractiveTable,
  KpiStrip,
  KpiTile,
  Panel,
  SectionHeader,
  Select,
  computeRange,
  type DateRange,
  type TableColumn,
} from '../../pump-ds/index.js';
import { InfoTip } from '../primitives/InfoTip.js';
import { Combobox } from '../primitives/Combobox.js';
import { ReportRangeBar } from './ReportRangeBar.js';
import { useRunTask } from '../../utils/runTask.js';
import { exportCsv, type CsvColumn } from '../../services/exportCsv.js';
import { formatMoney } from '../../utils/format.js';
import {
  generateLedgerReportPdf,
  ledgerReportFileName,
} from '../../services/reports/ledgerReportPdf.js';
import type { PdfOutput } from '../../services/exportPdf.js';

export interface LedgerReportPanelProps {
  selectedStation: { id: string; name?: string; settings?: Record<string, unknown> } | null;
}

const TYPE_OPTIONS: Array<{ value: LedgerType; label: string }> = LEDGER_TYPES.map((value) => ({
  value,
  label: LEDGER_TYPE_LABELS[value],
}));

const CSV_COLUMNS: CsvColumn<LedgerReportRow & { ledger: string; ledgerType: string }>[] = [
  { header: 'Ledger type', value: (r) => r.ledgerType },
  { header: 'Ledger', value: (r) => r.ledger },
  { header: 'Date', value: (r) => r.date },
  { header: 'Voucher no', value: (r) => r.voucherNo },
  { header: 'Particulars', value: (r) => r.particulars },
  { header: 'Detail', value: (r) => r.detail ?? '' },
  { header: 'Debit / amount', value: (r) => r.debit },
  { header: 'Credit', value: (r) => r.credit },
  { header: 'Running balance', value: (r) => r.balance ?? '' },
];

function tableColumns(l: LedgerSection): TableColumn<LedgerReportRow>[] {
  const two = l.columns.credit !== null;
  return [
    { id: 'date', header: 'Date', kind: 'date', value: (r) => r.date, sortable: false },
    {
      id: 'voucherNo',
      header: 'Voucher no',
      kind: 'text',
      value: (r) => r.voucherNo,
      sortable: false,
    },
    {
      id: 'particulars',
      header: 'Particulars',
      kind: 'text',
      value: (r) => r.particulars,
      text: (r) => [r.particulars, r.detail].filter(Boolean).join(' · '),
      cell: (r) => (
        <span className="flex flex-col leading-tight">
          <span>{r.particulars}</span>
          {r.detail ? <span className="text-[12px] text-ink-muted">{r.detail}</span> : null}
        </span>
      ),
      sortable: false,
    },
    {
      id: 'debit',
      header: l.columns.debit,
      kind: 'money',
      value: (r) => r.debit,
      sortable: false,
    },
    ...(two
      ? [
          {
            id: 'credit',
            header: l.columns.credit ?? 'Credit',
            kind: 'money' as const,
            value: (r: LedgerReportRow) => r.credit,
            sortable: false,
          },
        ]
      : []),
    {
      id: 'balance',
      header: l.columns.balance,
      kind: 'money',
      value: (r) => r.balance ?? 0,
      text: (r) => formatMoney(r.balance ?? 0),
      cell: (r) => (
        <span className={(r.balance ?? 0) < 0 ? 'text-danger-fg' : 'text-ink-strong'}>
          {formatMoney(r.balance ?? 0)}
        </span>
      ),
      total: false,
      sortable: false,
    },
  ];
}

/** R11 Ledger Report — any money account, party or expense/income head, period-scoped. */
export const LedgerReportPanel: React.FC<LedgerReportPanelProps> = ({ selectedStation }) => {
  const stationId = selectedStation?.id ?? null;
  const s = selectedStation?.settings ?? {};
  const clock = useMemo(
    () => ({
      timeZone: s.timezone as string | undefined,
      dayStartsAt: s.business_day_starts_at as string | undefined,
    }),
    [s.timezone, s.business_day_starts_at],
  );

  const [ledgerType, setLedgerType] = useState<LedgerType>('account');
  const [ledgerSelection, setLedgerSelection] = useState<{
    stationId: string | null;
    ledgerId: string;
  }>({ stationId, ledgerId: '' });
  const [range, setRange] = useState<DateRange>(() => computeRange('this-month', clock));
  const ledgerId = ledgerSelection.stationId === stationId ? ledgerSelection.ledgerId : '';
  const setLedgerId = (nextLedgerId: string) =>
    setLedgerSelection({ stationId, ledgerId: nextLedgerId });

  const { data: accounts } = useFinancialAccounts(stationId, { enabled: ledgerType === 'account' });
  const { data: customers } = useCustomers(true, { enabled: ledgerType === 'customer' });
  const { data: suppliers } = useStationSuppliers(stationId, true, {
    enabled: ledgerType === 'supplier',
  });
  const { data: expenseCategories } = useExpenseCategories({ enabled: ledgerType === 'expense' });
  const { data: incomeCategories } = useIncomeCategories({ enabled: ledgerType === 'income' });

  const ledgerOptions = useMemo(() => {
    const source =
      ledgerType === 'account'
        ? accounts
        : ledgerType === 'customer'
          ? customers
          : ledgerType === 'supplier'
            ? suppliers
            : ledgerType === 'expense'
              ? expenseCategories
              : incomeCategories;
    return (source ?? []).map((option: { id: string; name: string }) => ({
      value: option.id,
      label: option.name,
    }));
  }, [accounts, customers, expenseCategories, incomeCategories, ledgerType, suppliers]);

  const query = useLedgerReport({
    stationId,
    ledgerType,
    ledgerId,
    from: range.from,
    to: range.to,
  });
  const report = query.data;
  const ledger = report?.ledgers[0] ?? null;
  const runTask = useRunTask();
  const [downloading, setDownloading] = useState(false);

  const exportPdf = (output: PdfOutput = 'save') => {
    if (!report) return;
    setDownloading(true);
    runTask(
      generateLedgerReportPdf(selectedStation, report, output).finally(() => setDownloading(false)),
      output === 'print' ? 'Could not print the Ledger Report.' : 'Could not export Ledger PDF.',
    );
  };

  const exportCsvFile = () => {
    if (!report) return;
    const ledgerTypeLabel = LEDGER_TYPE_LABELS[ledgerType];
    const rows = report.ledgers.flatMap((l) =>
      l.rows.map((r) => ({ ...r, ledger: l.name, ledgerType: ledgerTypeLabel })),
    );
    runTask(
      exportCsv(CSV_COLUMNS, rows, ledgerReportFileName(report)),
      'Could not export Ledger CSV.',
    );
  };

  const periodTotals = ledger?.totals ?? { debit: 0, credit: 0 };
  const closing = ledger?.closing ?? ledger?.opening ?? 0;
  const opening = ledger?.opening ?? 0;
  const kpiItems = ledger
    ? [
        { l: ledger.openingLabel, v: formatMoney(opening) },
        { l: ledger.columns.debit, v: formatMoney(periodTotals.debit) },
        ...(ledger.columns.credit
          ? [{ l: ledger.columns.credit, v: formatMoney(periodTotals.credit) }]
          : []),
        { l: `Closing · ${ledger.columns.balance}`, v: formatMoney(closing) },
      ]
    : [];

  return (
    <div className="flex flex-col gap-4">
      <ReportRangeBar
        value={range}
        onChange={setRange}
        clock={clock}
        filters={
          <>
            <Select
              inputSize="sm"
              className="min-w-[150px]"
              aria-label="Ledger type"
              value={ledgerType}
              onChange={(event) => {
                const next = LEDGER_TYPES.find((type) => type === event.target.value);
                if (!next) return;
                setLedgerType(next);
                setLedgerId('');
              }}
            >
              {TYPE_OPTIONS.map((type) => (
                <option key={type.value} value={type.value}>
                  {type.label}
                </option>
              ))}
            </Select>
            <div className="w-[260px]">
              <Combobox
                options={ledgerOptions}
                value={ledgerId}
                onChange={setLedgerId}
                placeholder={`Select ${ledgerType === 'account' ? 'ledger' : ledgerType}…`}
                emptyMessage="No ledgers found"
              />
            </div>
          </>
        }
        exportMenu={
          <ExportMenu
            disabled={!report || downloading}
            onPdf={() => exportPdf('save')}
            onPrint={() => exportPdf('print')}
            onCsv={exportCsvFile}
          />
        }
        info={
          <InfoTip label="About this ledger" placement="bottom">
            {ledger?.caption ??
              'Opening, running balance and closing for one ledger in the period.'}
          </InfoTip>
        }
      />

      {!ledgerId ? (
        <Panel>
          <p className="m-0 text-[13px] text-ink-muted">Select a ledger to load its report.</p>
        </Panel>
      ) : (
        <>
          <section className="flex flex-col gap-2">
            <DataSection
              title="ledger report totals"
              query={query}
              enabled
              shape="cards"
              placeholderHeight={90}
            >
              <KpiStrip columns="auto">
                {kpiItems.map((item) => (
                  <KpiTile key={item.l} label={item.l} value={item.v} />
                ))}
              </KpiStrip>
            </DataSection>
          </section>

          <section className="flex flex-col gap-2">
            <SectionHeader
              title={ledger ? `${ledger.kind} ledger — ${ledger.name}` : 'Ledger'}
              subtitle={ledger?.period}
            />
            <DataSection
              title="ledger report"
              query={query}
              enabled
              shape="bare"
              placeholderHeight={240}
            >
              {ledger && (
                <Panel flush>
                  <ReportTable ledger={ledger} />
                </Panel>
              )}
            </DataSection>
          </section>
        </>
      )}
    </div>
  );
};

function ReportTable({ ledger }: { ledger: LedgerSection }) {
  return (
    <InteractiveTable
      bare
      dense
      columns={tableColumns(ledger)}
      rows={ledger.rows}
      rowKey={(row, index) => `${row.date}:${row.voucherNo}:${index}`}
      totalRow={{
        derive: false,
        label: 'Total for period',
        values: {
          debit: ledger.totals?.debit ?? 0,
          ...(ledger.columns.credit ? { credit: ledger.totals?.credit ?? 0 } : {}),
        },
      }}
      emptyMessage="No transactions in this period. Opening and closing balance are shown above."
    />
  );
}
