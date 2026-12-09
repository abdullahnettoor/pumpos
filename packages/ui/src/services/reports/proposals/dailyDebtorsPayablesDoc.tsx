import React from 'react';
import {
  C,
  KpiStrip,
  PTable,
  ProposalDoc,
  SectionTitle,
  amt,
  dLong,
  dShort,
  rs0,
  sum,
  type PCol,
  type PRow,
  type ProposalContext,
} from './shared.js';
import { DEBTOR_BUCKETS, type DebtorBucket } from './debtorsAgeingDoc.js';
import { DebtorsPayablesChart, type DebtorsPayablesPoint } from './charts.js';

/** One customer's daily/period debtors line with ageing buckets and limit/overdue flags. */
export interface DailyDebtorRow {
  customer: string;
  creditLimit: number | null;
  opening: number;
  creditSales: number;
  paymentsReceived: number;
  /** Opening + Credit Sales − Payments Received. */
  closing: number;
  buckets: Record<DebtorBucket, number>;
  /** True when at least one unpaid bill is past its due date. */
  overdue: boolean;
}

/** One supplier's daily/period payables line with due date and days overdue. */
export interface DailyPayableRow {
  supplier: string;
  opening: number;
  purchases: number;
  paymentsMade: number;
  /** Opening + Purchases − Payments Made (negative = advance paid ahead). */
  closing: number;
  /** Earliest unpaid bill due date (needs credit days, group B). */
  dueDate: string | null;
  /** Days past the earliest unpaid bill's due date (0 when current). */
  daysOverdue: number;
}

export interface DailyDebtorsPayablesData {
  asOf: string;
  periodLabel: string;
  filters: { period: string; customer: string; supplier: string };
  /** Yesterday's closing totals for the "Change from Yesterday" summary. */
  yesterday: { debtors: number; payables: number };
  /** Daily closing balances across the selected date range for the line chart. */
  dailyTrend: DebtorsPayablesPoint[];
  debtors: DailyDebtorRow[];
  payables: DailyPayableRow[];
}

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

