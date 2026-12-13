import React, { useMemo, useState } from 'react';
import type { ProfitLossLine, ProfitLossMarginLine, ProfitLossStatementReport } from '@pump/shared';
import {
  Chip,
  DataSection,
  EmptyState,
  ExportMenu,
  KpiStrip,
  KpiTile,
  Panel,
  SectionHeader,
  StatementTable,
  computeRange,
  type DateRange,
  type TableColumn,
} from '../../pump-ds/index.js';
import { cn } from '../../pump-ds/lib/cn.js';
import { ReportRangeBar } from './ReportRangeBar.js';
import { useProfitLossReport } from '../../query/hooks.js';
import { exportCsv, type CsvColumn } from '../../services/exportCsv.js';
import { generateProfitLossPdf, profitLossFileName } from '../../services/reports/profitLossPdf.js';
import { useRunTask } from '../../utils/runTask.js';
import { formatMoney, formatPercent, formatSignedMoney } from '../../utils/format.js';

export interface ProfitLossReportViewProps {
  selectedStation: { id: string; name?: string; settings?: Record<string, unknown> } | null;
}

type Sense = 'in' | 'out';

interface DisplayRow {
  id: string;
  kind: 'group' | 'line' | 'subtotal' | 'total' | 'margin';
  label: string;
  detail?: string;
  nowText: string;
  prevText: string;
  changeText: string;
  changePctText: string;
  changeTone?: 'positive' | 'negative';
}

interface CsvStatementRow {
  section: string;
  particulars: string;
  detail: string;
  now: number | string;
  prev: number | string;
  change: number | string;
  changePct: string;
}

const toneFor = (change: number, sense: Sense): 'positive' | 'negative' | undefined => {
  if (sense === 'out' || Math.abs(change) < 0.005) return undefined;
  return change > 0 ? 'positive' : 'negative';
};

const toLineRow = (
  l: ProfitLossLine,
  kind: 'line' | 'subtotal' | 'total',
  sense: Sense,
  idPrefix = '',
): DisplayRow => ({
  id: `${idPrefix}${l.id}`,
  kind,
  label: l.label,
  detail: l.detail,
  nowText: formatMoney(l.now),
  prevText: formatMoney(l.prev),
  changeText: formatSignedMoney(l.change, { symbol: false, plus: true }),
  changePctText:
    l.changePct === null ? '—' : formatPercent(l.changePct, { decimals: 1, plus: true }),
  changeTone: toneFor(l.change, sense),
});

const toMarginRow = (m: ProfitLossMarginLine, id: string): DisplayRow => ({
  id,
  kind: 'margin',
  label: m.label,
  nowText: m.nowPct === null ? '—' : formatPercent(m.nowPct, { decimals: 2 }),
  prevText: m.prevPct === null ? '—' : formatPercent(m.prevPct, { decimals: 2 }),
  changeText:
    m.ptsChange === null
      ? '—'
      : `${formatPercent(m.ptsChange, { decimals: 2, plus: true }).replace('%', '')} pts`,
  changePctText: '',
  changeTone: m.ptsChange === null ? undefined : m.ptsChange >= 0 ? 'positive' : 'negative',
});

function buildTradingDisplayRows(report: ProfitLossStatementReport): DisplayRow[] {
  const t = report.totals;
  return [
    {
      id: 'grp:rev',
      kind: 'group',
      label: 'Revenue',
      detail: 'fuel at pump price (VAT incl.) · products net of GST',
      nowText: '',
      prevText: '',
      changeText: '',
      changePctText: '',
    },
    ...report.revenue.fuel.map((l) => toLineRow(l, 'line', 'in')),
    toLineRow(t.fuelRev, 'subtotal', 'in'),
    ...report.revenue.products.map((l) => toLineRow(l, 'line', 'in')),
    toLineRow(t.prodRev, 'subtotal', 'in'),
    toLineRow(t.revenue, 'total', 'in'),
    {
      id: 'grp:cogs',
      kind: 'group',
      label: 'Cost of sales',
      detail: 'quantity sold × cost price frozen at day close',
      nowText: '',
      prevText: '',
      changeText: '',
      changePctText: '',
    },
    ...report.costOfSales.fuel.map((l) => toLineRow(l, 'line', 'out')),
    toLineRow(t.fuelCost, 'subtotal', 'out'),
    ...report.costOfSales.products.map((l) => toLineRow(l, 'line', 'out')),
    toLineRow(t.prodCost, 'subtotal', 'out'),
    toLineRow(t.cost, 'total', 'out'),
    toLineRow(t.gross, 'total', 'in'),
    toMarginRow(t.grossMargin, 'margin:gross'),
  ];
}

