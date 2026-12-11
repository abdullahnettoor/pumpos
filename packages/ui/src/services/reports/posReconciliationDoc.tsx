import React from 'react';
import type { PosMode, PosReconciliationReport } from '@pump/shared';
import { formatBusinessDate, formatSignedMoney } from '../../utils/format.js';
import {
  C,
  KpiStrip,
  PTable,
  ReportDoc,
  SectionTitle,
  amt,
  dShort,
  rs0,
  type PCell,
  type PCol,
  type PRow,
  type ReportDocContext,
} from './reportDocKit.js';

export interface PosReconciliationDocFilters {
  period: string;
  settledTo: string;
  mode: string;
  terminal: string;
}

const DASH = '—';
const money = (n: number | null) => (n === null ? DASH : amt(n));
const settlesToAccount = (m: PosMode) => m === 'Card' || m === 'UPI' || m === 'OMC card';
const varTone = (n: number) => (n < -0.005 ? C.danger : n > 0.005 ? C.amber : C.muted);
const amtSigned = (n: number) => formatSignedMoney(n, { symbol: false, plus: true });

const differenceCell = (l: { mode: PosMode; difference: number | null }, bold = false): PCell => {
  if (l.difference === null) return DASH;
  if (l.mode === 'Cash') {
    return { text: amtSigned(l.difference), color: varTone(l.difference), bold };
  }
  return {
    text: amt(l.difference),
    color: l.difference > 0.005 ? C.danger : undefined,
    bold,
  };
};

const COLS: PCol[] = [
  { header: 'Date', flex: 0.7 },
  { header: 'Mode', flex: 0.8, strong: true },
  { header: 'Terminal / batch ref', flex: 2.4 },
  { header: 'Sales recorded (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'Declared at handover (₹)', flex: 1.45, align: 'right', mono: true },
  { header: 'Settled (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'Bank charges (₹)', flex: 1.1, align: 'right', mono: true },
  { header: 'Unsettled / difference (₹)', flex: 1.5, align: 'right', mono: true, strong: true },
];

const TOTAL_COLS: PCol[] = [
  { header: 'Mode', flex: 1.2, strong: true },
  { header: 'Settles into', flex: 1.6 },
  { header: 'Sales recorded (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'Declared at handover (₹)', flex: 1.45, align: 'right', mono: true },
  { header: 'Settled (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'Bank charges (₹)', flex: 1.1, align: 'right', mono: true },
  { header: 'Unsettled / difference (₹)', flex: 1.5, align: 'right', mono: true, strong: true },
];

const dLong = (iso: string) => formatBusinessDate(iso);

export const PosReconciliationDoc: React.FC<{
  report: PosReconciliationReport;
  filters: PosReconciliationDocFilters;
  ctx: ReportDocContext;
}> = ({ report, filters, ctx }) => {
  const { summary, modeTotals, lines } = report;

  const totalRows: PRow[] = modeTotals.map((m) => ({
    kind: 'row',
    highlight: settlesToAccount(m.mode) && (m.difference ?? 0) > 0.005 ? 'warn' : undefined,
    cells: [
      m.mode,
      m.settlesInto,
      amt(m.recorded),
      money(m.declared),
      money(m.settled),
      money(m.charges),
      differenceCell(m),
    ],
  }));

  totalRows.push({
    kind: 'total',
    cells: [
      'All modes',
      '',
      amt(summary.totalRecorded),
      amt(summary.totalDeclared),
      amt(summary.totalSettled),
      amt(summary.totalCharges),
      { text: amt(summary.totalUnsettled), detail: 'unsettled: card + UPI + OMC' },
    ],
  });

  const dates = [...new Set(lines.map((l) => l.date))];
  const detailRows: PRow[] =
    dates.length > 0
      ? dates.flatMap((date): PRow[] => {
          const day = lines.filter((l) => l.date === date);
          const dayRecorded = day.reduce((s, l) => s + l.recorded, 0);
          return [
            {
              kind: 'group',
              label: dLong(date),
              detail: `sales recorded ${rs0(dayRecorded)}`,
            },
            ...day.map((l): PRow => ({
              kind: 'row',
              highlight:
                l.status === 'pending' ? 'warn' : l.status === 'difference' ? 'danger' : undefined,
              cells: [
                dShort(l.date),
                l.mode,
                { text: l.terminal, detail: l.remark },
                amt(l.recorded),
                money(l.declared),
                money(l.settled),
                money(l.charges),
                differenceCell(l),
              ],
            })),
          ];
        })
      : [{ kind: 'row', highlight: 'muted', cells: ['No POS collections match the filters.'] }];

  return (
    <ReportDoc
      orientation="landscape"
      frame={{
        title: 'POS COLLECTION & RECONCILIATION',
        subtitle:
          'Sales by payment mode and terminal, against what was declared at Handover and what actually settled to the bank.',
        filters: [
          { label: 'Period', value: filters.period },
          { label: 'Settlements up to', value: filters.settledTo },
          { label: 'Mode', value: filters.mode },
          { label: 'Terminal', value: filters.terminal },
        ],
        letterhead: ctx.letterhead,
        stationName: ctx.stationName,
        showLogo: ctx.showLogo,
        paper: ctx.paper,
        generatedAt: ctx.generatedAt,
        notes: [
          {
            text: 'Sales recorded: the Shift Summaries’ payment split, summed over the day’s Shifts. Declared: Handover declarations (cash: declared + drops − floats; card/UPI: each Payment Terminal’s total).',
          },
          {
            text: 'Settled: the settlement entries from Merchant Clearing to Bank (bank charges = MDR); OMC card sales settle into the OMC Wallet (the CMS account).',
          },
          {
            text: 'Cash never settles here: its difference is the attendant variance, and the cash reaches Cash in Hand at Shift close (see the Cash Book). Credit is a receivable (see Sundry Debtors). The grand-total difference counts card, UPI and OMC only.',
          },
        ],
      }}
      pages={[
        <React.Fragment key="p1">
          <KpiStrip
            items={[
              { l: 'Card + UPI sales', v: rs0(summary.cardUpiSales) },
              { l: 'Settled to bank', v: rs0(summary.settledToBank), c: C.success },
              { l: 'MDR / bank charges', v: rs0(summary.bankCharges) },
              {
                l: 'Unsettled',
                v: rs0(summary.unsettled),
                c: summary.unsettled > 0.005 ? C.danger : undefined,
              },
            ]}
          />
          <SectionTitle>{`Totals by mode — ${filters.period}`}</SectionTitle>
          <PTable cols={TOTAL_COLS} rows={totalRows} />
          <SectionTitle>By date and mode</SectionTitle>
          <PTable cols={COLS} rows={detailRows} />
        </React.Fragment>,
      ]}
    />
  );
};
