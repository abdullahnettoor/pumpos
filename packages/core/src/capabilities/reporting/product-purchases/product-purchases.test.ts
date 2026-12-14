import { describe, expect, it } from 'vite-plus/test';
import type { ProductPurchaseLine } from '@pump/shared';
import { FixedClock, SequentialIdGenerator, type ExecutionContext } from '../../../kernel/index.js';
import { composeProductPurchasesReport } from './compose.js';
import { GetProductPurchasesReport } from './get-product-purchases-report.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const ctx: ExecutionContext = {
  organizationId: ORG,
  stationId: STATION,
  businessDayId: null,
  actorId: '33333333-3333-4333-8333-333333333333',
  correlationId: null,
  clock: new FixedClock(new Date('2026-12-12T06:00:00.000Z')),
  ids: new SequentialIdGenerator(),
};

const fuel: ProductPurchaseLine = {
  date: '2026-12-01',
  supplierId: '44444444-4444-4444-8444-444444444401',
  supplier: 'IOCL',
  gstin: 'GSTIN1',
  billNo: 'F1',
  billDate: '2026-11-30',
  productId: '55555555-5555-4555-8555-555555555501',
  product: 'HSD',
  category: 'Fuel',
  type: 'Fuel',
  unit: 'L',
  qty: 1000,
  rate: 90,
  taxable: 90000,
  cgst: 0,
  sgst: 0,
  igst: 0,
  vat: 2700,
  total: 92700,
};
const product: ProductPurchaseLine = {
  date: '2026-12-02',
  supplierId: '44444444-4444-4444-8444-444444444402',
  supplier: 'Servo',
  gstin: 'GSTIN2',
  billNo: 'P1',
  billDate: '2026-12-02',
  productId: '55555555-5555-4555-8555-555555555502',
  product: 'Engine Oil',
  category: 'Engine oil',
  type: 'Product',
  unit: 'Nos',
  qty: 10,
  rate: 300,
  taxable: 3000,
  cgst: 270,
  sgst: 270,
  igst: 0,
  vat: 0,
  total: 3540,
};

describe('GetProductPurchasesReport', () => {
  it('composes fuel VAT and product GST without mixing tax types', async () => {
    const result = await new GetProductPurchasesReport({
      reader: { read: async () => ({ lines: [fuel, product] }) },
    }).execute({ stationId: STATION, from: '2026-12-01', to: '2026-12-31' }, ctx);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.totals).toEqual({
      taxable: 93000,
      cgst: 270,
      sgst: 270,
      igst: 0,
      vat: 2700,
      total: 96240,
      gst: 540,
    });
    expect(result.data.fuelTotals.vat).toBe(2700);
    expect(result.data.fuelTotals.gst).toBe(0);
    expect(result.data.productTotals.gst).toBe(540);
    expect(result.data.productTotals.vat).toBe(0);
    expect(result.data.byProduct).toEqual([
      expect.objectContaining({ product: 'HSD', type: 'Fuel', qty: 1000, avgRate: 90 }),
      expect.objectContaining({ product: 'Engine Oil', type: 'Product', qty: 10, avgRate: 300 }),
    ]);
  });

  it('filters by supplier and product at the use-case seam', () => {
    const report = composeProductPurchasesReport(
      { lines: [product, fuel] },
      {
        from: '2026-12-01',
        to: '2026-12-31',
        period: 'Dec 1–31, 2026',
        generatedAt: '2026-12-12T06:00:00.000Z',
        supplierId: fuel.supplierId,
        supplier: 'IOCL',
      },
    );
    expect(report.lines).toEqual([fuel]);
    expect(report.filters.supplier).toBe('IOCL');
    expect(report.bySupplier).toEqual([
      expect.objectContaining({ supplier: 'IOCL', invoices: 1, hasFuel: true, hasProduct: false }),
    ]);
  });

  it('sorts byProduct fuel-first and populates type summaries', () => {
    const report = composeProductPurchasesReport(
      { lines: [product, fuel] },
      {
        from: '2026-12-01',
        to: '2026-12-31',
        period: 'Dec 1–31, 2026',
        generatedAt: '2026-12-12T06:00:00.000Z',
      },
    );
    expect(report.byProduct.map((p) => p.product)).toEqual(['HSD', 'Engine Oil']);
    expect(report.fuelSummary).toMatchObject({ type: 'Fuel', invoices: 1, qty: 1000 });
    expect(report.productSummary).toMatchObject({ type: 'Product', invoices: 1, qty: 10 });
  });

  it('rejects reversed periods', async () => {
    const result = await new GetProductPurchasesReport({
      reader: { read: async () => ({ lines: [] }) },
    }).execute({ stationId: STATION, from: '2026-12-31', to: '2026-12-01' }, ctx);
    expect(result.success).toBe(false);
  });
});
