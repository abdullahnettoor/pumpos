import React from 'react';
import {
  round2,
  type DailyDebtorStatementRow,
  type DailyDebtorsPayablesReport,
  type DailyPayableStatementRow,
} from '@pump/shared';
import {
  C,
  KpiStrip,
  PTable,
  ReportDoc,
  SectionTitle,
  amt,
  dShort,
  rs0,
  type PCol,
  type PRow,
  type ReportDocContext,
} from './reportDocKit.js';
import { DebtorsPayablesChart } from './dailyDebtorsPayablesChart.js';

const sum = <T,>(items: readonly T[], fn: (item: T) => number): number =>
  round2(items.reduce((acc, item) => acc + fn(item), 0));

const DEBTOR_COLS: PCol[] = [
  { header: 'Customer', flex: 2.2, strong: true },
  { header: 'Opening (₹)', flex: 1.15, align: 'right', mono: true },
  { header: 'Credit sales (₹)', flex: 1.15, align: 'right', mono: true },
  { header: 'Payments recd (₹)', flex: 1.15, align: 'right', mono: true },
  { header: 'Closing (₹)', flex: 1.2, align: 'right', mono: true, strong: true },
  { header: '0–30', flex: 1.0, align: 'right', mono: true },
  { header: '31–60', flex: 1.0, align: 'right', mono: true },
  { header: '61–90', flex: 0.95, align: 'right', mono: true },
  { header: '90+', flex: 0.95, align: 'right', mono: true },
  { header: 'Status', flex: 1.15, align: 'right' },
];