export function dailyDebtorRows(rows: DailyDebtorRow[]): PRow[] {
  const body: PRow[] = rows.map((r) => {
    const overLimit = r.creditLimit !== null && r.closing > r.creditLimit;
    const status =
      overLimit && r.overdue
        ? { text: 'Over limit · Overdue', color: C.danger, bold: true }
        : overLimit
          ? { text: 'Over limit', color: C.danger, bold: true }
          : r.overdue
            ? { text: 'Overdue', color: C.amber, bold: true }
            : { text: 'Within limit', color: C.muted };
    return {
      highlight: overLimit ? 'danger' : r.overdue ? 'warn' : undefined,
      cells: [
        {
          text: r.customer,
          detail: r.creditLimit ? `Limit ${rs0(r.creditLimit)}` : 'No credit limit',
        },
        amt(r.opening),
        r.creditSales ? amt(r.creditSales) : '–',
        r.paymentsReceived ? amt(r.paymentsReceived) : '–',
        amt(r.closing),
        ...DEBTOR_BUCKETS.map((k) => (r.buckets[k] ? amt(r.buckets[k]) : '–')),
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
      ...DEBTOR_BUCKETS.map((k) => amt(sum(rows, (r) => r.buckets[k]))),
      '',
    ],
  });
  return body;
}

const PAYABLE_COLS: PCol[] = [
  { header: 'Supplier', flex: 2.5, strong: true },
  { header: 'Opening (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'Purchases (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'Payments made (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'Closing (₹)', flex: 1.35, align: 'right', mono: true, strong: true },
  { header: 'Due date', flex: 1.0, align: 'right', proposed: true },
  { header: 'Days overdue', flex: 1.05, align: 'right', mono: true, proposed: true },
];

const moneyOrAdv = (n: number) => (n < 0 ? { text: `Adv ${amt(-n)}`, color: C.success } : amt(n));

export function dailyPayableRows(rows: DailyPayableRow[]): PRow[] {
  const payableOnly = rows.filter((r) => r.closing > 0);
  const body: PRow[] = rows.map((r) => ({
    highlight: r.daysOverdue > 0 ? 'danger' : undefined,
    cells: [
      r.supplier,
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

export const DailyDebtorsPayablesDoc = ({
  data,
  ctx,
}: {
  data: DailyDebtorsPayablesData;
  ctx: ProposalContext;
}) => {
  const f = data.filters;
  const totalDebtors = sum(data.debtors, (r) => r.closing);
  const totalPayables = sum(
    data.payables.filter((r) => r.closing > 0),
    (r) => r.closing,
  );
  const netPosition = Math.round((totalDebtors - totalPayables) * 100) / 100;
  const prevNet = Math.round((data.yesterday.debtors - data.yesterday.payables) * 100) / 100;
  const deltaNet = Math.round((netPosition - prevNet) * 100) / 100;
  const deltaLabel =
    deltaNet === 0 ? 'No change' : `${deltaNet > 0 ? '▲ Up' : '▼ Down'} ${rs0(Math.abs(deltaNet))}`;

  return (
    <ProposalDoc
      orientation="landscape"
      frame={{
        ...ctx,
        title: 'DAILY DEBTORS & PAYABLES STATEMENT',
        subtitle: `Daily receivables vs supplier payables as of ${dLong(data.asOf)} (${data.periodLabel}), with ageing, credit-limit alerts, overdue flags and daily trend.`,
        filters: [
          { label: 'Date range', value: f.period },
          { label: 'As of', value: dLong(data.asOf) },
          { label: 'Customer', value: f.customer },
          { label: 'Supplier', value: f.supplier },
        ],
        notes: [
          {
            text: 'Debtors: Closing Balance = Opening Balance + Credit Sales − Payments Received. Customers exceeding their configured Credit Limit are highlighted red; overdue customers are highlighted amber.',
          },
          {
            text: 'Payables: Closing Balance = Opening Balance + Purchases − Payments Made. Advances paid ahead to oil companies (e.g. IndianOil) are shown separately as Adv and excluded from Total Payables.',
          },
          {
            text: 'Daily Summary: Net Position = Total Debtors − Total Payables. Change from Yesterday compares today’s Net Position with the prior day’s snapshot.',
            needs: 'automatic daily debtors/payables balance snapshot, group B',
          },
          {
            text: 'Due date and Days overdue columns (marked *) derive from payment terms.',
            needs: 'credit days on customers and suppliers, group B',
          },
        ],
      }}
      pages={[
        <React.Fragment key="p1">
          <KpiStrip
            items={[
              { l: 'Total debtors', v: rs0(totalDebtors) },
              { l: 'Total payables', v: rs0(totalPayables) },
              {
                l: 'Net position (Debtors − Payables)',
                v: rs0(netPosition),
                c: netPosition >= 0 ? C.success : C.danger,
              },
              {
                l: 'Change from yesterday*',
                v: deltaLabel,
                c: deltaNet > 0 ? C.amber : deltaNet < 0 ? C.success : C.muted,
              },
            ]}
          />
          <SectionTitle tag="proposed · daily snapshot">
            Daily debtors vs payables graph
          </SectionTitle>
          <DebtorsPayablesChart
            title={`Daily closing balances — ${data.periodLabel}`}
            subtitle="Helps identify whether customer credit is growing or cash is getting tight relative to supplier dues"
            points={data.dailyTrend}
          />
          <SectionTitle>A. Debtors — receivables from customers</SectionTitle>
          <PTable cols={DEBTOR_COLS} rows={dailyDebtorRows(data.debtors)} />
        </React.Fragment>,
        <React.Fragment key="p2">
          <SectionTitle>B. Payables — amounts owed to suppliers</SectionTitle>
          <PTable cols={PAYABLE_COLS} rows={dailyPayableRows(data.payables)} />
        </React.Fragment>,
      ]}
    />
  );
};
