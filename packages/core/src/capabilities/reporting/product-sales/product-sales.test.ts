import { describe, expect, it } from 'vite-plus/test';
import { FixedClock, SequentialIdGenerator, type ExecutionContext } from '../../../kernel/index.js';
import { GetProductSalesReport } from './get-product-sales-report.js';
import type {
  ProductSalesReportQuery,
  ProductSalesReportReader,
  ProductSalesReportSource,
} from './ports.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const P_MS = '33333333-3333-4333-8333-333333333301';
const P_HSD = '33333333-3333-4333-8333-333333333302';
const P_OIL = '33333333-3333-4333-8333-333333333303';
const P_MISC = '33333333-3333-4333-8333-333333333304';
const S1 = '44444444-4444-4444-8444-444444444401';
const S2 = '44444444-4444-4444-8444-444444444402';
const N1 = '55555555-5555-4555-8555-555555555501';
const N2 = '55555555-5555-4555-8555-555555555502';
const A1 = '66666666-6666-4666-8666-666666666601';
const A2 = '66666666-6666-4666-8666-666666666602';

function makeCtx(): ExecutionContext {
  return {
    organizationId: ORG,
    stationId: STATION,
    actorId: A1,
    businessDayId: null,
    correlationId: 'corr-test',
    clock: new FixedClock(new Date('2026-10-10T10:00:00Z')),
    ids: new SequentialIdGenerator(),
  };
}

function makeSource(): ProductSalesReportSource {
  return {
    days: [
      { businessDate: '2026-10-01', status: 'CLOSED' },
      { businessDate: '2026-10-02', status: 'OPEN' },
    ],
    fuelReadings: [
      {
        businessDate: '2026-10-01',
        dayStatus: 'CLOSED',
        shiftId: S1,
        shiftSequence: 1,
        shiftTemplateName: 'Morning',
        nozzleId: N1,
        nozzleName: 'N1',
        duId: 'du-1',
        duName: 'DU-1',
        productId: P_MS,
        productName: 'Petrol (MS)',
        productCode: 'MS',
        productUnit: 'L',
        taxCategory: 'FUEL_VAT',
        vatRate: 25,
        attendantId: A1,
        attendantName: 'Ravi',
        openingReading: 1000,
        closingReading: 1120,
        testingVolume: 20,
        netVolume: 100,
        unitPrice: 100,
        salesValue: 10000,
      },
      {
        businessDate: '2026-10-02',
        dayStatus: 'OPEN',
        shiftId: S2,
        shiftSequence: 1,
        shiftTemplateName: 'Morning',
        nozzleId: N1,
        nozzleName: 'N1',
        duId: 'du-1',
        duName: 'DU-1',
        productId: P_MS,
        productName: 'Petrol (MS)',
        productCode: 'MS',
        productUnit: 'L',
        taxCategory: 'FUEL_VAT',
        vatRate: 25,
        attendantId: A2,
        attendantName: 'Meena',
        openingReading: 1120,
        closingReading: 1220,
        testingVolume: 0,
        netVolume: 100,
        unitPrice: 105,
        salesValue: 10500,
      },
      {
        businessDate: '2026-10-01',
        dayStatus: 'CLOSED',
        shiftId: S1,
        shiftSequence: 1,
        shiftTemplateName: 'Morning',
        nozzleId: N2,
        nozzleName: 'N2',
        duId: 'du-2',
        duName: 'DU-2',
        productId: P_HSD,
        productName: 'Diesel (HSD)',
        productCode: 'HSD',
        productUnit: 'L',
        taxCategory: 'FUEL_VAT',
        vatRate: 20,
        attendantId: A2,
        attendantName: 'Meena',
        openingReading: 2000,
        closingReading: 2050,
        testingVolume: 0,
        netVolume: 50,
        unitPrice: 90,
        salesValue: 4500,
      },
    ],
    productSales: [
      {
        businessDate: '2026-10-01',
        dayStatus: 'CLOSED',
        shiftId: S1,
        attendantId: A1,
        productId: P_OIL,
        productName: 'Servo 4T 1L',
        productCode: 'SV4T',
        productType: 'LUBRICANT',
        productCategory: 'Engine oil',
        unit: 'Nos',
        unitPrice: 400,
        qty: 3,
        taxable: 1016.95,
        cgst: 91.53,
        sgst: 91.52,
        igst: 0,
        cess: 0,
        vat: 0,
        total: 1200,
      },
      {
        businessDate: '2026-10-02',
        dayStatus: 'OPEN',
        shiftId: S2,
        attendantId: A2,
        productId: P_MISC,
        productName: 'Wiper Blade',
        productCode: 'WB',
        productType: 'ACCESSORY',
        productCategory: null,
        unit: 'Nos',
        unitPrice: 200,
        qty: 2,
        taxable: 338.98,
        cgst: 30.51,
        sgst: 30.51,
        igst: 0,
        cess: 0,
        vat: 0,
        total: 400,
      },
    ],
    previous: {
      total: 20000,
      fuelL: 200,
      productValue: 1000,
    },
    filterOptions: {
      products: [
        { id: P_MS, name: 'Petrol (MS)', productType: 'FUEL', category: null },
        { id: P_HSD, name: 'Diesel (HSD)', productType: 'FUEL', category: null },
        { id: P_OIL, name: 'Servo 4T 1L', productType: 'LUBRICANT', category: 'Engine oil' },
        { id: P_MISC, name: 'Wiper Blade', productType: 'ACCESSORY', category: null },
      ],
      shifts: [
        { id: S1, businessDate: '2026-10-01', shiftSequence: 1, templateName: 'Morning' },
        { id: S2, businessDate: '2026-10-02', shiftSequence: 1, templateName: 'Morning' },
      ],
      nozzles: [
        { id: N1, name: 'N1', duName: 'DU-1', productId: P_MS },
        { id: N2, name: 'N2', duName: 'DU-2', productId: P_HSD },
      ],
      attendants: [
        { id: A1, name: 'Ravi' },
        { id: A2, name: 'Meena' },
      ],
    },
  };
}

