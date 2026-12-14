import { describe, expect, it } from 'vite-plus/test';
import { FixedClock, SequentialIdGenerator, type ExecutionContext } from '../../../kernel/index.js';
import { GetStockStatementReport } from './get-stock-statement-report.js';
import type {
  StockStatementReportQuery,
  StockStatementReportReader,
  StockStatementReportSource,
} from './ports.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const P_MS = '33333333-3333-4333-8333-333333333301';
const P_HSD = '33333333-3333-4333-8333-333333333302';
const P_OIL = '33333333-3333-4333-8333-333333333303';
const P_ADBLUE = '33333333-3333-4333-8333-333333333304';
const P_OTHER_FUEL = '33333333-3333-4333-8333-333333333305';

function makeCtx(): ExecutionContext {
  return {
    organizationId: ORG,
    stationId: STATION,
    actorId: '66666666-6666-4666-8666-666666666601',
    businessDayId: null,
    correlationId: 'corr-test',
    clock: new FixedClock(new Date('2026-10-04T10:00:00Z')),
    ids: new SequentialIdGenerator(),
  };
}

function makeSource(): StockStatementReportSource {
  return {
    days: [
      { businessDate: '2026-10-01', status: 'CLOSED' },
      { businessDate: '2026-10-02', status: 'CLOSED' },
      { businessDate: '2026-10-03', status: 'OPEN' },
    ],
    products: [
      {
        id: P_MS,
        name: 'Motor Spirit (MS)',
        code: 'MS',
        productType: 'FUEL',
        inventoryType: 'BULK',
        category: 'Fuel',
        unit: 'L',
        costBasis: 90,
        reorderLevel: null,
        varianceTolerancePct: '0.50',
        hasTankAtStation: true,
      },
      {
        id: P_HSD,
        name: 'High Speed Diesel (HSD)',
        code: 'HSD',
        productType: 'FUEL',
        inventoryType: 'BULK',
        category: 'Fuel',
        unit: 'L',
        costBasis: 80,
        reorderLevel: null,
        varianceTolerancePct: '0.50',
        hasTankAtStation: true,
      },
      {
        id: P_OTHER_FUEL,
        name: 'XP95',
        code: 'XP95',
        productType: 'FUEL',
        inventoryType: 'BULK',
        category: 'Fuel',
        unit: 'L',
        costBasis: 100,
        reorderLevel: null,
        varianceTolerancePct: '0.50',
        hasTankAtStation: false,
      },
      {
        id: P_OIL,
        name: '2T Engine Oil 1L',
        code: 'OIL-2T',
        productType: 'LUBRICANT',
        inventoryType: 'ITEM',
        category: 'Engine oil',
        unit: 'Nos',
        costBasis: 250,
        reorderLevel: 10,
        varianceTolerancePct: '0.50',
        hasTankAtStation: false,
      },
      {
        id: P_ADBLUE,
        name: 'AdBlue 10L',
        code: 'ADB-10',
        productType: 'ACCESSORY',
        inventoryType: 'ITEM',
        category: 'AdBlue',
        unit: 'L',
        costBasis: 60,
        reorderLevel: 20,
        varianceTolerancePct: '0.50',
        hasTankAtStation: false,
      },
    ],
    movementAggs: [
      {
        productId: P_MS,
        opening: 5000,
        inQty: 2000,
        outQty: 3000,
        adjustedQty: 0,
        // 3000 * 0.5% = 15 L limit; -25 L exceeds tolerance -> 'Loss'
        varianceQty: -25,
      },
      {
        productId: P_HSD,
        opening: 8000,
        inQty: 0,
        outQty: 4000,
        adjustedQty: 0,
        // 4000 * 0.5% = 20 L limit; -10 L is within tolerance -> 'Evaporation Loss'
        varianceQty: -10,
      },
      {
        productId: P_OIL,
        opening: 12,
        inQty: 0,
        outQty: 6,
        adjustedQty: 0,
        // closing = 6 < reorderLevel 10 -> isLow = true
        varianceQty: 0,
      },
      {
        productId: P_ADBLUE,
        opening: 25,
        inQty: 0,
        outQty: 0,
        adjustedQty: 1,
        // The manual adjustment enters expected stock before the physical variance.
        varianceQty: 2,
      },
    ],
    dailyMovements: [
      { productId: P_MS, businessDate: '2026-10-01', salesQty: 1000, varianceQty: -3 },
      { productId: P_MS, businessDate: '2026-10-02', salesQty: 1000, varianceQty: -18 },
      { productId: P_MS, businessDate: '2026-10-03', salesQty: 1000, varianceQty: -4 },
    ],
    reasons: [
      { productId: P_MS, reason: 'Leakage' },
      { productId: P_HSD, reason: 'Evaporation' },
    ],
  };
}

