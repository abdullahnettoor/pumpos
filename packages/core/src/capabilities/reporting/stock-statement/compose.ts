import {
  FUEL_CATEGORY,
  autoStockRemark,
  businessDateDiffDays,
  reportCategory,
  resolveProductVarianceTolerance,
  round2,
  sameCategory,
  shiftBusinessDate,
  unitLabel,
  type StockStatementBelowReorderRow,
  type StockStatementCategoryRow,
  type StockStatementLine,
  type StockStatementReport,
  type StockStatementVariationGraph,
  type StockStatementVariationPoint,
} from '@pump/shared';
import type {
  StockStatementProductSource,
  StockStatementReportQuery,
  StockStatementReportSource,
} from './ports.js';

const roundQty = (value: number) => Math.round(value * 1000) / 1000;
const round1 = (value: number) => Math.round(value * 10) / 10;

const isFuelProduct = (p: Pick<StockStatementProductSource, 'productType' | 'inventoryType'>) =>
  p.productType === 'FUEL' || p.inventoryType === 'BULK';

function commonUnit(units: readonly string[]): string | null {
  const unique = [...new Set(units.map((u) => unitLabel(u)))];
  return unique.length === 1 ? unique[0] : null;
}

function enumerateDates(from: string, to: string): string[] {
  const span = businessDateDiffDays(from, to) + 1;
  const dates: string[] = [];
  for (let i = 0; i < span; i++) {
    dates.push(shiftBusinessDate(from, i));
  }
  return dates;
}