function buildProfitLossDisplayRows(report: ProfitLossStatementReport): DisplayRow[] {
  const t = report.totals;
  return [
    toLineRow({ ...t.gross, label: 'Gross profit (from trading)' }, 'subtotal', 'in', 'lead:'),
    {
      id: 'grp:inc',
      kind: 'group',
      label: 'Other income',
      detail: 'Income Office Records by head, net of GST',
      nowText: '',
      prevText: '',
      changeText: '',
      changePctText: '',
    },
    ...report.otherIncome.map((l) => toLineRow(l, 'line', 'in')),
    toLineRow(t.income, 'subtotal', 'in'),
    {
      id: 'grp:dir',
      kind: 'group',
      label: 'Direct expenses',
      detail: 'by head',
      nowText: '',
      prevText: '',
      changeText: '',
      changePctText: '',
    },
    ...report.directExpenses.map((l) => toLineRow(l, 'line', 'out')),
    toLineRow(t.direct, 'subtotal', 'out'),
    {
      id: 'grp:ind',
      kind: 'group',
      label: 'Indirect expenses',
      detail: 'by head',
      nowText: '',
      prevText: '',
      changeText: '',
      changePctText: '',
    },
    ...report.indirectExpenses.map((l) => toLineRow(l, 'line', 'out')),
    toLineRow(t.indirect, 'subtotal', 'out'),
    toLineRow(t.expenses, 'total', 'out'),
    toLineRow(t.net, 'total', 'in'),
    toMarginRow(t.netMargin, 'margin:net'),
  ];
}

function buildCsvRows(report: ProfitLossStatementReport): CsvStatementRow[] {
  const push = (section: string, l: ProfitLossLine): CsvStatementRow => ({
    section,
    particulars: l.label,
    detail: l.detail ?? '',
    now: l.now,
    prev: l.prev,
    change: l.change,
    changePct: l.changePct === null ? '' : `${l.changePct}%`,
  });
  const pushMargin = (section: string, m: ProfitLossMarginLine): CsvStatementRow => ({
    section,
    particulars: m.label,
    detail: '',
    now: m.nowPct === null ? '—' : `${m.nowPct}%`,
    prev: m.prevPct === null ? '—' : `${m.prevPct}%`,
    change:
      m.ptsChange === null
        ? '—'
        : `${formatPercent(m.ptsChange, { decimals: 2, plus: true }).replace('%', '')} pts`,
    changePct: '',
  });
  const t = report.totals;
  return [
    ...report.revenue.fuel.map((l) => push('Revenue — Fuel', l)),
    push('Revenue', t.fuelRev),
    ...report.revenue.products.map((l) => push('Revenue — Products', l)),
    push('Revenue', t.prodRev),
    push('Revenue', t.revenue),
    ...report.costOfSales.fuel.map((l) => push('Cost of sales — Fuel', l)),
    push('Cost of sales', t.fuelCost),
    ...report.costOfSales.products.map((l) => push('Cost of sales — Products', l)),
    push('Cost of sales', t.prodCost),
    push('Cost of sales', t.cost),
    push('Trading', t.gross),
    pushMargin('Trading', t.grossMargin),
    ...report.otherIncome.map((l) => push('Other income', l)),
    push('Other income', t.income),
    ...report.directExpenses.map((l) => push('Direct expenses', l)),
    push('Direct expenses', t.direct),
    ...report.indirectExpenses.map((l) => push('Indirect expenses', l)),
    push('Indirect expenses', t.indirect),
    push('Expenses', t.expenses),
    push('Net profit', t.net),
    pushMargin('Net profit', t.netMargin),
  ];
}

