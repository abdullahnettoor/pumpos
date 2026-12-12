import React from 'react';
import path from 'node:path';
import { Font, renderToBuffer } from '@react-pdf/renderer';
import { describe, expect, it } from 'vite-plus/test';
import { composeGstr3bReport } from '@pump/core';
import { Gstr3bDoc, itcRows, outwardRows, paymentLines } from './gstr3bDoc.js';

const query = {
  stationId: '22222222-2222-4222-8222-222222222222',
  from: '2026-12-01',
  to: '2026-12-31',
  period: '1–31 Dec 2026',
};

const report = composeGstr3bReport(
  {
    lines: [
      {
        saleId: 'sale-1',
        documentNumber: 'SAL-1',
        createdAt: '2026-12-01T10:00:00.000Z',
        date: '2026-12-01',
        taxCategory: 'GST',
        productType: 'LUBRICANT',
        saleType: 'Product',
        productName: 'Engine Oil',
        quantity: 1,
        gstRate: 18,
        taxable: 100,
        cgst: 9,
        sgst: 9,
        igst: 0,
        cess: 0,
        lineTotal: 118,
        customerGstin: '32AAAAA1234A1Z5',
        customerName: 'Kochi Metro',
      },
    ],
    incomeLines: [],
    fuelExcluded: 500,
    stationName: 'Sree Lakshmi Fuels',
    stationGstin: '32AAKFS4821M1Z7',
  },
  [
    {
      date: '2026-12-02',
      supplier: 'Kerala Auto Accessories',
      gstin: '32AAAAA1234A1Z5',
      invoiceNo: 'PUR-1',
      taxable: 50,
      cgst: 4.5,
      sgst: 4.5,
      igst: 0,
      cess: 0,
    },
  ],
  query,
  '2026-12-12T06:00:00.000Z',
);

function cells(row: ReturnType<typeof outwardRows>[number] | undefined): unknown[] {
  return row && 'cells' in row ? row.cells : [];
}

function firstText(row: ReturnType<typeof outwardRows>[number] | undefined): string {
  const first = cells(row)[0];
  if (typeof first === 'string') return first;
  if (first && typeof first === 'object' && 'text' in first) return String(first.text);
  return '';
}

describe('Gstr3bDoc', () => {
  it('renders the approved GSTR-3B tables as a PDF', async () => {
    const fontsDir = path.resolve(__dirname, '../../../../../apps/desktop/public/fonts');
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
        <Gstr3bDoc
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

  it('keeps unsupported rows dashed, nil rows nil, reconciliation, ITC and payment core-fed', () => {
    const outward = outwardRows(report);
    expect(firstText(outward.find((row) => firstText(row).includes('(a)')))).toContain(
      'Outward taxable',
    );
    expect(cells(outward.find((row) => firstText(row).includes('(d)')))).toEqual([
      expect.objectContaining({ text: expect.stringContaining('reverse charge') }),
      '—',
      '—',
      '—',
      '—',
      '—',
    ]);
    expect(cells(outward.find((row) => firstText(row).includes('(e)')))).toContain('');
    expect(
      outward.some(
        (row) =>
          firstText(row).includes('agrees with 3.1(a)') && !firstText(row).includes('DIFFERS'),
      ),
    ).toBe(true);

    const itc = itcRows(report);
    expect(
      itc.some(
        (row) =>
          row.kind === 'total' &&
          'cells' in row &&
          row.cells[0] === '(C) Net ITC available (A − B)',
      ),
    ).toBe(true);

    const payment = paymentLines(report);
    expect(payment.find((row) => row.head === 'cgst')).toMatchObject({
      payable: 9,
      itc: 4.5,
      cash: 4.5,
      carried: 0,
    });
    expect(payment.find((row) => row.head === 'sgst')).toMatchObject({
      payable: 9,
      itc: 4.5,
      cash: 4.5,
      carried: 0,
    });
  });
});
