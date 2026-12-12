import { describe, expect, it } from 'vite-plus/test';
import type { Gstr1Report } from '@pump/shared';
import { toCsv } from '../exportCsv.js';
import { GSTR1_CSV_COLUMNS, gstr1CsvRows } from './gstr1Export.js';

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
  b2csBuildUp: [],
  hsn: [
    {
      tab: 'B2B',
      hsn: '27101981',
      description: 'Engine Oil',
      uqc: 'NOS',
      qty: 1,
      rate: 18,
      taxable: 100,
      cgst: 9,
      sgst: 9,
      igst: 0,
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
  fuelExcluded: 0,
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
    hsn: { taxable: 100, igst: 0, cgst: 9, sgst: 9, cess: 0, totalTax: 18 },
    hsnByTab: {
      B2B: { taxable: 100, igst: 0, cgst: 9, sgst: 9, cess: 0, totalTax: 18 },
      B2C: { taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0, totalTax: 0 },
    },
  },
};

describe('GSTR-1 CSV export', () => {
  it('exports all in-scope tables through shared CSV columns', () => {
    const rows = gstr1CsvRows(report);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          section: 'Table 4A — B2B invoices',
          invoiceNo: 'SAL-1',
          value: 118,
        }),
        expect.objectContaining({
          section: 'Table 7 — B2C small',
          placeOfSupply: '32',
          rate: 18,
          taxable: 100,
        }),
        expect.objectContaining({ section: 'Table 12 — HSN (B2B)', hsn: '27101981', totalTax: 18 }),
        expect.objectContaining({
          section: 'Table 13 — Documents issued',
          nature: 'Invoices for outward supply',
          total: 1,
          netIssued: 1,
        }),
      ]),
    );
    const csv = toCsv(GSTR1_CSV_COLUMNS, rows);
    expect(csv).toContain('Section,Customer GSTIN,Customer name');
    expect(csv).toContain('Table 4A — B2B invoices,32AAAAA1234A1Z5,Kochi Metro,SAL-1');
    expect(csv).toContain('Invoices for outward supply,SAL-1,SAL-1,1,0,1');
  });
});
