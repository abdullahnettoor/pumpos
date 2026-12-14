import React from 'react';
import type { ProfitLossLine, ProfitLossMarginLine, ProfitLossStatementReport } from '@pump/shared';
import {
  C,
  KpiStrip,
  PTable,
  ReportDoc,
  SectionTitle,
  amt,
  amtSigned,
  pct,
  rs0,
  type PCell,
  type PCol,
  type PRow,
  type ReportDocContext,
  type ReportNoteLine,
} from './reportDocKit.js';

type Sense = 'in' | 'out';

/** Change ink on revenue, income and profit lines: green up, red down. Cost lines stay plain (they follow volume). */
const changeCells = (l: ProfitLossLine, sense: Sense): PCell[] => {
  const color =
    sense === 'out' || Math.abs(l.change) < 0.005 ? undefined : l.change > 0 ? C.success : C.danger;
  return [
    { text: amtSigned(l.change), color },
    { text: l.changePct === null ? '—' : pct(l.changePct, 1, true), color },
  ];
};

const cells = (l: ProfitLossLine, sense: Sense): PCell[] => [
  { text: l.label, detail: l.detail },
  amt(l.now),
  amt(l.prev),
  ...changeCells(l, sense),
];

const line = (l: ProfitLossLine, sense: Sense): PRow => ({ cells: cells(l, sense) });
const subtotal = (l: ProfitLossLine, sense: Sense): PRow => ({
  kind: 'subtotal',
  cells: cells(l, sense),
});
const grand = (l: ProfitLossLine, sense: Sense): PRow => ({
  kind: 'total',
  cells: cells(l, sense),
});

/** A margin row: the ratio in each period and its change in percentage points. */
const marginRow = (m: ProfitLossMarginLine): PRow => ({
  highlight: 'muted',
  cells: [
    m.label,
    m.nowPct === null ? '—' : pct(m.nowPct, 2),
    m.prevPct === null ? '—' : pct(m.prevPct, 2),
    m.ptsChange === null
      ? '—'
      : {
          text: `${pct(m.ptsChange, 2, true).replace('%', '')} pts`,
          color: m.ptsChange >= 0 ? C.success : C.danger,
        },
    '',
  ],
});

/** Trading section: revenue, cost of sales, gross profit. */
export function tradingRows(data: ProfitLossStatementReport): PRow[] {
  const t = data.totals;
  return [
    {
      kind: 'group',
      label: 'Revenue',
      detail: 'fuel at pump price (VAT incl.) · products net of GST',
    },
    ...data.revenue.fuel.map((l) => line(l, 'in')),
    subtotal(t.fuelRev, 'in'),
    ...data.revenue.products.map((l) => line(l, 'in')),
    subtotal(t.prodRev, 'in'),
    grand(t.revenue, 'in'),
    {
      kind: 'group',
      label: 'Cost of sales',
      detail: 'quantity sold × cost price frozen at day close',
    },
    ...data.costOfSales.fuel.map((l) => line(l, 'out')),
    subtotal(t.fuelCost, 'out'),
    ...data.costOfSales.products.map((l) => line(l, 'out')),
    subtotal(t.prodCost, 'out'),
    grand(t.cost, 'out'),
    grand(t.gross, 'in'),
    marginRow(t.grossMargin),
  ];
}

/** From gross profit to net profit: other income, Direct and Indirect expenses. */
export function profitLossRows(data: ProfitLossStatementReport): PRow[] {
  const t = data.totals;
  return [
    {
      kind: 'lead',
      cells: cells({ ...t.gross, label: 'Gross profit (from trading)' }, 'in'),
    },
    { kind: 'group', label: 'Other income', detail: 'Income Office Records by head, net of GST' },
    ...data.otherIncome.map((l) => line(l, 'in')),
    subtotal(t.income, 'in'),
    { kind: 'group', label: 'Direct expenses', detail: 'by head' },
    ...data.directExpenses.map((l) => line(l, 'out')),
    subtotal(t.direct, 'out'),
    { kind: 'group', label: 'Indirect expenses', detail: 'by head' },
    ...data.indirectExpenses.map((l) => line(l, 'out')),
    subtotal(t.indirect, 'out'),
    grand(t.expenses, 'out'),
    grand(t.net, 'in'),
    marginRow(t.netMargin),
  ];
}

export const ProfitLossDoc: React.FC<{
  data: ProfitLossStatementReport;
  ctx: ReportDocContext;
}> = ({ data, ctx }) => {
  const f = data.filters;
  const p = data.periods;
  const t = data.totals;
  const cols: PCol[] = [
    { header: 'Particulars', flex: 3.2 },
    { header: `${p.now} (₹)`, flex: 1.5, align: 'right', mono: true, strong: true },
    { header: `${p.prev} (₹)`, flex: 1.5, align: 'right', mono: true },
    { header: 'Change (₹)', flex: 1.4, align: 'right', mono: true },
    { header: 'Change %', flex: 0.9, align: 'right', mono: true },
  ];

  const vsPrev =
    t.net.changePct === null
      ? { v: '—', c: undefined }
      : {
          v: pct(t.net.changePct, 1, true),
          c: t.net.change >= 0 ? C.success : C.danger,
        };

  const notes: ReportNoteLine[] = [
    {
      text: 'Revenue comes from sealed DSRs: fuel at pump price from nozzle readings, Product Sales net of GST (GST is a pass-through set off in GSTR-3B).',
    },
    {
      text: 'Cost of sales = quantity sold × the cost price frozen at day close (margin method), not opening + purchases − closing stock. Fuel cost is the dealer price incl. VAT, so VAT sits in both revenue and cost and the fuel margin is unaffected. Tank variance is not in this P&L.',
    },
    {
      text: 'Other income (net of GST) and Direct / Indirect expenses are Office Records by Entry Date. The previous-period column is built the same way from its own DSRs and records.',
    },
    ...(data.hasPreview
      ? [
          {
            text: `Preview: includes live figures from open Business Day(s) (${data.previewDates.join(', ')}) whose DSR is not yet sealed.`,
          },
        ]
      : []),
  ];

  return (
    <ReportDoc
      frame={{
        ...ctx,
        title: 'PROFIT & LOSS',
        subtitle:
          'What the station earned in the period after the cost of what it sold and its running costs, against the previous period.',
        filters: [
          { label: 'Period', value: f.period },
          { label: 'Compare with previous period', value: f.compare },
          { label: 'Station', value: f.station },
        ],
        notes,
      }}
      pages={[
        <React.Fragment key="p1">
          <KpiStrip
            items={[
              { l: 'Revenue', v: rs0(t.revenue.now) },
              { l: 'Gross profit', v: rs0(t.gross.now) },
              { l: 'Net profit', v: rs0(t.net.now), c: t.net.now < 0 ? C.danger : undefined },
              {
                l: 'Net margin',
                v: t.netMargin.nowPct === null ? '—' : pct(t.netMargin.nowPct, 2),
              },
              { l: `Net profit vs ${p.prev}`, ...vsPrev },
            ]}
          />
          <SectionTitle>Trading — revenue, cost of sales, gross profit</SectionTitle>
          <PTable cols={cols} rows={tradingRows(data)} />
        </React.Fragment>,
        <React.Fragment key="p2">
          <SectionTitle>Gross profit to net profit</SectionTitle>
          <PTable cols={cols} rows={profitLossRows(data)} />
        </React.Fragment>,
      ]}
    />
  );
};