function makeColumns(nowLabel: string, prevLabel: string): TableColumn<DisplayRow>[] {
  const labelWeight = (row: DisplayRow): string =>
    row.kind === 'group'
      ? 'font-semibold uppercase tracking-wide text-brand'
      : row.kind === 'total' || row.kind === 'subtotal'
        ? 'font-semibold text-ink-strong'
        : row.kind === 'margin'
          ? 'text-ink-muted'
          : 'text-ink-default';

  // Geist Mono ships 400/500 only (no 600 face), so mono figures cap at font-medium.
  const figureWeight = (row: DisplayRow): string =>
    row.kind === 'total' || row.kind === 'subtotal'
      ? 'font-medium text-ink-strong'
      : row.kind === 'margin'
        ? 'text-ink-muted'
        : 'text-ink-default';

  const toneClass = (tone?: 'positive' | 'negative'): string | undefined =>
    tone === 'positive' ? 'text-success-fg' : tone === 'negative' ? 'text-danger-fg' : undefined;

  return [
    {
      id: 'particulars',
      header: 'Particulars',
      kind: 'text',
      value: (r) => r.label,
      cell: (r) => (
        <div className="flex flex-col">
          <span className={labelWeight(r)}>{r.label}</span>
          {r.detail && <span className="text-[12px] text-ink-muted">{r.detail}</span>}
        </div>
      ),
    },
    {
      id: 'now',
      header: `${nowLabel} (₹)`,
      kind: 'text',
      align: 'right',
      value: (r) => r.nowText,
      cell: (r) => (
        <span className={cn('block text-right font-mono tabular-nums', figureWeight(r))}>
          {r.nowText}
        </span>
      ),
    },
    {
      id: 'prev',
      header: `${prevLabel} (₹)`,
      kind: 'text',
      align: 'right',
      value: (r) => r.prevText,
      cell: (r) => (
        <span className={cn('block text-right font-mono tabular-nums', figureWeight(r))}>
          {r.prevText}
        </span>
      ),
    },
    {
      id: 'change',
      header: 'Change (₹)',
      kind: 'text',
      align: 'right',
      value: (r) => r.changeText,
      cell: (r) => (
        <span
          className={cn(
            'block text-right font-mono tabular-nums',
            figureWeight(r),
            toneClass(r.changeTone),
          )}
        >
          {r.changeText}
        </span>
      ),
    },
    {
      id: 'changePct',
      header: 'Change %',
      kind: 'text',
      align: 'right',
      value: (r) => r.changePctText,
      cell: (r) => (
        <span
          className={cn(
            'block text-right font-mono tabular-nums',
            figureWeight(r),
            toneClass(r.changeTone),
          )}
        >
          {r.changePctText}
        </span>
      ),
    },
  ];
}

/**
 * R16 Profit & Loss statement screen (Owner-only).
 *
 * Every figure, comparison change, and margin ratio is composed server-side by
 * `GET /reports/profit-loss` (`@pump/core`); this view only formats and renders.
 */