describe('GetProductSalesReport', () => {
  it('validates dates and optional filter UUIDs', async () => {
    const reader: ProductSalesReportReader = {
      read: async () => makeSource(),
    };
    const uc = new GetProductSalesReport({ reader });

    const inverted = await uc.execute(
      { stationId: STATION, from: '2026-10-10', to: '2026-10-01' },
      makeCtx(),
    );
    expect(inverted.success).toBe(false);
    if (!inverted.success) expect(inverted.error.code).toBe('VALIDATION_ERROR');

    const badStation = await uc.execute(
      { stationId: 'not-a-uuid', from: '2026-10-01', to: '2026-10-02' },
      makeCtx(),
    );
    expect(badStation.success).toBe(false);
    if (!badStation.success) expect(badStation.error.code).toBe('VALIDATION_ERROR');

    const badProduct = await uc.execute(
      { stationId: STATION, from: '2026-10-01', to: '2026-10-02', productId: 'not-a-uuid' },
      makeCtx(),
    );
    expect(badProduct.success).toBe(false);
  });

  it('computes previous equal span and formats full-month label', async () => {
    let seenQuery: ProductSalesReportQuery | undefined;
    const reader: ProductSalesReportReader = {
      read: async (q) => {
        seenQuery = q;
        return makeSource();
      },
    };
    const uc = new GetProductSalesReport({ reader });

    const monthRes = await uc.execute(
      { stationId: STATION, from: '2026-10-01', to: '2026-10-31' },
      makeCtx(),
    );
    expect(monthRes.success).toBe(true);
    expect(seenQuery?.previousFrom).toBe('2026-08-31');
    expect(seenQuery?.previousTo).toBe('2026-09-30');

    const sepRes = await uc.execute(
      { stationId: STATION, from: '2026-10-01', to: '2026-10-30' },
      makeCtx(),
    );
    expect(sepRes.success).toBe(true);
    if (sepRes.success) {
      expect(sepRes.data.previous).toEqual({
        from: '2026-09-01',
        to: '2026-09-30',
        label: 'Sep 2026',
        total: 20000,
        fuelL: 200,
        productValue: 1000,
      });
    }
  });

  it('aggregates fuel VAT separately from product GST, tracks rate revisions, and marks open preview days', async () => {
    const reader: ProductSalesReportReader = { read: async () => makeSource() };
    const uc = new GetProductSalesReport({ reader });

    const res = await uc.execute(
      { stationId: STATION, from: '2026-10-01', to: '2026-10-02' },
      makeCtx(),
    );
    expect(res.success).toBe(true);
    if (!res.success) return;

    const r = res.data;
    expect(r.previewDates).toEqual(['2026-10-02']);

    // Fuel: MS = 200L, total = 20500, VAT 25% inclusive -> taxable = 16400, vat = 4100
    // avgRate = 20500 / 200 = 102.5, minRate = 100, maxRate = 105
    const ms = r.lines.find((l) => l.productId === P_MS);
    expect(ms).toEqual({
      productId: P_MS,
      product: 'Petrol (MS)',
      code: 'MS',
      category: 'Fuel',
      type: 'Fuel',
      unit: 'L',
      qty: 200,
      avgRate: 102.5,
      minRate: 100,
      maxRate: 105,
      taxable: 16400,
      cgst: 0,
      sgst: 0,
      igst: 0,
      cess: 0,
      vat: 4100,
      total: 20500,
    });

    // Diesel: 50L, total 4500, VAT 20% inclusive -> taxable = 3750, vat = 750
    const hsd = r.lines.find((l) => l.productId === P_HSD);
    expect(hsd).toMatchObject({
      category: 'Fuel',
      qty: 50,
      avgRate: 90,
      minRate: 90,
      maxRate: 90,
      taxable: 3750,
      vat: 750,
      cgst: 0,
      sgst: 0,
      total: 4500,
    });

    // Uncategorised product falls under 'Uncategorised'
    const misc = r.lines.find((l) => l.productId === P_MISC);
    expect(misc).toMatchObject({
      category: 'Uncategorised',
      type: 'Product',
      vat: 0,
      cgst: 30.51,
      sgst: 30.51,
      total: 400,
    });

    expect(r.kpis).toEqual({
      totalSales: 26600,
      fuelVolume: 250,
      fuelUnit: 'L',
      productSales: 1600,
      gstTotal: 244.07,
      vatTotal: 4850,
    });

    expect(r.fuelDetail).toHaveLength(3);
    expect(r.fuelDetail[0]).toMatchObject({
      date: '2026-10-01',
      shiftLabel: '20261001-1',
      nozzle: 'N1',
      attendant: 'Ravi',
      opening: 1000,
      closing: 1120,
      testing: 20,
      netL: 100,
      rate: 100,
      value: 10000,
    });

    expect(r.daily).toEqual([
      {
        date: '2026-10-01',
        isPreview: false,
        fuelL: 150,
        ratesByProduct: { [P_MS]: 100, [P_HSD]: 90 },
        fuelValue: 14500,
        productValue: 1200,
        total: 15700,
      },
      {
        date: '2026-10-02',
        isPreview: true,
        fuelL: 100,
        ratesByProduct: { [P_MS]: 105, [P_HSD]: null },
        fuelValue: 10500,
        productValue: 400,
        total: 10900,
      },
    ]);
  });

  it('applies category, nozzle, shift, attendant, and product filters while keeping availableFilters', async () => {
    const reader: ProductSalesReportReader = { read: async () => makeSource() };
    const uc = new GetProductSalesReport({ reader });

    // Filtering by nozzleId excludes non-fuel product sales
    const byNozzle = await uc.execute(
      { stationId: STATION, from: '2026-10-01', to: '2026-10-02', nozzleId: N1 },
      makeCtx(),
    );
    expect(byNozzle.success).toBe(true);
    if (byNozzle.success) {
      expect(byNozzle.data.lines.map((l) => l.productId)).toEqual([P_MS]);
      expect(byNozzle.data.fuelDetail).toHaveLength(2);
      expect(byNozzle.data.kpis.productSales).toBe(0);
      expect(byNozzle.data.availableFilters.products).toHaveLength(4);
      expect(byNozzle.data.availableFilters.categories).toEqual([
        'Fuel',
        'Engine oil',
        'Uncategorised',
      ]);
    }

    // Filtering by category='Engine oil' excludes Fuel and Uncategorised
    const byCategory = await uc.execute(
      { stationId: STATION, from: '2026-10-01', to: '2026-10-02', category: 'Engine oil' },
      makeCtx(),
    );
    expect(byCategory.success).toBe(true);
    if (byCategory.success) {
      expect(byCategory.data.lines.map((l) => l.productId)).toEqual([P_OIL]);
      expect(byCategory.data.fuelDetail).toEqual([]);
      expect(byCategory.data.fuelColumns).toEqual([]);
    }

    // Filtering by attendantId scopes both fuel readings and product sales
    const byAttendant = await uc.execute(
      { stationId: STATION, from: '2026-10-01', to: '2026-10-02', attendantId: A1 },
      makeCtx(),
    );
    expect(byAttendant.success).toBe(true);
    if (byAttendant.success) {
      expect(byAttendant.data.lines.map((l) => l.productId)).toEqual([P_MS, P_OIL]);
      expect(byAttendant.data.kpis.totalSales).toBe(11200);
    }

    // Filtering by shiftId omits previous-period comparison instead of comparing to a zero span
    const byShift = await uc.execute(
      { stationId: STATION, from: '2026-10-01', to: '2026-10-02', shiftId: S1 },
      makeCtx(),
    );
    expect(byShift.success).toBe(true);
    if (byShift.success) {
      expect(byShift.data.previous).toBeNull();
    }
  });

  it('returns null fuelUnit and omits daily fuel totals when fuel units are mixed (L + kg)', async () => {
    const src = makeSource();
    src.fuelReadings[1] = {
      ...src.fuelReadings[1],
      productId: P_HSD,
      productName: 'CNG',
      productCode: 'CNG',
      productUnit: 'kg',
      netVolume: 80,
      unitPrice: 90,
      salesValue: 7200,
    };
    const uc = new GetProductSalesReport({ reader: { read: async () => src } });

    const res = await uc.execute(
      { stationId: STATION, from: '2026-10-01', to: '2026-10-02' },
      makeCtx(),
    );
    expect(res.success).toBe(true);
    if (!res.success) return;

    expect(res.data.kpis.fuelUnit).toBeNull();
    expect(res.data.daily.every((d) => d.fuelL === null)).toBe(true);
  });

  it('computes product minRate and maxRate from effective selling rate (total / qty)', async () => {
    const src = makeSource();
    src.productSales = [
      {
        businessDate: '2026-10-01',
        dayStatus: 'CLOSED',
        shiftId: S1,
        attendantId: A1,
        productId: P_OIL,
        productName: 'Servo 4T 1L',
        productCode: 'OIL-4T',
        productType: 'LUBRICANT',
        productCategory: 'Engine oil',
        unit: 'Nos',
        unitPrice: 400, // list MRP before discount
        qty: 3,
        taxable: 915.25,
        cgst: 82.37,
        sgst: 82.38,
        igst: 0,
        cess: 0,
        vat: 0,
        total: 1080, // effective 360/unit
      },
      {
        businessDate: '2026-10-02',
        dayStatus: 'OPEN',
        shiftId: S2,
        attendantId: A2,
        productId: P_OIL,
        productName: 'Servo 4T 1L',
        productCode: 'OIL-4T',
        productType: 'LUBRICANT',
        productCategory: 'Engine oil',
        unit: 'Nos',
        unitPrice: 400,
        qty: 1,
        taxable: 338.98,
        cgst: 30.51,
        sgst: 30.51,
        igst: 0,
        cess: 0,
        vat: 0,
        total: 400, // effective 400/unit
      },
    ];
    const uc = new GetProductSalesReport({ reader: { read: async () => src } });

    const res = await uc.execute(
      { stationId: STATION, from: '2026-10-01', to: '2026-10-02' },
      makeCtx(),
    );
    expect(res.success).toBe(true);
    if (!res.success) return;

    const oil = res.data.lines.find((l) => l.productId === P_OIL);
    expect(oil?.avgRate).toBe(370);
    expect(oil?.minRate).toBe(360);
    expect(oil?.maxRate).toBe(400);
  });
});
