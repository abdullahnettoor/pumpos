import React from 'react';
import type { CashBookReport } from '@pump/shared';
import { formatBusinessDate } from '../../utils/format.js';
import {
  amt,
  KpiStrip,
  PTable,
  ReportDoc,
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

export const CashBookDoc = ({ report, ctx }: { report: CashBookReport; ctx: ReportDocContext }) => {
  const detail: PRow[] = report.days.flatMap((day): PRow[] => [
    { kind: 'group', label: formatBusinessDate(day.date) },
    { cells: ['Opening balance', '', '', '', '', '', amt(day.opening)] },
    ...day.entries.map((entry): PRow => ({
      cells: [
        formatBusinessDate(entry.date),
        entry.voucher,
        entry.type,
        entry.particulars,
        entry.receipt ? amt(entry.receipt) : '',
        entry.payment ? amt(entry.payment) : '',
        amt(entry.balance),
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
        amt(day.closing),
      ],
    },
  ]);
  const summary: PRow[] = report.days.map((day) => ({
    cells: [
      formatBusinessDate(day.date),
      amt(day.opening),
      amt(day.receipts),
      amt(day.payments),
      amt(day.closing),
    ],
  }));
  summary.push({
    kind: 'total',
    cells: [
      'Period',
      amt(report.opening),
      amt(report.receipts),
      amt(report.payments),
      amt(report.closing),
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
              { l: 'Opening balance', v: amt(report.opening) },
              { l: 'Receipts', v: amt(report.receipts) },
              { l: 'Payments', v: amt(report.payments) },
              { l: 'Closing balance', v: amt(report.closing) },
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
