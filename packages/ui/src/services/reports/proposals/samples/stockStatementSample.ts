import {
  autoStockRemark,
  type StockLine,
  type StockStatementData,
  type VarianceReason,
} from '../stockStatementDoc.js';
import { FUELS, LUBES, PERIOD, TANKS, r2 } from './common.js';
import { PRODUCT_PURCHASE_SAMPLE } from './productPurchaseSample.js';
import { PRODUCT_SALES_SAMPLE } from './productSalesSample.js';
import { TANK_DAYS } from './tankVariationSample.js';

/** Shelf stock on 01 Oct (Nos). */
const LUBE_OPENING: Record<string, number> = {
  'SV4T-1': 40,
  'SVPR-35': 14,
  'SVF-5W30': 7,
  'CLT-1': 15,
  'GRS-500': 14,
  'DW-1': 40,
  WIPER: 6,
};
/** Physical Count Variance booked in the month (damaged / counted short). */
const LUBE_ADJUST: Record<string, number> = { 'CLT-1': -1, 'DW-1': -2 };
const LUBE_REASON: Record<string, VarianceReason> = {
  'CLT-1': 'Spillage',
  'DW-1': 'Entry Mistake',
};

/** Per-product tolerance (% of sales). Fuel: small evaporation tolerance; packed lubes: zero. */
const FUEL_TOLERANCE_PCT: Record<string, number> = {
  MS: 0.25,
  HSD: 0.12,
  XP95: 0.25,
};
const FUEL_REASON: Record<string, VarianceReason> = {
  MS: 'Evaporation',
  HSD: 'Leakage',
  XP95: 'Meter Error',
};

const soldUnits = (name: string) =>
  PRODUCT_SALES_SAMPLE.lines.find((l) => l.product === name)?.qty ?? 0;
const boughtUnits = (name: string) =>
  PRODUCT_PURCHASE_SAMPLE.lines.filter((l) => l.product === name).reduce((a, l) => a + l.qty, 0);

const fuel: StockLine[] = FUELS.map((p) => {
  const tanks = TANKS.filter((t) => t.fuel.code === p.code).map((t) => t.code);
  const days = TANK_DAYS.filter((d) => tanks.includes(d.tank));
  const opening = r2(
    tanks.reduce(
      (a, t) => a + (days.find((d) => d.tank === t && d.date === '2026-10-01')?.openingBook ?? 0),
      0,
    ),
  );
  const inQty = r2(days.reduce((a, d) => a + d.receipts, 0));
  const outQty = r2(days.reduce((a, d) => a + d.sales, 0));
  const expectedClosing = r2(opening + inQty - outQty);
  const adjust = r2(days.reduce((a, d) => a + (d.dipClosing - d.bookClosing), 0));
  const tolerancePct = FUEL_TOLERANCE_PCT[p.code] ?? 0.5;
  const remark = autoStockRemark(adjust, outQty, tolerancePct, true);
  return {
    product: p.name,
    category: p.category,
    type: 'Fuel',
    unit: 'L',
    opening,
    inQty,
    outQty,
    expectedClosing,
    closing: r2(expectedClosing + adjust),
    adjust,
    tolerancePct,
    remark,
    reason: remark === 'OK' ? undefined : FUEL_REASON[p.code],
    rate: p.cost,
  };
});

const products: StockLine[] = LUBES.map((p) => {
  const opening = LUBE_OPENING[p.code];
  const inQty = boughtUnits(p.name);
  const outQty = soldUnits(p.name);
  const expectedClosing = opening + inQty - outQty;
  const adjust = LUBE_ADJUST[p.code] ?? 0;
  const remark = autoStockRemark(adjust, outQty, 0, false);
  return {
    product: p.name,
    category: p.category,
    type: 'Product',
    unit: 'Nos',
    opening,
    inQty,
    outQty,
    expectedClosing,
    closing: expectedClosing + adjust,
    adjust,
    tolerancePct: 0,
    remark,
    reason: LUBE_REASON[p.code],
    rate: p.cost,
    reorderLevel: p.reorderLevel,
  };
});

const t2Days = TANK_DAYS.filter((d) => d.tank === 'T2');
const dailyLimitPct = 0.5;

export const STOCK_STATEMENT_SAMPLE: StockStatementData = {
  filters: {
    period: PERIOD,
    asOf: '31 Oct 2026 (closing)',
    category: 'All',
    product: 'All',
    lowStockOnly: 'No',
  },
  lines: [...fuel, ...products],
  variationGraph: {
    label: 'Diesel (Tank T2)',
    tolerancePct: dailyLimitPct,
    points: t2Days.map((d) => {
      const v = r2(d.dipClosing - d.bookClosing);
      const pctOfSales = d.sales > 0 ? Math.abs(v / d.sales) * 100 : v === 0 ? 0 : Infinity;
      return { date: d.date, varianceL: v, abnormal: pctOfSales > dailyLimitPct };
    }),
  },
};
