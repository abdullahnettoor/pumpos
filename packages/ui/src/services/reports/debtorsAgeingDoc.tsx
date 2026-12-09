import React from 'react';
import type { DebtorsAgeingReport } from '@pump/shared';
import {
  C,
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

const SUMMARY: PCol[] = [
  { header: 'Customer', flex: 2.2, strong: true },
  { header: 'Type', flex: 0.8 },
  { header: 'Credit limit', flex: 1.2, align: 'right', mono: true },
  { header: '0–30', flex: 1, align: 'right', mono: true },
  { header: '31–60', flex: 1, align: 'right', mono: true },
  { header: '61–90', flex: 1, align: 'right', mono: true },
  { header: '90+', flex: 1, align: 'right', mono: true },
  { header: 'Balance', flex: 1.2, align: 'right', mono: true, strong: true },
];

const BILL: PCol[] = [
  { header: 'Customer', flex: 1.6, strong: true },
  { header: 'Sale date', flex: 1 },
  { header: 'Reference', flex: 1.2 },
  { header: 'Due date', flex: 1 },
  { header: 'Overdue', flex: 0.8, align: 'right', mono: true },
  { header: 'Balance', flex: 1.2, align: 'right', mono: true, strong: true },
  { header: 'Bucket', flex: 0.8, align: 'center' },
];

export interface DebtorsAgeingDocProps {
  report: DebtorsAgeingReport;
  filters: { customer: string; customerType: string; bucket: string; overLimitOnly: string };
  ctx: ReportDocContext;
}

export const DebtorsAgeingDoc: React.FC<DebtorsAgeingDocProps> = ({ report, filters, ctx }) => {
  const summaryRows: PRow[] = report.rows.map((row) => ({
    highlight: row.overLimit ? 'danger' : row.overdue ? 'warn' : undefined,
    cells: [
      row.customerName,
      row.customerType,
      row.creditLimit == null ? 'No limit' : amt(row.creditLimit),
      amt(row.ageing.d0_30),
      amt(row.ageing.d31_60),
      amt(row.ageing.d61_90),
      amt(row.ageing.d90_plus),
      amt(row.balance),
    ],
  }));
  summaryRows.push({
    kind: 'total',
    cells: [
      `Total · ${report.customerCount} customers`,
      '',
      '',
      amt(report.totals.d0_30),
      amt(report.totals.d31_60),
      amt(report.totals.d61_90),
      amt(report.totals.d90_plus),
      amt(report.totals.total),
    ],
  });

  const billRows: PRow[] = report.rows.flatMap((row) =>
    row.bills.map((bill) => ({
      cells: [
        row.customerName,
        dShort(bill.billDate),
        bill.reference ?? '—',
        bill.dueDate ? dShort(bill.dueDate) : '—',
        bill.overdueDays > 0 ? { text: `${bill.overdueDays} d`, color: C.danger, bold: true } : '—',
        amt(bill.openAmount),
        bill.bucket,
      ],
    })),
  );

  const dueRows: PRow[] = report.due.map((window) => ({
    cells: [
      window.label === 'Overdue'
        ? { text: window.label, color: C.danger, bold: true }
        : window.label,
      String(window.bills),
      amt(window.amount),
    ],
  }));

  return (
    <ReportDoc
      orientation="landscape"
      frame={{
        ...ctx,
        title: 'SUNDRY DEBTORS — RECEIVABLES WITH AGEING',
        subtitle: `${rs0(report.totals.total)} total receivable; ${report.overLimitCount} over limit; ${report.overdueCount} overdue.`,
        filters: [
          { label: 'As of', value: dShort(report.asOf) },
          { label: 'Customer', value: filters.customer },
          { label: 'Customer type', value: filters.customerType },
          { label: 'Bucket', value: filters.bucket },
          { label: 'Over limit only', value: filters.overLimitOnly },
        ],
        notes: [
          {
            text: 'Collections settle open credit sales oldest first (FIFO). Ageing is measured to the As-of date.',
          },
          {
            text: 'Due date and overdue days use credit days when present; parties without credit terms have no due date.',
          },
        ],
      }}
      pages={[
        <React.Fragment key="summary">
          <SectionTitle>Customer-wise ageing</SectionTitle>
          <PTable cols={SUMMARY} rows={summaryRows} />
          <SectionTitle>Falls due</SectionTitle>
          <PTable
            cols={[
              { header: 'Falls due', flex: 2 },
              { header: 'Bills', flex: 0.6, align: 'right', mono: true },
              { header: 'Amount', flex: 1.2, align: 'right', mono: true, strong: true },
            ]}
            rows={dueRows}
          />
        </React.Fragment>,
        <React.Fragment key="detail">
          <SectionTitle>Bill-wise detail</SectionTitle>
          <PTable cols={BILL} rows={billRows} />
        </React.Fragment>,
      ]}
    />
  );
};
