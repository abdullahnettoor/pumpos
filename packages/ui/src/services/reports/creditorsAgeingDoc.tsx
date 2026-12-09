import React from 'react';
import type { CreditorsAgeingReport } from '@pump/shared';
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
  { header: 'Supplier', flex: 2.2, strong: true },
  { header: '0–30', flex: 1, align: 'right', mono: true },
  { header: '31–60', flex: 1, align: 'right', mono: true },
  { header: '61–90', flex: 1, align: 'right', mono: true },
  { header: '90+', flex: 1, align: 'right', mono: true },
  { header: 'Payable', flex: 1.2, align: 'right', mono: true, strong: true },
  { header: 'Advance', flex: 1.2, align: 'right', mono: true },
];

const BILL: PCol[] = [
  { header: 'Supplier', flex: 1.6, strong: true },
  { header: 'Bill date', flex: 1 },
  { header: 'Reference', flex: 1.2 },
  { header: 'Due date', flex: 1 },
  { header: 'Overdue', flex: 0.8, align: 'right', mono: true },
  { header: 'Balance', flex: 1.2, align: 'right', mono: true, strong: true },
  { header: 'Bucket', flex: 0.8, align: 'center' },
];

export interface CreditorsAgeingDocProps {
  report: CreditorsAgeingReport;
  filters: { supplier: string; bucket: string };
  ctx: ReportDocContext;
}

export const CreditorsAgeingDoc: React.FC<CreditorsAgeingDocProps> = ({ report, filters, ctx }) => {
  const summaryRows: PRow[] = report.rows.map((row) => ({
    highlight: row.overdue ? 'warn' : undefined,
    cells: [
      row.supplierName,
      amt(row.ageing.d0_30),
      amt(row.ageing.d31_60),
      amt(row.ageing.d61_90),
      amt(row.ageing.d90_plus),
      amt(row.balance),
      row.advance > 0 ? amt(row.advance) : '—',
    ],
  }));
  summaryRows.push({
    kind: 'total',
    cells: [
      'Total payable',
      amt(report.totals.d0_30),
      amt(report.totals.d31_60),
      amt(report.totals.d61_90),
      amt(report.totals.d90_plus),
      amt(report.totals.total),
      amt(report.advanceTotal),
    ],
  });

  const billRows: PRow[] = report.rows.flatMap((row) =>
    row.bills.map((bill) => ({
      cells: [
        row.supplierName,
        dShort(bill.billDate),
        bill.reference ?? '—',
        bill.dueDate ? dShort(bill.dueDate) : '—',
        bill.overdueDays > 0 ? { text: `${bill.overdueDays} d`, color: C.danger, bold: true } : '—',
        amt(bill.openAmount),
        bill.bucket,
      ],
    })),
  );
  const movementRows: PRow[] = report.movement.map((m) => ({
    cells: [m.supplier, amt(m.opening), amt(m.purchases), amt(m.payments), amt(m.closing)],
  }));

  return (
    <ReportDoc
      orientation="landscape"
      frame={{
        ...ctx,
        title: 'SUNDRY CREDITORS — PAYABLES WITH AGEING',
        subtitle: `${rs0(report.totals.total)} payable; ${rs0(report.advanceTotal)} advances.`,
        filters: [
          { label: 'As of', value: dShort(report.asOf) },
          { label: 'Supplier', value: filters.supplier },
          { label: 'Bucket', value: filters.bucket },
        ],
        notes: [
          {
            text: 'Supplier payments and credit adjustments settle open purchases oldest first (FIFO).',
          },
          {
            text: 'Movement closing = opening + purchases − payments, using signed supplier ledger amounts.',
          },
        ],
      }}
      pages={[
        <React.Fragment key="summary">
          <SectionTitle>Supplier-wise ageing</SectionTitle>
          <PTable cols={SUMMARY} rows={summaryRows} />
          <SectionTitle>Movement</SectionTitle>
          <PTable
            cols={[
              { header: 'Supplier', flex: 2 },
              { header: 'Opening', flex: 1, align: 'right', mono: true },
              { header: 'Purchases', flex: 1, align: 'right', mono: true },
              { header: 'Payments', flex: 1, align: 'right', mono: true },
              { header: 'Closing', flex: 1, align: 'right', mono: true, strong: true },
            ]}
            rows={movementRows}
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
