import { describe, expect, it } from 'vite-plus/test';
import { FixedClock, SequentialIdGenerator, type ExecutionContext } from '../../../kernel/index.js';
import { composeGstr1Report } from './compose.js';
import { GetGstr1Report } from './get-gstr1-report.js';
import type { Gstr1SourceLine } from './ports.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const GENERATED = '2026-12-12T06:00:00.000Z';

const ctx: ExecutionContext = {
  organizationId: ORG,
  stationId: STATION,
  businessDayId: null,
  actorId: '33333333-3333-4333-8333-333333333333',
  correlationId: null,
  clock: new FixedClock(new Date(GENERATED)),
  ids: new SequentialIdGenerator(),
};

function line(partial: Partial<Gstr1SourceLine>): Gstr1SourceLine {
  return {
    saleId: 'sale-1',
    documentNumber: 'SAL-1',
    createdAt: '2026-12-01T10:00:00.000Z',
    date: '2026-12-01',
    taxCategory: 'GST',
    productType: 'LUBRICANT',
    saleType: 'Product',
    productName: 'Engine Oil',
    productUnit: 'Nos',
    quantity: 1,
    hsnCode: '27101981',
    description: 'Engine Oil',
    uqc: 'NOS',
    gstRate: 18,
    taxable: 100,
    cgst: 9,
    sgst: 9,
    igst: 0,
    cess: 0,
    lineTotal: 118,
    customerGstin: '',
    customerName: 'Walk-in',
    placeOfSupply: '32',
    ...partial,
  };
}

function sum(rows: { taxable: number; igst: number; cgst: number; sgst: number; cess: number }[]) {
  return {
    taxable: Math.round(rows.reduce((a, r) => a + r.taxable, 0) * 100) / 100,
    igst: Math.round(rows.reduce((a, r) => a + r.igst, 0) * 100) / 100,
    cgst: Math.round(rows.reduce((a, r) => a + r.cgst, 0) * 100) / 100,
    sgst: Math.round(rows.reduce((a, r) => a + r.sgst, 0) * 100) / 100,
    cess: Math.round(rows.reduce((a, r) => a + r.cess, 0) * 100) / 100,
  };
}

const query = {
  stationId: STATION,
  from: '2026-12-01',
  to: '2026-12-31',
  period: '1–31 Dec 2026',
};

