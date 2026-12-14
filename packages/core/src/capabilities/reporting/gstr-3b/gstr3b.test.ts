import { describe, expect, it } from 'vite-plus/test';
import { FixedClock, SequentialIdGenerator, type ExecutionContext } from '../../../kernel/index.js';
import type { Gstr3bItcSource } from '@pump/shared';
import { composeGstr3bReport } from './compose.js';
import { GetGstr3bReport } from './get-gstr3b-report.js';
import type { Gstr1IncomeLine, Gstr1Source, Gstr1SourceLine } from '../gstr-1/ports.js';
import type { Gstr3bReadQuery, Gstr3bSource } from './ports.js';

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

function income(partial: Partial<Gstr1IncomeLine>): Gstr1IncomeLine {
  return {
    incomeId: 'income-1',
    date: '2026-12-03',
    taxCategory: 'GST',
    categoryName: 'Scrap',
    description: 'Scrap sale',
    hsnCode: '9988',
    gstRate: 18,
    taxable: 20,
    cgst: 1.8,
    sgst: 1.8,
    igst: 0,
    cess: 0,
    placeOfSupply: '32',
    ...partial,
  };
}

const query = {
  stationId: STATION,
  from: '2026-12-01',
  to: '2026-12-31',
  period: '1–31 Dec 2026',
};

function itcSource(partial: Partial<Gstr3bItcSource>): Gstr3bItcSource {
  return {
    date: '2026-12-02',
    supplier: 'Kerala Auto Accessories',
    gstin: '32AAAAA1234A1Z5',
    invoiceNo: 'PUR-1',
    taxable: 40,
    cgst: 3.6,
    sgst: 3.6,
    igst: 0,
    cess: 0,
    ...partial,
  };
}

