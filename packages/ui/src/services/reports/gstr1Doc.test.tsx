import React from 'react';
import path from 'node:path';
import { Font, renderToBuffer } from '@react-pdf/renderer';
import { describe, expect, it } from 'vite-plus/test';
import type { Gstr1Report } from '@pump/shared';
import { Gstr1Doc, docRows, hsnRows } from './gstr1Doc.js';

const fontsDir = path.resolve(__dirname, '../../../../../apps/desktop/public/fonts');

const report: Gstr1Report = {
  stationId: '22222222-2222-4222-8222-222222222222',
  from: '2026-12-01',
  to: '2026-12-31',
  generatedAt: '2026-12-12T06:00:00.000Z',
  filters: { period: '1–31 Dec 2026', gstin: '32AAKFS4821M1Z7', station: 'Sree Lakshmi Fuels' },
  b2b: [
    {
      gstin: '32AAAAA1234A1Z5',
      name: 'Kochi Metro',
      invoiceNo: 'SAL-1',
      date: '2026-12-04',
      placeOfSupply: '32',
      rate: 18,
      taxable: 100,
      cgst: 9,
      sgst: 9,
      igst: 0,
      cess: 0,
      value: 118,
      items: 'Engine Oil × 1',
    },
  ],
  b2cs: [{ placeOfSupply: '32', rate: 18, taxable: 100, cgst: 9, sgst: 9, igst: 0, cess: 0 }],
  b2csBuildUp: [
    { label: 'Product Sales, GST', taxable: 200, tax: 36, sign: 1 },
    { label: 'less: invoiced to GSTIN customers (4A)', taxable: 100, tax: 18, sign: -1 },
  ],
  hsn: [
    {
      tab: 'B2B',
      hsn: '27101981',
      description: 'Engine Oil',
      uqc: 'NOS',
      qty: 1,
      rate: 18,
      taxable: 100,
      igst: 0,
      cgst: 9,
      sgst: 9,
      cess: 0,
      totalTax: 18,
    },
    {
      tab: 'B2C',
      hsn: '27101981',
      description: 'Engine Oil',
      uqc: 'NOS',
      qty: 1,
      rate: 18,
      taxable: 100,
      igst: 0,
      cgst: 9,
      sgst: 9,
      cess: 0,
      totalTax: 18,
    },
  ],
  docs: [
    {
      nature: 'Invoices for outward supply',
      from: 'SAL-1',
      to: 'SAL-1',
      total: 1,
      cancelled: 0,
      netIssued: 1,
    },
  ],
  fuelExcluded: 50000,
  totals: {
    all: { taxable: 200, igst: 0, cgst: 18, sgst: 18, cess: 0, totalTax: 36 },
    b2b: {
      taxable: 100,
      igst: 0,
      cgst: 9,
      sgst: 9,
      cess: 0,
      totalTax: 18,
      value: 118,
      invoiceCount: 1,
    },
    b2cs: { taxable: 100, igst: 0, cgst: 9, sgst: 9, cess: 0, totalTax: 18 },
    b2csBuildUp: { taxable: 100, tax: 18 },
    hsn: { taxable: 200, igst: 0, cgst: 18, sgst: 18, cess: 0, totalTax: 36 },
    hsnByTab: {
      B2B: { taxable: 100, igst: 0, cgst: 9, sgst: 9, cess: 0, totalTax: 18 },
      B2C: { taxable: 100, igst: 0, cgst: 9, sgst: 9, cess: 0, totalTax: 18 },
    },
  },
};

describe('Gstr1Doc', () => {
  it('renders the approved GSTR-1 tables as a PDF', async () => {
    Font.clear();
    Font.register({
      family: 'Plus Jakarta Sans',
      fonts: [
        { src: `${fontsDir}/PlusJakartaSans-Regular.ttf` },
        { src: `${fontsDir}/PlusJakartaSans-Bold.ttf`, fontWeight: 700 },
      ],
    });
    Font.register({
      family: 'Geist Mono',
      fonts: [
        { src: `${fontsDir}/GeistMono-Regular.ttf` },
        { src: `${fontsDir}/GeistMono-Medium.ttf`, fontWeight: 700 },
      ],
    });
    try {
      const bytes = await renderToBuffer(
        <Gstr1Doc
          data={report}
          ctx={{ stationName: 'Sree Lakshmi Fuels', generatedAt: report.generatedAt }}
        />,
      );
      expect(bytes.subarray(0, 4).toString()).toBe('%PDF');
    } finally {
      Font.clear();
      Font.register({
        family: 'Plus Jakarta Sans',
        fonts: [
          { src: '/fonts/PlusJakartaSans-Regular.ttf' },
          { src: '/fonts/PlusJakartaSans-Bold.ttf', fontWeight: 700 },
        ],
      });
      Font.register({
        family: 'Geist Mono',
        fonts: [
          { src: '/fonts/GeistMono-Regular.ttf' },
          { src: '/fonts/GeistMono-Medium.ttf', fontWeight: 700 },
        ],
      });
    }
  });

  it('emits document net issued and reconciliation rows', () => {
    const doc = docRows(report.docs)[0];
    expect(doc && 'cells' in doc ? doc.cells.at(-1) : undefined).toBe('1');
    const hsn = hsnRows(report);
    expect(hsn.some((row) => row.kind === 'total')).toBe(true);
    expect(
      hsn.some(
        (row) =>
          row.kind === 'subtotal' &&
          'cells' in row &&
          row.cells[0] === 'Check: Table 4A + Table 7 (must agree)',
      ),
    ).toBe(true);
  });
});
