import { describe, expect, it } from 'vite-plus/test';
import { FixedClock, SequentialIdGenerator } from '../../../kernel/index.js';
import type { ExecutionContext } from '../../../kernel/index.js';
import { composeInsightsExpenses, composeInsightsMargin } from './compose.js';
import { GetInsightsExpenses } from './get-insights-expenses.js';
import { GetInsightsMargin } from './get-insights-margin.js';
import type { InsightsExpensesSource, InsightsMarginSource, InsightsRangeQuery } from './ports.js';

const ctx: ExecutionContext = {
  organizationId: 'org-1',
  stationId: 'st-1',
  businessDayId: null,
  actorId: 'u-1',
  correlationId: null,
  clock: new FixedClock(new Date('2026-03-10T06:00:00.000Z')),
  ids: new SequentialIdGenerator('id'),
};

const marginSource = (over: Partial<InsightsMarginSource> = {}): InsightsMarginSource => ({
  range: { from: '2026-03-04', to: '2026-03-06' },
  previousRange: { from: '2026-03-01', to: '2026-03-03' },
  days: [
    { date: '2026-03-04', revenue: 10000, cogs: 8500, grossMargin: 1500 },
    { date: '2026-03-05', revenue: 20000, cogs: 17000, grossMargin: 3000 },
    { date: '2026-03-06', revenue: 15000, cogs: 12000, grossMargin: 3000 },
  ],
  previousDays: [
    { date: '2026-03-01', revenue: 10000, cogs: 9000, grossMargin: 1000 },
    { date: '2026-03-02', revenue: 10000, cogs: 8000, grossMargin: 2000 },
    { date: '2026-03-03', revenue: 10000, cogs: 8000, grossMargin: 2000 },
  ],
  previous: {
    revenue: 30000,
    cogs: 25000,
    grossMargin: 5000,
    closedDays: 3,
    draftDays: 0,
  },
  byProduct: [
    {
      productId: 'p-ms',
      productCode: 'MS',
      name: 'Petrol',
      kind: 'fuel',
      category: 'FUEL',
      revenue: 30000,
      cogs: 26000,
      grossMargin: 4000,
      previousGrossMargin: 3000,
    },
    {
      productId: 'p-oil',
      productCode: 'OIL',
      name: 'Engine Oil 1L',
      kind: 'merchandise',
      category: 'LUBRICANT',
      revenue: 15000,
      cogs: 11500,
      grossMargin: 3500,
      previousGrossMargin: 2000,
    },
  ],
  ...over,
});