const PAYABLE_COLS: PCol[] = [
  { header: 'Supplier', flex: 2.5, strong: true },
  { header: 'Opening (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'Purchases (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'Payments made (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'Closing (₹)', flex: 1.35, align: 'right', mono: true, strong: true },
  { header: 'Due date', flex: 1.0, align: 'right' },
  { header: 'Days overdue', flex: 1.05, align: 'right', mono: true },
];

const moneyOrAdv = (n: number) => (n < 0 ? { text: `Adv ${amt(-n)}`, color: C.success } : amt(n));

function debtorRows(rows: DailyDebtorStatementRow[]): PRow[] {
  const body: PRow[] = rows.map((r) => {
    const status =
      r.overLimit && r.overdue
        ? { text: 'Over limit · Overdue', color: C.danger, bold: true }
        : r.overLimit
          ? { text: 'Over limit', color: C.danger, bold: true }
          : r.overdue
            ? { text: 'Overdue', color: C.amber, bold: true }
            : { text: 'Within limit', color: C.muted };
    return {
      highlight: r.overLimit ? 'danger' : r.overdue ? 'warn' : undefined,
      cells: [
        {
          text: r.customerName,
          detail: r.creditLimit != null ? `Limit ${rs0(r.creditLimit)}` : 'No credit limit',
        },
        amt(r.opening),
        r.creditSales ? amt(r.creditSales) : '–',
        r.paymentsReceived ? amt(r.paymentsReceived) : '–',
        amt(r.closing),
        r.ageing.d0_30 ? amt(r.ageing.d0_30) : '–',
        r.ageing.d31_60 ? amt(r.ageing.d31_60) : '–',
        r.ageing.d61_90 ? amt(r.ageing.d61_90) : '–',
        r.ageing.d90_plus ? amt(r.ageing.d90_plus) : '–',
        status,
      ],
    };
  });
  body.push({
    kind: 'total',
    cells: [
      `Total debtors · ${rows.length} customers`,
      amt(sum(rows, (r) => r.opening)),
      amt(sum(rows, (r) => r.creditSales)),
      amt(sum(rows, (r) => r.paymentsReceived)),
      amt(sum(rows, (r) => r.closing)),
      amt(sum(rows, (r) => r.ageing.d0_30)),
      amt(sum(rows, (r) => r.ageing.d31_60)),
      amt(sum(rows, (r) => r.ageing.d61_90)),
      amt(sum(rows, (r) => r.ageing.d90_plus)),
      '',
    ],
  });
  return body;
}

function payableRows(rows: DailyPayableStatementRow[]): PRow[] {
  const payableOnly = rows.filter((r) => r.closing > 0);
  const body: PRow[] = rows.map((r) => ({
    highlight: r.daysOverdue > 0 ? 'danger' : undefined,
    cells: [
      r.supplierName,
      moneyOrAdv(r.opening),
      r.purchases ? amt(r.purchases) : '–',
      r.paymentsMade ? amt(r.paymentsMade) : '–',
      moneyOrAdv(r.closing),
      r.dueDate ? dShort(r.dueDate) : r.closing < 0 ? { text: 'Paid ahead', color: C.muted } : '—',
      r.daysOverdue > 0
        ? { text: `${r.daysOverdue} d`, color: C.danger, bold: true }
        : r.closing > 0
          ? { text: 'Current', color: C.muted }
          : '—',
    ],
  }));
  body.push({
    kind: 'subtotal',
    cells: [
      `Total payables · ${payableOnly.length} suppliers owed`,
      amt(sum(payableOnly, (r) => r.opening)),
      amt(sum(payableOnly, (r) => r.purchases)),
      amt(sum(payableOnly, (r) => r.paymentsMade)),
      amt(sum(payableOnly, (r) => r.closing)),
      '',
      '',
    ],
  });
  body.push({
    kind: 'total',
    cells: [
      'Net supplier position (incl. advances)',
      moneyOrAdv(sum(rows, (r) => r.opening)),
      amt(sum(rows, (r) => r.purchases)),
      amt(sum(rows, (r) => r.paymentsMade)),
      moneyOrAdv(sum(rows, (r) => r.closing)),
      '',
      '',
    ],
  });
  return body;
}

export interface DailyDebtorsPayablesDocProps {
  report: DailyDebtorsPayablesReport;
  filters: { period: string; customer: string; supplier: string };
  ctx: ReportDocContext;
}

export const DailyDebtorsPayablesDoc: React.FC<DailyDebtorsPayablesDocProps> = ({
  report,
  filters,
  ctx,
}) => {
  const { summary } = report;
  const deltaNet = summary.changeFromYesterday;
  const deltaLabel =
    deltaNet === 0 ? 'No change' : `${deltaNet > 0 ? '▲ Up' : '▼ Down'} ${rs0(Math.abs(deltaNet))}`;

  return (
    <ReportDoc
      orientation="landscape"
      frame={{
        ...ctx,
        title: 'DAILY DEBTORS & PAYABLES STATEMENT',
        subtitle: `Daily receivables vs supplier payables as of ${dShort(report.asOf)} (${filters.period}), with ageing, credit-limit alerts, overdue flags and daily trend.`,
        filters: [
          { label: 'Date range', value: filters.period },
          { label: 'As of', value: dShort(report.asOf) },
          { label: 'Customer', value: filters.customer },
          { label: 'Supplier', value: filters.supplier },
        ],
        notes: [
          {
            text: 'Debtors: Closing Balance = Opening Balance + Credit Sales − Payments Received. Customers exceeding their configured Credit Limit are highlighted red; overdue customers are highlighted amber.',
          },
          {
            text: 'Payables: Closing Balance = Opening Balance + Purchases − Payments Made. Advances paid ahead to suppliers are shown separately as Adv and excluded from Total Payables.',
          },
          {
            text: 'Daily Summary: Net Position = Total Debtors − Total Payables. Change from Yesterday compares today’s Net Position with the prior day’s snapshot.',
          },
        ],
      }}
      pages={[
        <React.Fragment key="p1">
          <KpiStrip
            items={[
              { l: 'Total debtors', v: rs0(summary.totalDebtors) },
              { l: 'Total payables', v: rs0(summary.totalPayables) },
              {
                l: 'Net position (Debtors − Payables)',
                v: rs0(summary.netPosition),
                c: summary.netPosition >= 0 ? C.success : C.danger,
              },
              {
                l: 'Change from yesterday',
                v: deltaLabel,
                c: deltaNet > 0 ? C.amber : deltaNet < 0 ? C.success : C.muted,
              },
            ]}
          />
          <SectionTitle>Daily debtors vs payables graph</SectionTitle>
          <DebtorsPayablesChart
            title={`Daily closing balances — ${filters.period}`}
            subtitle="Helps identify whether customer credit is growing or cash is getting tight relative to supplier dues"
            points={report.dailyTrend}
          />
          <SectionTitle>A. Debtors — receivables from customers</SectionTitle>
          <PTable cols={DEBTOR_COLS} rows={debtorRows(report.debtors)} />
        </React.Fragment>,
        <React.Fragment key="p2">
          <SectionTitle>B. Payables — amounts owed to suppliers</SectionTitle>
          <PTable cols={PAYABLE_COLS} rows={payableRows(report.payables)} />
        </React.Fragment>,
      ]}
    />
  );
};
