import React from 'react';
import type { DayBookEntry, DayBookReport } from '@pump/shared';
import { formatShortDay } from '../../utils/format.js';
import {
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
  { header: 'Time', flex: 0.55, mono: true },
  { header: 'Voucher type', flex: 1.05 },
  { header: 'Voucher no', flex: 1.05, mono: true },
  { header: 'Shift', flex: 0.95, mono: true },
  { header: 'Party / Account', flex: 1.7 },
  { header: 'Particulars', flex: 3.2 },
  { header: 'Debit · in (₹)', flex: 1.25, align: 'right', mono: true },
  { header: 'Credit · out (₹)', flex: 1.25, align: 'right', mono: true },
];

const rowsFor = (
  label: string,
  detail: string,
  entries: DayBookEntry[],
  subtotalDebit: number,
  subtotalCredit: number,
): PRow[] => [
  { kind: 'group', label, detail },
  ...entries.map((entry): PRow => ({
    highlight: entry.type === 'Decantation' ? ('muted' as const) : undefined,
    cells: [
      entry.time,
      entry.type,
      entry.voucherNo,
      entry.shift ?? '',
      entry.party,
      { text: entry.particulars, detail: entry.detail ?? undefined },
      entry.debit == null ? '' : amt(entry.debit),
      entry.credit == null ? '' : amt(entry.credit),
    ],
  })),
  {
    kind: 'subtotal',
    cells: [
      `${label} · ${entries.length} entries`,
      '',
      '',
      '',
      '',
      '',
      subtotalDebit ? amt(subtotalDebit) : '–',
      subtotalCredit ? amt(subtotalCredit) : '–',
    ],
  },
];

export const DayBookDoc = ({ report, ctx }: { report: DayBookReport; ctx: ReportDocContext }) => {
  const detail = [
    ...rowsFor(
      'Forecourt',
      `sales of Business Date ${formatShortDay(report.date)}, by Shift`,
      report.forecourt,
      report.forecourtDebit,
      report.forecourtCredit,
    ),
    ...rowsFor(
      'Office & stock',
      `Office Records of Entry Date ${formatShortDay(report.date)}; Product Purchases and Decantations of Business Date ${formatShortDay(report.date)}; no Shift`,
      report.office,
      report.officeDebit,
      report.officeCredit,
    ),
  ];
  const summaryCols: PCol[] = [
    { header: 'Voucher type', flex: 1.6, strong: true },
    { header: 'World', flex: 1.4 },
    { header: 'Entries', flex: 0.7, align: 'right', mono: true },
    { header: 'Debit · in', flex: 1.4, align: 'right', mono: true },
    { header: 'Credit · out', flex: 1.4, align: 'right', mono: true },
  ];
  const summary: PRow[] = report.summary.map((row) => ({
    highlight: row.entries === 0 ? ('muted' as const) : undefined,
    cells: [
      row.type,
      row.world,
      String(row.entries),
      row.debit ? amt(row.debit) : '–',
      row.credit ? amt(row.credit) : '–',
    ],
  }));
  summary.push({
    kind: 'total',
    cells: [
      'Day total',
      '',
      String(report.forecourt.length + report.office.length),
      amt(report.totalDebit),
      amt(report.totalCredit),
    ],
  });

  return (
    <ReportDoc
      orientation="landscape"
      frame={{
        title: 'DAY BOOK',
        subtitle: `Every voucher of ${formatShortDay(report.date)}: forecourt sales by Business Date; Office Records by Entry Date; Product Purchases and Decantations by Business Date`,
        filters: [
          { label: 'Date', value: formatShortDay(report.date) },
          { label: 'Voucher type', value: report.filters.voucherType ?? 'All types' },
          {
            label: 'Account / Party',
            value: report.filters.accountName
              ? `${report.filters.accountName}${report.filters.party ? ` · ${report.filters.party}` : ''}`
              : (report.filters.party ?? 'All accounts and parties'),
          },
        ],
        notes: [
          {
            text: 'Debit = money in or a receivable raised. Credit = money out or a payable raised.',
          },
          {
            text: 'Transfers settle between the station’s own accounts. Decantation moves stock and carries no money.',
          },
        ],
        ...ctx,
      }}
      pages={[
        <React.Fragment key="register">
          <KpiStrip
            items={[
              { l: 'Sales (incl. credit)', v: rs0(report.kpis.sales) },
              {
                l: 'Collections + income',
                v: rs0(report.kpis.collectionsIncome),
              },
              { l: 'Purchases', v: rs0(report.kpis.purchases) },
              {
                l: 'Expenses + supplier payments',
                v: rs0(report.kpis.expensesSupplierPayments),
              },
            ]}
          />
          <SectionTitle>Register</SectionTitle>
          <PTable cols={cols} rows={detail} />
        </React.Fragment>,
        <React.Fragment key="summary">
          <SectionTitle>Day totals by voucher type</SectionTitle>
          <PTable cols={summaryCols} rows={summary} />
        </React.Fragment>,
      ]}
    />
  );
};