describe('composeInsightsMargin', () => {
  it('computes totals, margin %, comparable-days change, trend and product share', () => {
    const r = composeInsightsMargin(marginSource());
    expect(r.totalRevenue).toBe(45000);
    expect(r.totalCogs).toBe(37500);
    expect(r.grossMargin).toBe(7500);
    // 7500 / 45000 = 16.666... -> 16.7%
    expect(r.marginPct).toBe(16.7);
    expect(r.previousGrossMargin).toBe(5000);
    // 5000 / 30000 = 16.666... -> 16.7%
    expect(r.previousMarginPct).toBe(16.7);
    expect(r.marginPctDelta).toBe(0);
    // avg 2500/day vs 1666.67/day -> +50%
    expect(r.marginChangePct).toBe(50);
    expect(r.closedDays).toBe(3);
    expect(r.previousClosedDays).toBe(3);
    expect(r.draftDays).toBe(0);
    expect(r.trend).toEqual([
      {
        date: '2026-03-04',
        revenue: 10000,
        cogs: 8500,
        grossMargin: 1500,
        marginPct: 15,
        closed: true,
      },
      {
        date: '2026-03-05',
        revenue: 20000,
        cogs: 17000,
        grossMargin: 3000,
        marginPct: 15,
        closed: true,
      },
      {
        date: '2026-03-06',
        revenue: 15000,
        cogs: 12000,
        grossMargin: 3000,
        marginPct: 20,
        closed: true,
      },
    ]);
    expect(r.previousTrend).toHaveLength(3);
    expect(r.byProduct).toEqual([
      {
        productId: 'p-ms',
        productCode: 'MS',
        name: 'Petrol',
        category: 'FUEL',
        revenue: 30000,
        cogs: 26000,
        grossMargin: 4000,
        marginPct: 13.3,
        previousGrossMargin: 3000,
        changePct: 33.3,
        share: 53.3,
      },
      {
        productId: 'p-oil',
        productCode: 'OIL',
        name: 'Engine Oil 1L',
        category: 'LUBRICANT',
        revenue: 15000,
        cogs: 11500,
        grossMargin: 3500,
        marginPct: 23.3,
        previousGrossMargin: 2000,
        changePct: 75,
        share: 46.7,
      },
    ]);
  });

  it('marks draft days and fills missing days with null marginPct', () => {
    const r = composeInsightsMargin(
      marginSource({
        days: [
          { date: '2026-03-04', revenue: 10000, cogs: 8000, grossMargin: 2000 },
          { date: '2026-03-06', revenue: 5000, cogs: 4000, grossMargin: 1000, draft: true },
        ],
      }),
    );
    expect(r.closedDays).toBe(1);
    expect(r.draftDays).toBe(1);
    // 3000 / 15000 = 20.0% vs 16.7% -> +3.3 pp
    expect(r.marginPctDelta).toBe(3.3);
    // Only 2 included days (< INSIGHTS_MIN_COMPARABLE_DAYS = 3)
    expect(r.marginChangePct).toBeNull();
    expect(r.trend).toEqual([
      {
        date: '2026-03-04',
        revenue: 10000,
        cogs: 8000,
        grossMargin: 2000,
        marginPct: 20,
        closed: true,
      },
      { date: '2026-03-05', revenue: 0, cogs: 0, grossMargin: 0, marginPct: null, closed: false },
      {
        date: '2026-03-06',
        revenue: 5000,
        cogs: 4000,
        grossMargin: 1000,
        marginPct: 20,
        closed: false,
        draft: true,
      },
    ]);
  });

  it('returns nulls and zeros when station has no closed day', () => {
    const r = composeInsightsMargin({
      range: null,
      previousRange: null,
      days: [],
      previousDays: [],
      previous: { revenue: 0, cogs: 0, grossMargin: 0, closedDays: 0, draftDays: 0 },
      byProduct: [],
    });
    expect(r).toMatchObject({
      range: null,
      previousRange: null,
      closedDays: 0,
      previousClosedDays: 0,
      draftDays: 0,
      totalRevenue: 0,
      totalCogs: 0,
      grossMargin: 0,
      marginPct: null,
      previousGrossMargin: 0,
      previousMarginPct: null,
      marginPctDelta: null,
      marginChangePct: null,
      trend: [],
      previousTrend: [],
      byProduct: [],
    });
  });

  it('uses custom comparison range and includeDrafts through GetInsightsMargin', async () => {
    const seen: InsightsRangeQuery[] = [];
    const uc = new GetInsightsMargin({
      reader: {
        read: async (q) => {
          seen.push(q);
          return marginSource();
        },
      },
    });
    const res = await uc.execute(
      {
        stationId: 'st-1',
        from: '2026-03-04',
        to: '2026-03-06',
        compareFrom: '2025-03-04',
        compareTo: '2025-03-06',
        includeDrafts: true,
      },
      ctx,
    );
    expect(res.success).toBe(true);
    expect(seen).toEqual([
      {
        organizationId: 'org-1',
        stationId: 'st-1',
        from: '2026-03-04',
        to: '2026-03-06',
        compareFrom: '2025-03-04',
        compareTo: '2025-03-06',
        includeDrafts: true,
      },
    ]);
  });
});

const expensesSource = (over: Partial<InsightsExpensesSource> = {}): InsightsExpensesSource => ({
  range: { from: '2026-03-04', to: '2026-03-06' },
  previousRange: { from: '2026-03-01', to: '2026-03-03' },
  closedDays: 3,
  previousClosedDays: 3,
  totalSales: 100000,
  previousTotalSales: 80000,
  daily: [
    {
      date: '2026-03-04',
      total: 3000,
      byCategory: { 'cat-gen': 2000, 'cat-tea': 1000 },
    },
    // 2026-03-06 has expenses on a day with Entry Date inside range
    {
      date: '2026-03-06',
      total: 2000,
      byCategory: { 'cat-gen': 2000 },
    },
  ],
  previousDaily: [
    { date: '2026-03-01', total: 2000 },
    { date: '2026-03-03', total: 2000 },
  ],
  byCategory: [
    {
      categoryId: 'cat-tea',
      categoryName: 'Staff Tea & Snacks',
      kind: 'INDIRECT',
      total: 1000,
      previousTotal: 2000,
    },
    {
      categoryId: 'cat-gen',
      categoryName: 'Generator Diesel',
      kind: 'DIRECT',
      total: 4000,
      previousTotal: 2000,
    },
  ],
  ...over,
});