describe('composeGstr3bReport', () => {
  it('renders the full GSTR-3B scaffolding with nil zeros and unsupported rows, not fake figures', () => {
    const report = composeGstr3bReport(
      { lines: [], incomeLines: [], fuelExcluded: 0, stationName: 'Sree Lakshmi Fuels' },
      [],
      query,
      GENERATED,
    );

    expect(report.outward.map((row) => row.code)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(report.outward.find((row) => row.code === 'a')?.taxable).toBe(0);
    expect(report.outward.find((row) => row.code === 'b')?.tax).toEqual({
      igst: 0,
      cgst: 0,
      sgst: 0,
      cess: 0,
    });
    expect(report.outward.find((row) => row.code === 'd')?.unsupported).toBe(true);
    expect(report.outward.find((row) => row.code === 'd')?.taxable).toBeUndefined();
    expect(report.itcAvailable.find((row) => row.code === '(1)–(4)')?.unsupported).toBe(true);
    expect(report.itcAvailable.find((row) => row.code === '(1)–(4)')?.tax).toBeUndefined();
    expect(report.itcAvailable.find((row) => row.code === '(5)')?.tax).toEqual({
      igst: 0,
      cgst: 0,
      sgst: 0,
      cess: 0,
    });
    expect(report.itcReversed.every((row) => row.tax?.igst === 0 && row.tax.cgst === 0)).toBe(true);
    expect(report.payment).toHaveLength(4);
    expect(report.payment.every((row) => row.payable === row.itc + row.cash)).toBe(true);
    expect(report.kpis).toEqual({
      outputGst: 0,
      netItc: 0,
      payableInCash: 0,
      nonGstFuel: 0,
    });
    expect(report.reconciliation).toEqual({
      gstr1Agrees: true,
      outputSourcesAgree: true,
      itcReconciles: true,
    });
    expect(report.filters.station).toBe('Sree Lakshmi Fuels');
  });

  it('3.1(a) equals GSTR-1 (4A + 7); output sources, ITC and 6.1 all reconcile', () => {
    const source: Gstr1Source = {
      lines: [
        line({
          saleId: 'b2b',
          documentNumber: 'SAL-1',
          customerGstin: '32AAAAA1234A1Z5',
          customerName: 'Kochi Metro',
          taxable: 100,
          cgst: 9,
          sgst: 9,
          lineTotal: 118,
        }),
        line({
          saleId: 'b2c',
          documentNumber: 'SAL-2',
          taxable: 50,
          cgst: 4.5,
          sgst: 4.5,
          lineTotal: 59,
        }),
        line({
          saleId: 'fuel',
          documentNumber: 'SAL-3',
          productType: 'FUEL',
          saleType: 'fuel',
          taxCategory: 'VAT',
          taxable: 800,
          cgst: 0,
          sgst: 0,
          lineTotal: 900,
        }),
        line({
          saleId: 'exempt',
          documentNumber: 'SAL-4',
          taxCategory: 'EXEMPT',
          taxable: 999,
          cgst: 0,
          sgst: 0,
          lineTotal: 999,
        }),
      ],
      incomeLines: [income({})],
      fuelExcluded: 900,
      stationName: 'Sree Lakshmi Fuels',
      stationGstin: '32AAKFS4821M1Z7',
    };
    const purchases = [
      itcSource({}),
      itcSource({ invoiceNo: 'PUR-2', taxable: 10, cgst: 0.9, sgst: 0.9 }),
    ];

    const report = composeGstr3bReport(source, purchases, query, GENERATED);
    const a = report.outward.find((row) => row.code === 'a');
    const e = report.outward.find((row) => row.code === 'e');
    const payable = a?.tax ?? { igst: 0, cgst: 0, sgst: 0, cess: 0 };

    expect(a?.taxable).toBe(170);
    expect(payable).toEqual({ igst: 0, cgst: 15.3, sgst: 15.3, cess: 0 });
    expect(report.gstr1).toEqual({ taxable: 170, tax: payable });
    expect(report.outputSources.map((row) => row.label)).toEqual([
      'Billed Sales invoiced to GSTIN customers',
      'Other Product Sales (billed and handover)',
      'Income with GST (scrap, rent)',
    ]);
    expect(report.outputSources.reduce((sum, row) => sum + row.taxable, 0)).toBe(170);
    expect(report.outputSources.reduce((sum, row) => sum + row.cgst, 0)).toBe(15.3);
    expect(report.outputSources.reduce((sum, row) => sum + row.sgst, 0)).toBe(15.3);
    expect(report.reconciliation).toEqual({
      gstr1Agrees: true,
      outputSourcesAgree: true,
      itcReconciles: true,
    });
    expect(e?.taxable).toBe(900);
    expect(report.kpis.nonGstFuel).toBe(900);

    expect(report.itcSources).toHaveLength(2);
    expect(report.itcSourceTotals).toMatchObject({
      taxable: 50,
      cgst: 4.5,
      sgst: 4.5,
      igst: 0,
      cess: 0,
    });
    expect(report.outputSourceTotals).toMatchObject({
      taxable: 170,
      cgst: 15.3,
      sgst: 15.3,
      totalTax: 30.6,
    });
    expect(report.itcAvailable.find((row) => row.code === '(5)')?.tax).toEqual({
      igst: 0,
      cgst: 4.5,
      sgst: 4.5,
      cess: 0,
    });
    expect(report.itcNet).toEqual({ igst: 0, cgst: 4.5, sgst: 4.5, cess: 0 });

    const cgst = report.payment.find((row) => row.head === 'cgst');
    const sgst = report.payment.find((row) => row.head === 'sgst');
    expect(cgst).toMatchObject({ payable: 15.3, itc: 4.5, cash: 10.8, carried: 0 });
    expect(sgst).toMatchObject({ payable: 15.3, itc: 4.5, cash: 10.8, carried: 0 });
    expect(report.payment.find((row) => row.head === 'igst')).toMatchObject({
      payable: 0,
      itc: 0,
      cash: 0,
      carried: 0,
    });
    expect(report.paymentTotals).toEqual({ payable: 30.6, itc: 9, cash: 21.6, carried: 0 });
    expect(report.kpis).toMatchObject({
      outputGst: 30.6,
      netItc: 9,
      payableInCash: 21.6,
    });
  });

  it('includes only in-scope inclusive-period ITC purchases; out-of-period purchases contribute nothing', () => {
    const report = composeGstr3bReport(
      { lines: [], incomeLines: [], fuelExcluded: 0 },
      [
        itcSource({ invoiceNo: 'BEFORE', date: '2026-11-30', cgst: 100, sgst: 100 }),
        itcSource({ invoiceNo: 'FIRST', date: '2026-12-01', cgst: 1, sgst: 1, taxable: 10 }),
        itcSource({ invoiceNo: 'LAST', date: '2026-12-31', cgst: 2, sgst: 2, taxable: 20 }),
        itcSource({ invoiceNo: 'AFTER', date: '2027-01-01', cgst: 100, sgst: 100 }),
      ],
      query,
      GENERATED,
    );

    expect(report.itcSources.map((row) => row.invoiceNo)).toEqual(['FIRST', 'LAST']);
    expect(report.itcSources[0]?.date).toBe('2026-12-01');
    expect(report.itcSources.at(-1)?.date).toBe('2026-12-31');
    expect(report.itcNet.cgst).toBe(3);
    expect(report.itcNet.sgst).toBe(3);
    expect(report.itcSourceTotals.taxable).toBe(30);
    expect(report.itcAvailable.find((row) => row.code === '(5)')?.tax?.cgst).toBe(3);
  });

  it('settles each head only against its own ITC; excess ITC and output heads do not cross-settle', () => {
    const source: Gstr1Source = {
      lines: [
        line({
          customerGstin: '32AAAAA1234A1Z5',
          cgst: 0,
          sgst: 0,
          igst: 18,
          taxable: 100,
          lineTotal: 118,
        }),
      ],
      fuelExcluded: 0,
    };
    const purchases = [
      itcSource({ cgst: 5, sgst: 5, igst: 5, cess: 1, taxable: 50 }),
      itcSource({ invoiceNo: 'PUR-2', cgst: 1, sgst: 1, igst: 1, cess: 0, taxable: 10 }),
    ];
    const report = composeGstr3bReport(source, purchases, query, GENERATED);

    expect(report.payment.find((row) => row.head === 'igst')).toMatchObject({
      payable: 18,
      itc: 6,
      cash: 12,
      carried: 0,
    });
    expect(report.payment.find((row) => row.head === 'cgst')).toMatchObject({
      payable: 0,
      itc: 0,
      cash: 0,
      carried: 6,
    });
    expect(report.payment.find((row) => row.head === 'sgst')).toMatchObject({ carried: 6 });
    expect(report.payment.find((row) => row.head === 'cess')).toMatchObject({ carried: 1 });
    expect(report.kpis.payableInCash).toBe(12);
  });

  it('rounds money to paise without UI maths', () => {
    const report = composeGstr3bReport(
      {
        lines: [
          line({ taxable: 100.001, cgst: 9.001, sgst: 9.001, lineTotal: 118 }),
          line({ saleId: 'sale-2', taxable: 0.01, cgst: 0.01, sgst: 0.01, lineTotal: 0.02 }),
        ],
      },
      [itcSource({ cgst: 0.01, sgst: 0.01, taxable: 0.01 })],
      query,
      GENERATED,
    );
    for (const value of Object.values(report.kpis))
      expect(Math.round(value * 100)).toBe(value * 100);
    expect(report.payment.find((row) => row.head === 'cgst')?.payable).toBe(9.01);
  });
});

describe('GetGstr3bReport', () => {
  it('rejects invalid periods before reading', async () => {
    let reads = 0;
    const reader = {
      read: async (_query: Gstr3bReadQuery): Promise<Gstr3bSource> => {
        reads += 1;
        return { gstr1: { lines: [] }, itcSources: [] };
      },
    };
    const useCase = new GetGstr3bReport({ reader });

    expect(
      (await useCase.execute({ stationId: STATION, from: 'bad', to: '2026-12-31' }, ctx)).success,
    ).toBe(false);
    expect(
      (await useCase.execute({ stationId: STATION, from: '2026-12-31', to: '2026-12-01' }, ctx))
        .success,
    ).toBe(false);
    expect(
      (
        await useCase.execute(
          { stationId: 'not-a-uuid', from: '2026-12-01', to: '2026-12-31' },
          ctx,
        )
      ).success,
    ).toBe(false);
    expect(reads).toBe(0);
  });

  it('passes organization, station and inclusive period to the reader and returns generatedAt', async () => {
    let seen: Gstr3bReadQuery | null = null;
    const reader = {
      read: async (query: Gstr3bReadQuery): Promise<Gstr3bSource> => {
        seen = query;
        return {
          gstr1: { lines: [], incomeLines: [], fuelExcluded: 0, stationName: 'Station' },
          itcSources: [],
        };
      },
    };
    const result = await new GetGstr3bReport({ reader }).execute(
      { stationId: STATION, from: '2026-12-01', to: '2026-12-31' },
      ctx,
    );

    expect(result.success).toBe(true);
    expect(seen).toEqual({
      organizationId: ORG,
      stationId: STATION,
      from: '2026-12-01',
      to: '2026-12-31',
    });
    if (result.success) {
      expect(result.data.generatedAt).toBe(GENERATED);
      expect(result.data.filters.period).toBe('1–31 Dec 2026');
    }
  });
});
