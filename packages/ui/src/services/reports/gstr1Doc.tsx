import React from 'react';
import type { Gstr1B2bRow, Gstr1Data, Gstr1DocRow, Gstr1TaxTotals } from '@pump/shared';
import {
  Column,
  Columns,
  KpiStrip,
  PTable,
  ReportDoc,
  SectionTitle,
  amt,
  dShort,
  num,
  pct,
  rs0,
  type PCol,
  type PRow,
  type ReportDocContext,
} from './reportDocKit.js';

const B2B_COLS: PCol[] = [
  { header: 'Customer GSTIN', flex: 1.4, mono: true },
  { header: 'Customer name', flex: 3, strong: true },
  { header: 'Invoice no', flex: 1.3, mono: true },
  { header: 'Date', flex: 0.7 },
  { header: 'Place of supply', flex: 1 },
  { header: 'Taxable (₹)', flex: 1.2, align: 'right', mono: true },
  { header: 'Rate', flex: 0.5, align: 'right', mono: true },
  { header: 'CGST (₹)', flex: 1, align: 'right', mono: true },
  { header: 'SGST (₹)', flex: 1, align: 'right', mono: true },
  { header: 'IGST (₹)', flex: 0.7, align: 'right', mono: true },
  { header: 'Invoice value (₹)', flex: 1.3, align: 'right', mono: true, strong: true },
];

export function b2bRows(rows: Gstr1B2bRow[], totals: Gstr1Data['totals']['b2b']): PRow[] {
  return [
    ...rows.map((r) => ({
      cells: [
        r.gstin,
        { text: r.name, detail: r.items },
        r.invoiceNo,
        dShort(r.date),
        r.placeOfSupply,
        amt(r.taxable),
        pct(r.rate, 0),
        amt(r.cgst),
        amt(r.sgst),
        amt(r.igst),
        amt(r.value),
      ],
    })),
    {
      kind: 'total' as const,
      cells: [
        `B2B total · ${totals.invoiceCount} invoices`,
        '',
        '',
        '',
        '',
        amt(totals.taxable),
        '',
        amt(totals.cgst),
        amt(totals.sgst),
        amt(totals.igst),
        amt(totals.value),
      ],
    },
  ];
}

