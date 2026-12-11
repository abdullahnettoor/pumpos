import React from 'react';
import type { CashBookReport } from '@pump/shared';
import { formatBusinessDate } from '../../utils/format.js';
import {
  C,
  amt,
  KpiStrip,
  PTable,
  ReportDoc,
  rs0,
  SectionTitle,
  type PCol,
  type PRow,
  type ReportDocContext,
} from './reportDocKit.js';

const cols: PCol[] = [
  { header: 'Date', flex: 0.8 },
  { header: 'Voucher no', flex: 1.2, mono: true },
  { header: 'Entry type', flex: 1.3 },
  { header: 'Particulars', flex: 3.4 },
  { header: 'Receipt (₹)', flex: 1.1, align: 'right', mono: true },
  { header: 'Payment (₹)', flex: 1.1, align: 'right', mono: true },
  { header: 'Balance (₹)', flex: 1.2, align: 'right', mono: true, strong: true },
];
const summaryCols: PCol[] = [
  { header: 'Date', flex: 1.4 },
  { header: 'Opening (₹)', flex: 1.2, align: 'right', mono: true },
  { header: 'Receipts (₹)', flex: 1.2, align: 'right', mono: true },
  { header: 'Payments (₹)', flex: 1.2, align: 'right', mono: true },
  { header: 'Closing (₹)', flex: 1.2, align: 'right', mono: true, strong: true },
];

const weekdayDate = (date: string) => {
  const [year, month, day] = date.split('-').map(Number);
  const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'short', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, day)),
  );
  return `${formatBusinessDate(date)} · ${weekday}`;
};

export const CashBookDoc = ({ report, ctx }: { report: CashBookReport; ctx: ReportDocContext }) => {
  const detail: PRow[] = report.days.flatMap((day): PRow[] => [
    { kind: 'group', label: weekdayDate(day.date) },
    {
      kind: 'lead',
      cells: [
        'Opening balance',
        '',
        '',
        '',
        '',
        '',
        { text: amt(day.opening), color: day.opening < 0 ? C.danger : C.ink },
      ],
    },
    ...day.entries.map((entry): PRow => ({
      cells: [
        weekdayDate(entry.date),
        entry.voucher,
        entry.type,
        {
          text: entry.particulars,
          detail: entry.shiftCash
            ? `Counted ${amt(entry.shiftCash.counted)} + drops ${amt(entry.shiftCash.drops)} − floats ${amt(entry.shiftCash.openingFloats)} = cash received ${amt(entry.shiftCash.cashReceived)}`
            : (entry.detail ?? undefined),
        },
        entry.receipt ? amt(entry.receipt) : '',
        entry.payment ? amt(entry.payment) : '',
        { text: amt(entry.balance), color: entry.balance < 0 ? C.danger : C.ink },
      ],
    })),
    {
      kind: 'subtotal',
      cells: [
        `Day closing · ${day.entries.length} entries`,
        '',
        '',
        '',
        amt(day.receipts),
        amt(day.payments),
        { text: amt(day.closing), color: day.closing < 0 ? C.danger : C.ink },
      ],
    },
  ]);
  const summary: PRow[] = report.days.map((day) => ({
    cells: [
      weekdayDate(day.date),
      amt(day.opening),
      amt(day.receipts),
      amt(day.payments),
      { text: amt(day.closing), color: day.closing < 0 ? C.danger : C.ink },
    ],
  }));
  summary.push({
    kind: 'total',
    cells: [
      'Period',
      { text: amt(report.opening), color: report.opening < 0 ? C.danger : C.ink },
      amt(report.receipts),
      amt(report.payments),
      { text: amt(report.closing), color: report.closing < 0 ? C.danger : C.ink },
    ],
  });
  return (
    <ReportDoc
      orientation="landscape"
      frame={{
        title: 'CASH BOOK',
        subtitle: `${report.account?.name ?? 'Cash accounts'} · ledger entries by station calendar Entry Date`,
        filters: [
          { label: 'Account', value: report.account?.name ?? 'All cash accounts' },
          { label: 'Period', value: `${report.from} – ${report.to}` },
          { label: 'Entry type', value: report.filters.entryType ?? 'All types' },
          { label: 'Voucher type', value: report.filters.voucherType ?? 'All vouchers' },
        ],
        notes: [
          {
            text: 'Office records use their station-timezone calendar Entry Date. Forecourt cash is represented by ledger entries posted when the Shift closes.',
          },
          {
            text: 'Opening Float is not cash received by the station. Attendant shortages are not posted to Cash in Hand.',
          },
        ],
        ...ctx,
      }}
      pages={[
        <React.Fragment key="detail">
          <KpiStrip
            items={[
              {
                l: `Opening · ${formatBusinessDate(report.from)}`,
                v: rs0(report.opening),
                c: report.opening < 0 ? C.danger : C.ink,
              },
              { l: 'Receipts', v: rs0(report.receipts), c: C.success },
              { l: 'Payments', v: rs0(report.payments) },
              {
                l: `Closing · ${formatBusinessDate(report.to)}`,
                v: rs0(report.closing),
                c: report.closing < 0 ? C.danger : C.ink,
              },
            ]}
          />
          <SectionTitle>Daily entries</SectionTitle>
          <PTable cols={cols} rows={detail} />
        </React.Fragment>,
        <React.Fragment key="summary">
          <SectionTitle>Day-wise summary</SectionTitle>
          <PTable cols={summaryCols} rows={summary} />
        </React.Fragment>,
      ]}
    />
  );
};