describe('composeGstr1Report', () => {
  it('splits B2B and B2C small, groups HSN + rate, reconciles totals, and excludes fuel/non-GST', () => {
    const b2b1 = line({
      saleId: 'b2b-1',
      documentNumber: 'SAL-1',
      customerGstin: '32AAAAA1234A1Z5',
      customerName: 'Kochi Metro',
      productName: 'Servo Pride',
      hsnCode: '27101981',
      taxable: 100,
      cgst: 9,
      sgst: 9,
      lineTotal: 118,
      quantity: 2,
    });
    const b2b2 = line({
      saleId: 'b2b-1-extra',
      documentNumber: 'SAL-1',
      customerGstin: '32AAAAA1234A1Z5',
      customerName: 'Kochi Metro',
      productName: 'Coolant',
      hsnCode: '38200000',
      taxable: 50,
      cgst: 4.5,
      sgst: 4.5,
      lineTotal: 59,
      quantity: 1,
    });
    const b2cs1 = line({
      saleId: 'b2c-1',
      documentNumber: 'SAL-2',
      taxable: 100,
      cgst: 9,
      sgst: 9,
      lineTotal: 118,
    });
    const b2cs2 = line({
      saleId: 'b2c-2',
      documentNumber: 'SAL-3',
      taxable: 50,
      cgst: 4.5,
      sgst: 4.5,
      lineTotal: 59,
      quantity: 3,
    });
    const otherRate = line({
      saleId: 'b2c-3',
      documentNumber: 'SAL-4',
      taxable: 100,
      cgst: 6,
      sgst: 6,
      lineTotal: 112,
      gstRate: 12,
    });
    const otherPlace = line({
      saleId: 'b2c-4',
      documentNumber: 'SAL-5',
      taxable: 25,
      cgst: 0,
      sgst: 0,
      igst: 4.5,
      lineTotal: 29.5,
      placeOfSupply: '29',
    });
    // The previous line is B2C large, not B2C small; keep the B2CS check on intra-state rows.
    const b2cOtherPlace = line({
      saleId: 'b2c-5',
      documentNumber: 'SAL-6',
      taxable: 25,
      cgst: 2.25,
      sgst: 2.25,
      lineTotal: 29.5,
      placeOfSupply: '29',
    });

    const report = composeGstr1Report(
      {
        stationName: 'Sree Lakshmi Fuels',
        stationGstin: '32AAKFS4821M1Z7',
        lines: [
          b2b1,
          b2b2,
          b2cs1,
          b2cs2,
          otherRate,
          otherPlace,
          b2cOtherPlace,
          line({
            saleId: 'fuel-1',
            documentNumber: 'SAL-FUEL',
            taxCategory: 'FUEL_VAT',
            productType: 'FUEL',
            saleType: 'Fuel',
          }),
          line({
            saleId: 'fuel-2',
            documentNumber: 'SAL-FUEL-GST',
            productType: 'FUEL',
            saleType: 'Fuel',
          }),
          line({ saleId: 'non-gst', documentNumber: 'SAL-NON', taxCategory: 'NON_TAXABLE' }),
          line({ saleId: 'exempt', documentNumber: 'SAL-EXEMPT', taxCategory: 'EXEMPT' }),
          line({ saleId: 'old', documentNumber: 'SAL-OLD', date: '2026-11-30' }),
        ],
      },
      query,
      GENERATED,
    );

    expect(report.filters).toEqual({
      period: '1–31 Dec 2026',
      gstin: '32AAKFS4821M1Z7',
      station: 'Sree Lakshmi Fuels',
    });
    expect(report.b2b).toHaveLength(1);
    expect(report.b2b[0]).toMatchObject({
      invoiceNo: 'SAL-1',
      gstin: '32AAAAA1234A1Z5',
      name: 'Kochi Metro',
      rate: 18,
      taxable: 150,
      cgst: 13.5,
      sgst: 13.5,
      value: 177,
      items: 'Servo Pride × 2, Coolant × 1',
    });
    expect(report.b2cs).toEqual([
      expect.objectContaining({
        placeOfSupply: '29',
        rate: 18,
        taxable: 25,
        cgst: 2.25,
        sgst: 2.25,
      }),
      expect.objectContaining({ placeOfSupply: '32', rate: 12, taxable: 100, cgst: 6, sgst: 6 }),
      expect.objectContaining({
        placeOfSupply: '32',
        rate: 18,
        taxable: 150,
        cgst: 13.5,
        sgst: 13.5,
      }),
    ]);
    expect(
      report.b2cs.some(
        (row) => row.placeOfSupply === '29' && row.taxable === 25 && row.igst === 4.5,
      ),
    ).toBe(false);

    const included = [...report.b2b, ...report.b2cs];
    expect(sum(report.hsn)).toEqual(sum(included));
    expect(report.hsn).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tab: 'B2B', hsn: '27101981', rate: 18, qty: 2, taxable: 100 }),
        expect.objectContaining({ tab: 'B2B', hsn: '38200000', rate: 18, qty: 1, taxable: 50 }),
        expect.objectContaining({ tab: 'B2C', hsn: '27101981', rate: 12, taxable: 100 }),
      ]),
    );

    expect(report.docs).toEqual([
      {
        nature: 'Invoices for outward supply',
        from: 'SAL-1',
        to: 'SAL-6',
        total: 5,
        cancelled: 0,
        netIssued: 5,
      },
    ]);
    expect(report.fuelExcluded).toBe(236);
    expect(report.totals.hsn).toEqual(report.totals.all);
    expect(report.totals.b2b.invoiceCount).toBe(1);
    expect(report.totals.b2csBuildUp).toEqual({
      taxable: report.totals.b2cs.taxable,
      tax: report.totals.b2cs.totalTax,
    });
  });

  it('includes GST income in B2CS, build-up, and HSN B2C, separates document series, and preserves HSN UQCs', () => {
    const report = composeGstr1Report(
      {
        stationName: 'Sree Lakshmi Fuels',
        stationGstin: '32AAKFS4821M1Z7',
        fuelExcluded: 125000,
        lines: [
          line({
            saleId: 's1',
            documentNumber: 'SAL-001',
            invoiceNumber: 'INV-2026-0001',
            customerGstin: '32AAAAA1234A1Z5',
            customerName: 'Kochi Metro',
            hsnCode: '27101981',
            uqc: 'LTR',
            quantity: 5,
            taxable: 500,
            cgst: 45,
            sgst: 45,
            lineTotal: 590,
          }),
          line({
            saleId: 's2',
            documentNumber: 'SAL-002',
            invoiceNumber: 'INV-2026-0002',
            customerGstin: '32AAAAA1234A1Z5',
            customerName: 'Kochi Metro',
            hsnCode: '27101981',
            uqc: 'NOS',
            quantity: 2,
            taxable: 200,
            cgst: 18,
            sgst: 18,
            lineTotal: 236,
          }),
          line({
            saleId: 's3',
            documentNumber: 'SAL-003',
            hsnCode: '27101981',
            uqc: 'NOS',
            quantity: 1,
            taxable: 100,
            cgst: 9,
            sgst: 9,
            lineTotal: 118,
          }),
        ],
        incomeLines: [
          {
            incomeId: 'inc-1',
            date: '2026-12-10',
            taxCategory: 'GST',
            categoryName: 'Air & Tyre Service',
            hsnCode: '998729',
            gstRate: 18,
            taxable: 200,
            cgst: 18,
            sgst: 18,
            igst: 0,
            cess: 0,
            placeOfSupply: '32',
          },
          {
            incomeId: 'inc-non-gst',
            date: '2026-12-11',
            taxCategory: 'NON_TAXABLE',
            categoryName: 'Scrap',
            gstRate: 0,
            taxable: 100,
            cgst: 0,
            sgst: 0,
            igst: 0,
            cess: 0,
            placeOfSupply: '32',
          },
          {
            incomeId: 'inc-old',
            date: '2026-11-30',
            taxCategory: 'GST',
            categoryName: 'Old',
            hsnCode: '998729',
            gstRate: 18,
            taxable: 50,
            cgst: 4.5,
            sgst: 4.5,
            igst: 0,
            cess: 0,
            placeOfSupply: '32',
          },
        ],
      },
      query,
      GENERATED,
    );

    expect(report.fuelExcluded).toBe(125000);
    // Table 7 includes both B2CS product sale (100) and GST income (200)
    expect(report.b2cs).toEqual([
      { placeOfSupply: '32', rate: 18, taxable: 300, cgst: 27, sgst: 27, igst: 0, cess: 0 },
    ]);
    expect(report.b2csBuildUp).toEqual([
      { label: 'Product Sales, GST', taxable: 800, tax: 144, sign: 1 },
      { label: 'less: invoiced to GSTIN customers (4A)', taxable: 700, tax: 126, sign: -1 },
      { label: 'Taxable Income, GST', taxable: 200, tax: 36, sign: 1 },
    ]);
    expect(report.totals.b2csBuildUp).toEqual({ taxable: 300, tax: 54 });
    // Table 12 preserves distinct UQCs (LTR vs NOS) and includes SAC 998729 for income
    expect(report.hsn).toEqual([
      expect.objectContaining({
        tab: 'B2B',
        hsn: '27101981',
        uqc: 'LTR',
        qty: 5,
        taxable: 500,
        totalTax: 90,
      }),
      expect.objectContaining({
        tab: 'B2B',
        hsn: '27101981',
        uqc: 'NOS',
        qty: 2,
        taxable: 200,
        totalTax: 36,
      }),
      expect.objectContaining({
        tab: 'B2C',
        hsn: '27101981',
        uqc: 'NOS',
        qty: 1,
        taxable: 100,
        totalTax: 18,
      }),
      expect.objectContaining({
        tab: 'B2C',
        hsn: '998729',
        uqc: 'OTH',
        qty: 0,
        taxable: 200,
        totalTax: 36,
      }),
    ]);
    expect(report.totals.hsn).toEqual(report.totals.all);
    // Table 13 keeps INV-2026-* and SAL-* as separate series
    expect(report.docs).toEqual([
      {
        nature: 'Invoices for outward supply',
        from: 'INV-2026-0001',
        to: 'INV-2026-0002',
        total: 2,
        cancelled: 0,
        netIssued: 2,
      },
      {
        nature: 'Invoices for outward supply',
        from: 'SAL-003',
        to: 'SAL-003',
        total: 1,
        cancelled: 0,
        netIssued: 1,
      },
    ]);
  });

  it('rejects reversed periods at the use-case seam', async () => {
    const result = await new GetGstr1Report({
      reader: { read: async () => ({ lines: [] }) },
    }).execute({ stationId: STATION, from: '2026-12-31', to: '2026-12-01' }, ctx);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.code).toBe('VALIDATION_ERROR');
  });

  it('validates inclusive business dates and passes only station + period to the reader', async () => {
    let seen: unknown = null;
    const result = await new GetGstr1Report({
      reader: {
        read: async (readQuery) => {
          seen = readQuery;
          return { lines: [] };
        },
      },
    }).execute({ stationId: STATION, from: '2026-12-01', to: '2026-12-31' }, ctx);
    expect(result.success).toBe(true);
    expect(seen).toEqual({
      organizationId: ORG,
      stationId: STATION,
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(result.success && result.data.generatedAt).toBe(GENERATED);
  });
});
