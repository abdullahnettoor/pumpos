import React from 'react';
import type {
  Gstr3bData,
  Gstr3bItcRow,
  Gstr3bPaymentLine,
  Gstr3bReport,
  Gstr3bTaxHeads,
} from '@pump/shared';
import {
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

const HEADS = ['igst', 'cgst', 'sgst', 'cess'] as const;
const HEAD_LABEL: Record<(typeof HEADS)[number], string> = {
  igst: 'Integrated tax (IGST)',
  cgst: 'Central tax (CGST)',
  sgst: 'State tax (SGST)',
  cess: 'Cess',
};
const taxCells = (tax?: Gstr3bTaxHeads, unsupported?: boolean): PCell[] =>
  HEADS.map((head) => (unsupported ? '—' : amt(tax?.[head] ?? 0)));
const sum = <T,>(rows: T[], pick: (row: T) => number): number =>
  rows.reduce((a, r) => a + pick(r), 0);

const OUT_COLS: PCol[] = [
  { header: 'Nature of supplies', flex: 4.4 },
  { header: 'Taxable value (₹)', flex: 1.4, align: 'right', mono: true },
  { header: 'IGST (₹)', flex: 0.8, align: 'right', mono: true },
  { header: 'CGST (₹)', flex: 1, align: 'right', mono: true },
  { header: 'SGST (₹)', flex: 1, align: 'right', mono: true },
  { header: 'Cess (₹)', flex: 0.7, align: 'right', mono: true },
];

export function outwardRows(data: Gstr3bData): PRow[] {
  const g = data.gstr1;
  const agrees = data.reconciliation.gstr1Agrees;
  return [
    ...data.outward.map((row) => ({
      highlight: row.unsupported ? ('muted' as const) : undefined,
      cells: [
        { text: `(${row.code}) ${row.label}`, detail: row.detail },
        row.unsupported ? '—' : amt(row.taxable ?? 0),
        ...(row.code === 'e' ? ['', '', '', ''] : taxCells(row.tax, row.unsupported)),
      ],
    })),
    {
      kind: 'subtotal' as const,
      cells: [
        {
          text: `GSTR-1 for the period (4A + 7) — ${agrees ? 'agrees with 3.1(a)' : 'DIFFERS from 3.1(a)'}`,
        },
        amt(g.taxable),
        ...taxCells(g.tax),
      ],
    },
  ];
}

const ITC_COLS: PCol[] = [
  { header: 'Details', flex: 4.4 },
  { header: 'IGST (₹)', flex: 0.9, align: 'right', mono: true },
  { header: 'CGST (₹)', flex: 1.1, align: 'right', mono: true },
  { header: 'SGST (₹)', flex: 1.1, align: 'right', mono: true },
  { header: 'Cess (₹)', flex: 0.8, align: 'right', mono: true },
];

function itcRowLine(row: Gstr3bItcRow): PRow {
  return {
    highlight: row.unsupported ? 'muted' : undefined,
    cells: [`${row.code} ${row.label}`, ...taxCells(row.tax, row.unsupported)],
  };
}

export function itcRows(data: Gstr3bData): PRow[] {
  return [
    { kind: 'group', label: '(A) ITC available (whether in full or part)' },
    ...data.itcAvailable.map(itcRowLine),
    { kind: 'group', label: '(B) ITC reversed' },
    ...data.itcReversed.map(itcRowLine),
    { kind: 'total', cells: ['(C) Net ITC available (A − B)', ...taxCells(data.itcNet)] },
  ];
}

const PAY_COLS: PCol[] = [
  { header: 'Tax head', flex: 2.2, strong: true },
  { header: 'Tax payable (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'Paid through ITC (₹)', flex: 1.4, align: 'right', mono: true },
  { header: 'Paid in cash (₹)', flex: 1.3, align: 'right', mono: true, strong: true },
  { header: 'ITC carried forward (₹)', flex: 1.5, align: 'right', mono: true },
];

/** 6.1 is core-computed: each head's tax set off against the same head's ITC; rest paid in cash. */
export function paymentLines(data: Gstr3bData): Gstr3bPaymentLine[] {
  return data.payment;
}

const OUT_SRC_COLS: PCol[] = [
  { header: 'Supply', flex: 3.2, strong: true },
  { header: 'GSTR-1 table', flex: 1.1 },
  { header: 'Taxable (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'CGST (₹)', flex: 1.1, align: 'right', mono: true },
  { header: 'SGST (₹)', flex: 1.1, align: 'right', mono: true },
  { header: 'Total tax (₹)', flex: 1.2, align: 'right', mono: true, strong: true },
];

const SRC_COLS: PCol[] = [
  { header: 'Date', flex: 0.7 },
  { header: 'Supplier', flex: 2.2, strong: true },
  { header: 'Supplier GSTIN', flex: 1.6, mono: true },
  { header: 'Invoice no', flex: 1.3, mono: true },
  { header: 'Taxable (₹)', flex: 1.2, align: 'right', mono: true },
  { header: 'CGST (₹)', flex: 1, align: 'right', mono: true },
  { header: 'SGST (₹)', flex: 1, align: 'right', mono: true },
];

export const Gstr3bDoc = ({ data, ctx }: { data: Gstr3bReport; ctx: ReportDocContext }) => {
  const f = data.filters;
  const pay = paymentLines(data);
  const source = data.itcSources;

  return (
    <ReportDoc
      orientation="landscape"
      frame={{
        ...ctx,
        title: 'GSTR-3B — MONTHLY SUMMARY',
        subtitle:
          'The month’s GST liability, input tax credit and the tax left to pay in cash, as GSTR-3B asks for it.',
        filters: [
          { label: 'Return period', value: f.period },
          { label: 'GSTIN', value: f.gstin },
          { label: 'Station', value: f.station },
        ],
        notes: [
          {
            text: '3.1(a) is GST on Product Sales and Income and equals GSTR-1. Fuel VAT is filed separately under Kerala VAT; fuel enters 3B only as 3.1(e).',
          },
          {
            text: 'ITC is the GST split on product Purchases, not yet reconciled with GSTR-2B (check 2B before filing). GST on expenses is not captured.',
          },
          {
            text: 'Reverse charge, imports and ISD are not supported yet (“—”). 6.1 sets each head off against its own ITC; interest and late fee are not computed.',
          },
        ],
      }}
      pages={[
        <React.Fragment key="p1">
          <KpiStrip
            items={[
              { l: 'Output GST', v: rs0(data.kpis.outputGst) },
              { l: 'Net ITC', v: rs0(data.kpis.netItc) },
              { l: 'Payable in cash', v: rs0(data.kpis.payableInCash) },
              { l: 'Non-GST (fuel)', v: rs0(data.kpis.nonGstFuel) },
            ]}
          />
          <SectionTitle>3.1 — Outward and inward (reverse charge) supplies</SectionTitle>
          <PTable cols={OUT_COLS} rows={outwardRows(data)} />
          <SectionTitle>4 — Eligible ITC</SectionTitle>
          <PTable cols={ITC_COLS} rows={itcRows(data)} />
          <SectionTitle>6.1 — Payment of tax</SectionTitle>
          <PTable
            cols={PAY_COLS}
            rows={[
              ...pay.map((p) => ({
                cells: [
                  HEAD_LABEL[p.head],
                  amt(p.payable),
                  amt(p.itc),
                  amt(p.cash),
                  amt(p.carried),
                ],
              })),
              {
                kind: 'total' as const,
                cells: [
                  'Total',
                  amt(data.paymentTotals.payable),
                  amt(data.paymentTotals.itc),
                  amt(data.paymentTotals.cash),
                  amt(data.paymentTotals.carried),
                ],
              },
            ]}
          />
        </React.Fragment>,
        <React.Fragment key="p2">
          <SectionTitle>Where the output tax comes from</SectionTitle>
          <PTable
            cols={OUT_SRC_COLS}
            rows={[
              ...data.outputSources.map((o) => ({
                cells: [
                  o.label,
                  o.gstr1Table,
                  amt(o.taxable),
                  amt(o.cgst),
                  amt(o.sgst),
                  amt(o.totalTax),
                ],
              })),
              {
                kind: 'total' as const,
                cells: [
                  '= 3.1(a)',
                  '',
                  amt(sum(data.outputSources, (o) => o.taxable)),
                  amt(sum(data.outputSources, (o) => o.cgst)),
                  amt(sum(data.outputSources, (o) => o.sgst)),
                  amt(sum(data.outputSources, (o) => o.totalTax)),
                ],
              },
            ]}
          />
          <SectionTitle>Where the ITC comes from — product Purchases</SectionTitle>
          <PTable
            cols={SRC_COLS}
            rows={[
              ...source.map((s) => ({
                cells: [
                  dShort(s.date),
                  s.supplier,
                  s.gstin,
                  s.invoiceNo,
                  amt(s.taxable),
                  amt(s.cgst),
                  amt(s.sgst),
                ],
              })),
              {
                kind: 'total' as const,
                cells: [
                  `${source.length} Purchases`,
                  '',
                  '',
                  '',
                  amt(sum(source, (s) => s.taxable)),
                  amt(sum(source, (s) => s.cgst)),
                  amt(sum(source, (s) => s.sgst)),
                ],
              },
            ]}
          />
        </React.Fragment>,
      ]}
    />
  );
};