const B2CS_COLS: PCol[] = [
  { header: 'Type', flex: 0.6 },
  { header: 'Place of supply', flex: 1.2 },
  { header: 'Rate', flex: 0.6, align: 'right', mono: true },
  { header: 'Taxable (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'CGST (₹)', flex: 1.1, align: 'right', mono: true },
  { header: 'SGST (₹)', flex: 1.1, align: 'right', mono: true },
  { header: 'Cess (₹)', flex: 0.8, align: 'right', mono: true },
];

const BUILD_COLS: PCol[] = [
  { header: 'B2CS build-up', flex: 2.6 },
  { header: 'Taxable (₹)', flex: 1.2, align: 'right', mono: true },
  { header: 'Tax (₹)', flex: 1, align: 'right', mono: true },
];

const HSN_COLS: PCol[] = [
  { header: 'HSN / SAC', flex: 0.9, mono: true, strong: true },
  { header: 'Description', flex: 2.4 },
  { header: 'UQC', flex: 0.5 },
  { header: 'Qty', flex: 0.6, align: 'right', mono: true },
  { header: 'Rate', flex: 0.5, align: 'right', mono: true },
  { header: 'Taxable (₹)', flex: 1.2, align: 'right', mono: true },
  { header: 'IGST (₹)', flex: 0.7, align: 'right', mono: true },
  { header: 'CGST (₹)', flex: 1, align: 'right', mono: true },
  { header: 'SGST (₹)', flex: 1, align: 'right', mono: true },
  { header: 'Total tax (₹)', flex: 1.1, align: 'right', mono: true, strong: true },
];

const hsnMoney = (t: Gstr1TaxTotals): string[] => [
  amt(t.taxable),
  amt(t.igst),
  amt(t.cgst),
  amt(t.sgst),
  amt(t.totalTax),
];

/** Table 12, in B2B and B2C tabs, checked against Tables 4A + 7 using core totals. */
export function hsnRows(data: Gstr1Data): PRow[] {
  const rows: PRow[] = [];
  for (const tab of ['B2B', 'B2C'] as const) {
    const inTab = data.hsn.filter((h) => h.tab === tab);
    rows.push({
      kind: 'group',
      label: `${tab} supplies`,
      detail: tab === 'B2B' ? 'agrees with Table 4A' : 'agrees with Table 7',
    });
    rows.push(
      ...inTab.map((h) => ({
        cells: [
          h.hsn,
          h.description,
          h.uqc,
          h.qty ? num(h.qty, 2) : '—',
          pct(h.rate, 0),
          ...hsnMoney(h),
        ],
      })),
    );
    rows.push({
      kind: 'subtotal',
      cells: [`${tab} subtotal`, '', '', '', '', ...hsnMoney(data.totals.hsnByTab[tab])],
    });
  }
  rows.push({ kind: 'total', cells: ['HSN total', '', '', '', '', ...hsnMoney(data.totals.hsn)] });
  rows.push({
    kind: 'subtotal',
    cells: ['Check: Table 4A + Table 7 (must agree)', '', '', '', '', ...hsnMoney(data.totals.all)],
  });
  return rows;
}

const DOC_COLS: PCol[] = [
  { header: 'Nature of document', flex: 2.4, strong: true },
  { header: 'Sr. no from', flex: 1.4, mono: true },
  { header: 'Sr. no to', flex: 1.4, mono: true },
  { header: 'Total number', flex: 1, align: 'right', mono: true },
  { header: 'Cancelled', flex: 0.9, align: 'right', mono: true },
  { header: 'Net issued', flex: 0.9, align: 'right', mono: true, strong: true },
];

export function docRows(rows: Gstr1DocRow[]): PRow[] {
  return rows.map((d) => ({
    cells: [d.nature, d.from, d.to, String(d.total), String(d.cancelled), String(d.netIssued)],
  }));
}

export const Gstr1Doc = ({ data, ctx }: { data: Gstr1Data; ctx: ReportDocContext }) => {
  const f = data.filters;
  const { all, b2b, b2cs, b2csBuildUp } = data.totals;

  return (
    <ReportDoc
      orientation="landscape"
      frame={{
        ...ctx,
        title: 'GSTR-1 — OUTWARD SUPPLIES',
        subtitle:
          'The return period’s GST outward supplies, laid out as the GSTR-1 tables the accountant keys into the GST portal.',
        filters: [
          { label: 'Return period', value: f.period },
          { label: 'GSTIN', value: f.gstin },
          { label: 'Station', value: f.station },
        ],
        notes: [
          {
            text: 'GST supplies only: Product Sales (lubes, coolant, grease, accessories) and Income recorded with GST. Fuel is outside GST and is left out of every table.',
          },
          {
            text: 'Table 4A lists GST invoices to customers with a GSTIN; Table 7 is all other GST Product Sales (incl. Handover Product Sales) plus taxable Income for B2C small, by place of supply and rate. GST is as frozen on each sale / record.',
          },
          {
            text: 'Table 12 groups the same lines by HSN / SAC + UQC + rate in B2B and B2C tabs and must agree with 4A + 7. Table 13 counts in-scope GST document series; no cancelled documents are recorded.',
          },
          {
            text: 'First version: credit / debit notes, amendments, B2C large (inter-state unregistered) and portal JSON export are not included.',
          },
        ],
      }}
      pages={[
        <React.Fragment key="p1">
          <KpiStrip
            items={[
              { l: 'Total taxable', v: rs0(all.taxable) },
              { l: 'Total tax', v: rs0(all.totalTax) },
              { l: 'B2B invoices', v: String(b2b.invoiceCount) },
              { l: 'B2CS taxable', v: rs0(b2cs.taxable) },
              { l: 'Fuel (VAT, excluded)', v: rs0(data.fuelExcluded) },
            ]}
          />
          <SectionTitle>Table 4A — B2B invoices</SectionTitle>
          <PTable cols={B2B_COLS} rows={b2bRows(data.b2b, b2b)} />
          <Columns>
            <Column flex={1.3}>
              <SectionTitle>Table 7 — B2C (small)</SectionTitle>
              <PTable
                cols={B2CS_COLS}
                rows={[
                  ...data.b2cs.map((r) => ({
                    cells: [
                      'OE',
                      r.placeOfSupply,
                      pct(r.rate, 0),
                      amt(r.taxable),
                      amt(r.cgst),
                      amt(r.sgst),
                      amt(r.cess),
                    ],
                  })),
                  {
                    kind: 'total' as const,
                    cells: [
                      'B2CS total',
                      '',
                      '',
                      amt(b2cs.taxable),
                      amt(b2cs.cgst),
                      amt(b2cs.sgst),
                      amt(b2cs.cess),
                    ],
                  },
                ]}
              />
            </Column>
            <Column>
              <SectionTitle>How Table 7 is reached</SectionTitle>
              <PTable
                cols={BUILD_COLS}
                rows={[
                  ...data.b2csBuildUp.map((b) => ({
                    cells: [b.label, amt(b.sign * b.taxable), amt(b.sign * b.tax)],
                  })),
                  {
                    kind: 'total' as const,
                    cells: ['= B2CS', amt(b2csBuildUp.taxable), amt(b2csBuildUp.tax)],
                  },
                ]}
              />
            </Column>
          </Columns>
          <SectionTitle>Table 12 — HSN-wise summary of outward supplies</SectionTitle>
          <PTable cols={HSN_COLS} rows={hsnRows(data)} />
          <SectionTitle>Table 13 — Documents issued</SectionTitle>
          <PTable cols={DOC_COLS} rows={docRows(data.docs)} />
        </React.Fragment>,
      ]}
    />
  );
};