export function composeStockStatementReport(
  source: StockStatementReportSource,
  query: StockStatementReportQuery,
  generatedAt: string,
): StockStatementReport {
  const aggByProduct = new Map(source.movementAggs.map((m) => [m.productId, m]));
  const reasonByProduct = new Map<string, string>();
  for (const r of source.reasons) {
    if (!reasonByProduct.has(r.productId)) reasonByProduct.set(r.productId, r.reason);
  }

  // Fuel products belong to a station via active tanks (or historical movements at that station).
  const stationProducts = source.products.filter(
    (p) => !isFuelProduct(p) || p.hasTankAtStation || aggByProduct.has(p.id),
  );

  const availableProducts = stationProducts
    .map((p) => {
      const type: 'Fuel' | 'Product' = isFuelProduct(p) ? 'Fuel' : 'Product';
      return {
        id: p.id,
        name: p.name,
        category: reportCategory({ productType: p.productType, category: p.category }),
        type,
      };
    })
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === 'Fuel' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

  const categories: string[] = [];
  const seenCats = new Set<string>();
  for (const p of availableProducts) {
    if (!seenCats.has(p.category)) {
      seenCats.add(p.category);
      categories.push(p.category);
    }
  }
  categories.sort((a, b) => {
    if (a === FUEL_CATEGORY) return -1;
    if (b === FUEL_CATEGORY) return 1;
    return a.localeCompare(b);
  });

  const allLines: StockStatementLine[] = stationProducts.map((p) => {
    const fuel = isFuelProduct(p);
    const type: 'Fuel' | 'Product' = fuel ? 'Fuel' : 'Product';
    const category = reportCategory({ productType: p.productType, category: p.category });
    const agg = aggByProduct.get(p.id);
    const opening = roundQty(agg?.opening ?? 0);
    const inQty = roundQty(agg?.inQty ?? 0);
    const outQty = roundQty(agg?.outQty ?? 0);
    const adjustedQty = roundQty(agg?.adjustedQty ?? 0);
    const expectedClosing = roundQty(opening + inQty - outQty + adjustedQty);
    const variance = roundQty(agg?.varianceQty ?? 0);
    const closing = roundQty(expectedClosing + variance);
    const tolerancePct = resolveProductVarianceTolerance(p.varianceTolerancePct);
    const remark = autoStockRemark(variance, outQty, tolerancePct, fuel);
    const reason = reasonByProduct.get(p.id) ?? null;
    const rate = p.costBasis;
    const stockValue = round2(closing * rate);
    const reorderLevel = !fuel && p.reorderLevel !== null ? roundQty(p.reorderLevel) : null;
    const isLow = reorderLevel !== null && closing < reorderLevel;

    return {
      productId: p.id,
      product: p.name,
      code: p.code,
      category,
      type,
      unit: unitLabel(p.unit),
      opening,
      inQty,
      outQty,
      adjustedQty,
      expectedClosing,
      closing,
      variance,
      tolerancePct,
      remark,
      reason,
      rate,
      stockValue,
      reorderLevel,
      isLow,
    };
  });

  const filteredLines = allLines
    .filter((l) => {
      if (query.category && !sameCategory(l.category, query.category)) return false;
      if (query.productId && l.productId !== query.productId) return false;
      if (query.lowStockOnly && !l.isLow) return false;
      return true;
    })
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === 'Fuel' ? -1 : 1;
      return a.category.localeCompare(b.category) || a.product.localeCompare(b.product);
    });

  const totalStockValue = round2(filteredLines.reduce((sum, l) => sum + (l.stockValue ?? 0), 0));
  const fuelStockValue = round2(
    filteredLines.filter((l) => l.type === 'Fuel').reduce((sum, l) => sum + (l.stockValue ?? 0), 0),
  );
  const productStockValue = round2(totalStockValue - fuelStockValue);
  const lossOverToleranceCount = filteredLines.filter((l) => l.remark === 'Loss').length;
  const belowReorderCount = filteredLines.filter((l) => l.isLow).length;

  // Category breakdown
  const catGroups = new Map<string, StockStatementLine[]>();
  for (const l of filteredLines) {
    const list = catGroups.get(l.category);
    if (list) list.push(l);
    else catGroups.set(l.category, [l]);
  }
  const categoryBreakdown: StockStatementCategoryRow[] = [...catGroups.entries()]
    .sort(([a], [b]) => {
      if (a === FUEL_CATEGORY) return -1;
      if (b === FUEL_CATEGORY) return 1;
      return a.localeCompare(b);
    })
    .map(([category, ls]) => {
      const unit = commonUnit(ls.map((l) => l.unit));
      const value = round2(ls.reduce((sum, l) => sum + (l.stockValue ?? 0), 0));
      return {
        category,
        itemCount: ls.length,
        closingQty: unit ? roundQty(ls.reduce((sum, l) => sum + l.closing, 0)) : null,
        unit,
        stockValue: value,
        sharePct: totalStockValue > 0 ? round2((value / totalStockValue) * 100) : 0,
        belowReorderCount: ls.filter((l) => l.isLow).length,
      };
    });

  // Below reorder
  const spanDays = Math.max(1, businessDateDiffDays(query.from, query.to) + 1);
  const belowReorder: StockStatementBelowReorderRow[] = filteredLines
    .filter((l) => l.isLow && l.reorderLevel !== null)
    .map((l) => {
      const reorderLevel = l.reorderLevel as number;
      const perDay = l.outQty / spanDays;
      return {
        productId: l.productId,
        product: l.product,
        category: l.category,
        unit: l.unit,
        closing: l.closing,
        reorderLevel,
        belowBy: roundQty(reorderLevel - l.closing),
        daysLeft: perDay > 0 ? round1(l.closing / perDay) : null,
      };
    });

  // Daily stock variation graph for the selected product (or primary fuel product)
  const graphTarget = query.productId
    ? (filteredLines.find((l) => l.productId === query.productId) ?? null)
    : (filteredLines.find((l) => l.type === 'Fuel') ?? filteredLines[0] ?? null);

  let variationGraph: StockStatementVariationGraph | null = null;
  if (graphTarget) {
    const dailyByDate = new Map<string, { salesQty: number; varianceQty: number }>();
    for (const dm of source.dailyMovements) {
      if (dm.productId !== graphTarget.productId) continue;
      dailyByDate.set(dm.businessDate, {
        salesQty: dm.salesQty,
        varianceQty: dm.varianceQty,
      });
    }
    const points: StockStatementVariationPoint[] = enumerateDates(query.from, query.to).map(
      (date) => {
        const d = dailyByDate.get(date);
        const sales = roundQty(d?.salesQty ?? 0);
        const variance = roundQty(d?.varianceQty ?? 0);
        const dayRemark = autoStockRemark(
          variance,
          sales,
          graphTarget.tolerancePct,
          graphTarget.type === 'Fuel',
        );
        return {
          date,
          variance,
          abnormal: dayRemark === 'Loss' || dayRemark === 'Excess',
        };
      },
    );
    variationGraph = {
      productId: graphTarget.productId,
      label: graphTarget.product,
      unit: graphTarget.unit,
      tolerancePct: graphTarget.tolerancePct,
      points,
    };
  }

  const previewDates = source.days
    .filter((d) => d.status !== 'CLOSED')
    .map((d) => d.businessDate)
    .sort();

  return {
    stationId: query.stationId,
    from: query.from,
    to: query.to,
    generatedAt,
    filters: {
      category: query.category ?? null,
      productId: query.productId ?? null,
      lowStockOnly: Boolean(query.lowStockOnly),
    },
    previewDates,
    kpis: {
      totalStockValue,
      fuelStockValue,
      productStockValue,
      lossOverToleranceCount,
      belowReorderCount,
    },
    lines: filteredLines,
    categoryBreakdown,
    belowReorder,
    variationGraph,
    availableFilters: {
      categories,
      products: availableProducts,
    },
  };
}