export const ProfitLossReportView: React.FC<ProfitLossReportViewProps> = ({ selectedStation }) => {
  const settings = selectedStation?.settings ?? {};
  const clock = {
    timeZone: typeof settings.timezone === 'string' ? settings.timezone : undefined,
    dayStartsAt:
      typeof settings.business_day_starts_at === 'string'
        ? settings.business_day_starts_at
        : undefined,
  };
  const [range, setRange] = useState<DateRange>(() => computeRange('this-month', clock));
  const runTask = useRunTask();

  const reportQ = useProfitLossReport(selectedStation?.id, range.from, range.to);
  const report = reportQ.data;

  const tradingRows = useMemo(() => (report ? buildTradingDisplayRows(report) : []), [report]);
  const pnlRows = useMemo(() => (report ? buildProfitLossDisplayRows(report) : []), [report]);
  const columns = useMemo(
    () => makeColumns(report?.periods.now ?? 'Current', report?.periods.prev ?? 'Previous'),
    [report?.periods.now, report?.periods.prev],
  );

  const hasActivity =
    !!report &&
    (report.revenue.fuel.length > 0 ||
      report.revenue.products.length > 0 ||
      report.otherIncome.length > 0 ||
      report.directExpenses.length > 0 ||
      report.indirectExpenses.length > 0);

  const onCsv = (): void => {
    if (!report) return;
    const csvCols: CsvColumn<CsvStatementRow>[] = [
      { header: 'Section', value: (r) => r.section },
      { header: 'Particulars', value: (r) => r.particulars },
      { header: 'Detail', value: (r) => r.detail },
      { header: `${report.periods.now} (INR)`, value: (r) => r.now },
      { header: `${report.periods.prev} (INR)`, value: (r) => r.prev },
      { header: 'Change (INR)', value: (r) => r.change },
      { header: 'Change %', value: (r) => r.changePct },
    ];
    runTask(
      exportCsv(csvCols, buildCsvRows(report), profitLossFileName(report)),
      'Could not export Profit & Loss CSV.',
    );
  };

  const onPdf = (): void => {
    if (!report) return;
    runTask(
      generateProfitLossPdf(selectedStation, report, 'save'),
      'Could not generate Profit & Loss PDF.',
    );
  };

  const onPrint = (): void => {
    if (!report) return;
    runTask(
      generateProfitLossPdf(selectedStation, report, 'print'),
      'Could not print Profit & Loss.',
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <ReportRangeBar
        value={range}
        onChange={setRange}
        clock={clock}
        exportMenu={
          <ExportMenu
            onCsv={hasActivity ? onCsv : undefined}
            onPdf={hasActivity ? onPdf : undefined}
            onPrint={hasActivity ? onPrint : undefined}
            aria-label="Export Profit & Loss"
          />
        }
        note="Revenue and Cost of sales from sealed DSRs (open days marked Preview); Other income (net of GST) and Direct / Indirect expenses from Office Records by Entry Date."
      />

      <DataSection
        title="Profit & Loss"
        query={reportQ}
        placeholderHeight={260}
        shape="cards"
        isEmpty={!hasActivity}
        empty={
          <Panel>
            <EmptyState
              compact
              title="No Profit & Loss figures yet"
              description="No sales, income, or expenses were recorded in this period or the previous comparison period."
            />
          </Panel>
        }
      >
        {report && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-muted">
              <span>
                Comparing <strong className="text-ink-strong">{report.filters.period}</strong>{' '}
                against <strong className="text-ink-strong">{report.filters.compare}</strong>
              </span>
              {report.hasPreview && (
                <Chip tone="warning" size="md">
                  Preview · includes open Business Day(s) {report.previewDates.join(', ')}
                </Chip>
              )}
            </div>

            <KpiStrip columns="auto">
              <KpiTile label="Revenue" value={formatMoney(report.totals.revenue.now)} />
              <KpiTile label="Gross profit" value={formatMoney(report.totals.gross.now)} />
              <KpiTile
                label="Net profit"
                value={formatMoney(report.totals.net.now)}
                alert={report.totals.net.now < 0 ? 'danger' : undefined}
                delta={
                  report.totals.net.changePct === null
                    ? undefined
                    : {
                        value: formatPercent(report.totals.net.changePct, {
                          decimals: 1,
                          plus: true,
                        }),
                        direction:
                          report.totals.net.change > 0
                            ? 'up'
                            : report.totals.net.change < 0
                              ? 'down'
                              : 'flat',
                      }
                }
                hint={`vs ${report.periods.prev}`}
              />
              <KpiTile
                label="Net margin"
                value={
                  report.totals.netMargin.nowPct === null
                    ? '—'
                    : formatPercent(report.totals.netMargin.nowPct, { decimals: 2 })
                }
              />
            </KpiStrip>

            <section className="flex flex-col gap-2">
              <SectionHeader title="Trading — revenue, cost of sales, gross profit" />
              <Panel flush>
                <StatementTable
                  columns={columns}
                  rows={tradingRows}
                  rowKey={(row) => row.id}
                  label="Trading — revenue, cost of sales, gross profit"
                />
              </Panel>
            </section>

            <section className="flex flex-col gap-2">
              <SectionHeader title="Gross profit to net profit" />
              <Panel flush>
                <StatementTable
                  columns={columns}
                  rows={pnlRows}
                  rowKey={(row) => row.id}
                  label="Gross profit to net profit"
                />
              </Panel>
            </section>
          </div>
        )}
      </DataSection>
    </div>
  );
};