class StubReader implements StockStatementReportReader {
  public lastQuery: StockStatementReportQuery | null = null;
  constructor(private readonly source: StockStatementReportSource) {}
  async read(query: StockStatementReportQuery): Promise<StockStatementReportSource> {
    this.lastQuery = query;
    return this.source;
  }
}

describe('GetStockStatementReport', () => {
  it('composes per-product stock, remarks, reasons, stock value, category breakdown, below reorder and variation graph', async () => {
    const reader = new StubReader(makeSource());
    const useCase = new GetStockStatementReport({ reader });

    const res = await useCase.execute(
      { stationId: STATION, from: '2026-10-01', to: '2026-10-03' },
      makeCtx(),
    );

    expect(res.success).toBe(true);
    if (!res.success) return;
    const report = res.data;

    expect(report.previewDates).toEqual(['2026-10-03']);
    // XP95 has no tank and no movements at this station, so it is excluded.
    expect(report.lines.map((l) => l.code)).toEqual(['HSD', 'MS', 'ADB-10', 'OIL-2T']);

    const ms = report.lines.find((l) => l.productId === P_MS)!;
    expect(ms).toMatchObject({
      opening: 5000,
      inQty: 2000,
      outQty: 3000,
      expectedClosing: 4000,
      closing: 3975,
      variance: -25,
      remark: 'Loss',
      reason: 'Leakage',
      rate: 90,
      stockValue: 357750,
      reorderLevel: null,
      isLow: false,
    });

    const hsd = report.lines.find((l) => l.productId === P_HSD)!;
    expect(hsd).toMatchObject({
      expectedClosing: 4000,
      closing: 3990,
      variance: -10,
      remark: 'Evaporation Loss',
      reason: 'Evaporation',
      stockValue: 319200,
    });

    const oil = report.lines.find((l) => l.productId === P_OIL)!;
    expect(oil).toMatchObject({
      closing: 6,
      remark: 'OK',
      reorderLevel: 10,
      isLow: true,
      stockValue: 1500,
    });

    const adblue = report.lines.find((l) => l.productId === P_ADBLUE)!;
    expect(adblue).toMatchObject({
      adjustedQty: 1,
      expectedClosing: 26,
      closing: 28,
      variance: 2,
      remark: 'Excess',
      isLow: false,
      stockValue: 1680,
    });

    expect(report.kpis).toEqual({
      totalStockValue: 357750 + 319200 + 1500 + 1680,
      fuelStockValue: 357750 + 319200,
      productStockValue: 1500 + 1680,
      lossOverToleranceCount: 1,
      belowReorderCount: 1,
    });

    expect(report.belowReorder).toEqual([
      {
        productId: P_OIL,
        product: '2T Engine Oil 1L',
        category: 'Engine oil',
        unit: 'Nos',
        closing: 6,
        reorderLevel: 10,
        belowBy: 4,
        // 6 sold over 3 days = 2/day -> 6 / 2 = 3.0 days left
        daysLeft: 3,
      },
    ]);

    expect(report.categoryBreakdown.map((c) => c.category)).toEqual([
      'Fuel',
      'AdBlue',
      'Engine oil',
    ]);
    const fuelCat = report.categoryBreakdown[0];
    expect(fuelCat).toMatchObject({
      itemCount: 2,
      closingQty: 7965,
      unit: 'L',
      stockValue: 676950,
      belowReorderCount: 0,
    });

    // Variation graph defaults to first fuel product (HSD here, or MS if filtered)
    expect(report.variationGraph?.productId).toBe(P_HSD);
    expect(report.variationGraph?.points).toHaveLength(3);
  });

  it('builds variationGraph for the filtered productId and marks abnormal days', async () => {
    const reader = new StubReader(makeSource());
    const useCase = new GetStockStatementReport({ reader });

    const res = await useCase.execute(
      { stationId: STATION, from: '2026-10-01', to: '2026-10-03', productId: P_MS },
      makeCtx(),
    );
    expect(res.success).toBe(true);
    if (!res.success) return;

    expect(res.data.lines).toHaveLength(1);
    expect(res.data.variationGraph).toEqual({
      productId: P_MS,
      label: 'Motor Spirit (MS)',
      unit: 'L',
      tolerancePct: 0.5,
      points: [
        { date: '2026-10-01', variance: -3, abnormal: false },
        { date: '2026-10-02', variance: -18, abnormal: true },
        { date: '2026-10-03', variance: -4, abnormal: false },
      ],
    });
    // availableFilters remain unfiltered so dropdowns stay populated
    expect(res.data.availableFilters.categories).toEqual(['Fuel', 'AdBlue', 'Engine oil']);
    expect(res.data.availableFilters.products).toHaveLength(4);
  });

  it('omits the variation graph when category or low-stock filters exclude the selected product', async () => {
    const useCase = new GetStockStatementReport({ reader: new StubReader(makeSource()) });
    const queryBase = {
      stationId: STATION,
      from: '2026-10-01',
      to: '2026-10-03',
      productId: P_MS,
    };

    const categoryResult = await useCase.execute(
      { ...queryBase, category: 'Engine oil' },
      makeCtx(),
    );
    expect(categoryResult.success).toBe(true);
    if (categoryResult.success) {
      expect(categoryResult.data.lines).toEqual([]);
      expect(categoryResult.data.variationGraph).toBeNull();
    }

    const lowStockResult = await useCase.execute({ ...queryBase, lowStockOnly: true }, makeCtx());
    expect(lowStockResult.success).toBe(true);
    if (lowStockResult.success) {
      expect(lowStockResult.data.lines).toEqual([]);
      expect(lowStockResult.data.variationGraph).toBeNull();
    }
  });

  it('filters by category and lowStockOnly, and returns null closingQty for mixed units', async () => {
    const src = makeSource();
    src.products.push({
      id: '33333333-3333-4333-8333-333333333399',
      name: '2T Engine Oil 500ml',
      code: 'OIL-500',
      productType: 'LUBRICANT',
      inventoryType: 'ITEM',
      category: 'Engine oil',
      unit: 'L',
      costBasis: 150,
      reorderLevel: 5,
      varianceTolerancePct: '0.50',
      hasTankAtStation: false,
    });
    const reader = new StubReader(src);
    const useCase = new GetStockStatementReport({ reader });

    const catRes = await useCase.execute(
      { stationId: STATION, from: '2026-10-01', to: '2026-10-03', category: 'engine oil' },
      makeCtx(),
    );
    expect(catRes.success).toBe(true);
    if (catRes.success) {
      expect(catRes.data.lines).toHaveLength(2);
      expect(catRes.data.categoryBreakdown[0].closingQty).toBeNull();
      expect(catRes.data.categoryBreakdown[0].unit).toBeNull();
    }

    const lowRes = await useCase.execute(
      { stationId: STATION, from: '2026-10-01', to: '2026-10-03', lowStockOnly: true },
      makeCtx(),
    );
    expect(lowRes.success).toBe(true);
    if (lowRes.success) {
      expect(lowRes.data.lines.map((l) => l.code)).toEqual(['OIL-2T', 'OIL-500']);
      expect(lowRes.data.belowReorder[1].daysLeft).toBeNull();
    }
  });

  it('validates date range and stationId', async () => {
    const reader = new StubReader(makeSource());
    const useCase = new GetStockStatementReport({ reader });

    const badRange = await useCase.execute(
      { stationId: STATION, from: '2026-10-10', to: '2026-10-01' },
      makeCtx(),
    );
    expect(badRange.success).toBe(false);

    const badStation = await useCase.execute(
      { stationId: 'not-a-uuid', from: '2026-10-01', to: '2026-10-03' },
      makeCtx(),
    );
    expect(badStation.success).toBe(false);
  });
});