describe('composeInsightsExpenses', () => {
  it('computes totals, expense ratio, delta in percentage points, filled Entry Date trend and sorted categories', () => {
    const r = composeInsightsExpenses(expensesSource());
    expect(r.totalExpenses).toBe(5000);
    expect(r.previousTotalExpenses).toBe(4000);
    expect(r.changePct).toBe(25);
    expect(r.totalSales).toBe(100000);
    expect(r.previousTotalSales).toBe(80000);
    // 5000 / 100000 = 5.0%; 4000 / 80000 = 5.0%; delta = 0.0 pp
    expect(r.expenseRatio).toBe(5);
    expect(r.previousExpenseRatio).toBe(5);
    expect(r.expenseRatioDelta).toBe(0);
    expect(r.trend).toEqual([
      { date: '2026-03-04', total: 3000, byCategory: { 'cat-gen': 2000, 'cat-tea': 1000 } },
      { date: '2026-03-05', total: 0, byCategory: {} },
      { date: '2026-03-06', total: 2000, byCategory: { 'cat-gen': 2000 } },
    ]);
    expect(r.previousTrend).toEqual([
      { date: '2026-03-01', total: 2000 },
      { date: '2026-03-02', total: 0 },
      { date: '2026-03-03', total: 2000 },
    ]);
    expect(r.byCategory).toEqual([
      {
        categoryId: 'cat-gen',
        categoryName: 'Generator Diesel',
        kind: 'DIRECT',
        total: 4000,
        previousTotal: 2000,
        share: 80,
        changePct: 100,
      },
      {
        categoryId: 'cat-tea',
        categoryName: 'Staff Tea & Snacks',
        kind: 'INDIRECT',
        total: 1000,
        previousTotal: 2000,
        share: 20,
        changePct: -50,
      },
    ]);
  });

  it('computes expenseRatioDelta in percentage points and handles zero sales', () => {
    const up = composeInsightsExpenses(
      expensesSource({ totalSales: 50000, previousTotalSales: 100000 }),
    );
    // 5000/50000 = 10%, 4000/100000 = 4%, delta = +6 pp
    expect(up.expenseRatio).toBe(10);
    expect(up.previousExpenseRatio).toBe(4);
    expect(up.expenseRatioDelta).toBe(6);

    const noSales = composeInsightsExpenses(
      expensesSource({ totalSales: 0, previousTotalSales: 0 }),
    );
    expect(noSales.expenseRatio).toBeNull();
    expect(noSales.previousExpenseRatio).toBeNull();
    expect(noSales.expenseRatioDelta).toBeNull();

    const withDrafts = composeInsightsExpenses(expensesSource({ closedDays: 2, draftDays: 1 }));
    expect(withDrafts.closedDays).toBe(2);
    expect(withDrafts.draftDays).toBe(1);
  });

  it('returns empty shape when range is null', () => {
    const r = composeInsightsExpenses({
      range: null,
      previousRange: null,
      closedDays: 0,
      previousClosedDays: 0,
      totalSales: 0,
      previousTotalSales: 0,
      daily: [],
      previousDaily: [],
      byCategory: [],
    });
    expect(r).toEqual({
      range: null,
      previousRange: null,
      closedDays: 0,
      previousClosedDays: 0,
      draftDays: 0,
      totalExpenses: 0,
      previousTotalExpenses: 0,
      changePct: null,
      totalSales: 0,
      previousTotalSales: 0,
      expenseRatio: null,
      previousExpenseRatio: null,
      expenseRatioDelta: null,
      trend: [],
      previousTrend: [],
      byCategory: [],
    });
  });

  it('passes range options through GetInsightsExpenses', async () => {
    const seen: InsightsRangeQuery[] = [];
    const uc = new GetInsightsExpenses({
      reader: {
        read: async (q) => {
          seen.push(q);
          return expensesSource();
        },
      },
    });
    const res = await uc.execute({ stationId: 'st-1', from: '2026-03-04', to: '2026-03-06' }, ctx);
    expect(res.success).toBe(true);
    expect(seen).toEqual([
      {
        organizationId: 'org-1',
        stationId: 'st-1',
        from: '2026-03-04',
        to: '2026-03-06',
        compareFrom: '2026-03-01',
        compareTo: '2026-03-03',
      },
    ]);
  });
});
