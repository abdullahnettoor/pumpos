import { describe, expect, it } from 'vite-plus/test';
import type { StockStatementReport } from '../types/stock-statement-report.js';
import { principalOf } from './catalogue.js';
import {
  redactPurchaseCosts,
  redactSensitiveDssr,
  redactProductCosts,
  redactStockLoss,
  redactStockStatementReport,
  redactSupplierBalances,
} from './sensitive-figures.js';

const row = () => ({
  businessDate: '2026-01-01',
  snapshotData: {
    pnl: { revenue: 100, cogs: 70, grossMargin: 30, byProduct: [{ margin: 1 }] },
    purchases: { total: 50, count: 2 },
  },
});

const stockStatementReport = {
  stationId: 'station-1',
  from: '2026-10-01',
  to: '2026-10-01',
  generatedAt: '2026-10-02T00:00:00.000Z',
  filters: { category: null, productId: null, lowStockOnly: false },
  previewDates: [],
  kpis: {
    totalStockValue: 100,
    fuelStockValue: 100,
    productStockValue: 0,
    lossOverToleranceCount: 0,
    belowReorderCount: 0,
  },
  lines: [
    {
      productId: 'fuel-1',
      product: 'Petrol',
      code: 'MS',
      category: 'Fuel',
      type: 'Fuel',
      unit: 'L',
      opening: 10,
      inQty: 0,
      outQty: 0,
      adjustedQty: 0,
      expectedClosing: 10,
      closing: 10,
      variance: 0,
      tolerancePct: 0.5,
      remark: 'OK',
      reason: null,
      rate: 10,
      stockValue: 100,
      reorderLevel: null,
      isLow: false,
    },
  ],
  categoryBreakdown: [
    {
      category: 'Fuel',
      itemCount: 1,
      closingQty: 10,
      unit: 'L',
      stockValue: 100,
      sharePct: 100,
      belowReorderCount: 0,
    },
  ],
  belowReorder: [],
  variationGraph: null,
  availableFilters: {
    categories: ['Fuel'],
    products: [{ id: 'fuel-1', name: 'Petrol', category: 'Fuel', type: 'Fuel' }],
  },
} satisfies StockStatementReport;

describe('redactSensitiveDssr', () => {
  it('leaves the figures for a principal that holds both', () => {
    const p = { role: 'Owner' as const };
    expect(redactSensitiveDssr(row(), p)).toEqual(row());
  });
  it('strips margin when View margin is missing, keeping revenue', () => {
    const out = redactSensitiveDssr(row(), principalOf('Manager'));
    expect(out.snapshotData.pnl).toEqual({ revenue: 100 });
    expect(out.snapshotData.purchases.total).toBe(50);
  });
  it('strips purchase costs when View purchase prices / costs is revoked', () => {
    const perms = principalOf('Owner').permissions;
    const p = {
      role: 'Manager' as const,
      permissions: [...(perms ?? [])].filter((x) => x !== 'purchases.viewCosts'),
    };
    const out = redactSensitiveDssr(row(), p);
    expect(out.snapshotData.purchases).toEqual({ count: 2 });
  });
  it('handles null and rows without a snapshot', () => {
    expect(redactSensitiveDssr(null, { role: 'Manager' })).toBeNull();
  });
});

describe('redactPurchaseCosts', () => {
  const line = { id: 'p', quantity: '10', unitPrice: '90.5', lineTotal: '905', amount: '905' };
  it('nulls prices and totals but keeps quantities for a principal without View costs', () => {
    expect(redactPurchaseCosts(line, { role: 'Staff' })).toEqual({
      id: 'p',
      quantity: '10',
      unitPrice: null,
      lineTotal: null,
      amount: null,
    });
  });
  it('returns the row untouched when allowed', () => {
    expect(redactPurchaseCosts(line, principalOf('Accountant'))).toBe(line);
  });
});

describe('unit-cost figures', () => {
  const noCosts = {
    role: 'Manager' as const,
    permissions: [...(principalOf('Owner').permissions ?? [])].filter(
      (x) => x !== 'purchases.viewCosts',
    ),
  };
  it('nulls the variance unitCost in a DSSR without View costs', () => {
    const r = {
      snapshotData: {
        fuelStockVariance: [{ tankName: 'T1', varianceQuantity: -2, unitCost: 90 }],
        merchandiseStockVariance: [{ varianceQuantity: 1, unitCost: 5 }],
      },
    };
    const out = redactSensitiveDssr(r, noCosts) as any;
    expect(out.snapshotData.fuelStockVariance[0]).toEqual({ tankName: 'T1', varianceQuantity: -2 });
    expect(out.snapshotData.merchandiseStockVariance[0]).toEqual({ varianceQuantity: 1 });
    expect(redactSensitiveDssr(r, principalOf('Owner'))).toEqual(r);
  });
  it('strips costBasis from products', () => {
    expect(redactProductCosts([{ id: 'p', costBasis: '9' }], noCosts)).toEqual([{ id: 'p' }]);
    const l = [{ id: 'p', costBasis: '9' }];
    expect(redactProductCosts(l, principalOf('Owner'))).toBe(l);
  });
  it('nulls valueAtCost in stock loss', () => {
    const l = [{ tankId: 't', valueAtCost: 10 }];
    expect(redactStockLoss(l, noCosts)).toEqual([{ tankId: 't', valueAtCost: null }]);
    expect(redactStockLoss(l, principalOf('Owner'))).toBe(l);
  });
  it('nulls Stock Statement cost and derived value figures without View costs', () => {
    const redacted = redactStockStatementReport(stockStatementReport, noCosts);
    expect(redacted.kpis).toMatchObject({
      totalStockValue: null,
      fuelStockValue: null,
      productStockValue: null,
    });
    expect(redacted.lines[0]).toMatchObject({ rate: null, stockValue: null });
    expect(redacted.categoryBreakdown[0]).toMatchObject({ stockValue: null, sharePct: null });
    expect(redactStockStatementReport(stockStatementReport, principalOf('Owner'))).toBe(
      stockStatementReport,
    );
  });
  it('drops supplier balances (purchases owed) without View costs', () => {
    const l = [{ id: 's', name: 'IOCL', currentBalance: 5000 }];
    expect(redactSupplierBalances(l, noCosts)).toEqual([{ id: 's', name: 'IOCL' }]);
    expect(redactSupplierBalances(l, principalOf('Owner'))).toBe(l);
  });
});
