import { describe, expect, it } from 'vite-plus/test';
import { composeGstr3bReport } from '@pump/core';
import { toCsv } from '../exportCsv.js';
import { GSTR3B_CSV_COLUMNS, gstr3bCsvRows } from './gstr3bExport.js';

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
    },
  ],
  {
    stationId: '22222222-2222-4222-8222-222222222222',
    from: '2026-12-01',
    to: '2026-12-31',
    period: '1–31 Dec 2026',
  },
  '2026-12-12T06:00:00.000Z',
);

describe('GSTR-3B CSV export', () => {
  it('exports 3.1, 4, 6.1, output sources and ITC sources through shared CSV columns', () => {
    const rows = gstr3bCsvRows(report);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ section: '3.1 — Outward supplies', code: 'a', taxable: 100 }),
        expect.objectContaining({ section: '3.1 — Outward supplies', code: 'e', taxable: 500 }),
        expect.objectContaining({ section: '4(A) ITC available', code: '(5)', cgst: 4.5 }),
        expect.objectContaining({ section: '6.1 — Payment of tax', head: 'cgst', cash: 4.5 }),
        expect.objectContaining({ section: 'Output source', totalTax: 18 }),
        expect.objectContaining({
          section: 'ITC source — product Purchases',
          invoiceNo: 'PUR-1',
          supplier: 'Kerala Auto Accessories',
        }),
      ]),
    );
    const csv = toCsv(GSTR3B_CSV_COLUMNS, rows);
    expect(csv).toContain('Section,Code,Label');
    expect(csv).toContain('3.1 — Outward supplies,a,"Outward taxable');
    expect(csv).toContain('ITC source — product Purchases');
  });

  it('leaves unsupported rows blank instead of inventing zero figures', () => {
    const rows = gstr3bCsvRows(report);
    const reverseCharge = rows.find(
      (row) => row.section === '3.1 — Outward supplies' && row.code === 'd',
    );
    expect(reverseCharge?.taxable).toBeUndefined();
    expect(reverseCharge?.igst).toBeUndefined();
    expect(reverseCharge?.cgst).toBeUndefined();
    expect(rows.some((row) => row.section === '4(A) ITC available' && row.code === '(1)–(4)')).toBe(
      false,
    );
  });
});
