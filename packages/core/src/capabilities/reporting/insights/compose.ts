import {
  categoryKindOf,
  INSIGHTS_MIN_COMPARABLE_DAYS,
  INSIGHTS_WEEKDAYS,
  isStockVarianceWithinTolerance,
  productCategoryOf,
  resolveProductVarianceTolerance,
  round2,
  shiftBusinessDate,
  STOCK_VARIANCE_TOLERANCE_PCT,
  weekdayOfBusinessDate,
} from '@pump/shared';
import type {
  InsightsAgingPoint,
  InsightsAttendantVariance,
  InsightsCategoryBreakdownLine,
  InsightsCreditHealth,
  InsightsCreditTrendPoint,
  InsightsDayOfWeekLine,
  InsightsExpenseCategoryLine,
  InsightsExpensePreviousTrendPoint,
  InsightsExpenses,
  InsightsExpenseTrendPoint,
  InsightsMargin,
  InsightsMarginProductLine,
  InsightsMarginTrendDay,
  InsightsProductBreakdownLine,
  InsightsSales,
  InsightsStockLoss,
  InsightsTrendDay,
  ProductType,
} from '@pump/shared';
import type {
  InsightsAttendantVarianceRow,
  InsightsClosedDayRow,
  InsightsCreditHealthSource,
  InsightsExpensesSource,
  InsightsMarginDayRow,
  InsightsMarginSource,
  InsightsSalesSource,
  InsightsStockLossRow,
  InsightsTemplateRow,
} from './ports.js';

const round3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;
const round1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10;

/** Percent change of `current` vs `previous` to one decimal; null with no base to compare. */
export function percentChange(current: number, previous: number): number | null {
  if (!(previous > 0)) return null;
  return round1(((current - previous) / previous) * 100);
}

/** Every calendar date from `from` to `to`, inclusive (plain `YYYY-MM-DD`, no timezone). */
export function eachDate(from: string, to: string): string[] {
  const out: string[] = [];
  for (let date = from; date <= to; date = shiftBusinessDate(date, 1)) out.push(date);
  return out;
}

/** Litre-metered units; anything else (kg for CNG / Auto-LPG) cannot share a litre mix. */
const isLitre = (unit: string) =>
  ['l', 'litre', 'litres', 'ltr'].includes(unit.trim().toLowerCase());

/**
 * Change of the per-closed-day average, like for like.
 *
 * Raw totals are not comparable when the periods have different coverage (a
 * station that closed 2 days against one that closed 7). So the periods are
 * compared by average per closed day, and only when BOTH have at least
 * `INSIGHTS_MIN_COMPARABLE_DAYS` closed days; otherwise there is no badge.
 * Days still open inside either range are not closed, so they count in
 * neither the totals nor the day counts.
 */
export function periodChange(
  current: { total: number; closedDays: number },
  previous: { total: number; closedDays: number },
): number | null {
  if (
    current.closedDays < INSIGHTS_MIN_COMPARABLE_DAYS ||
    previous.closedDays < INSIGHTS_MIN_COMPARABLE_DAYS
  ) {
    return null;
  }
  return percentChange(current.total / current.closedDays, previous.total / previous.closedDays);
}

function templateAverages(row: InsightsTemplateRow) {
  const n = row.shifts > 0 ? row.shifts : 1;
  return {
    templateId: row.templateId,
    name: row.name,
    shifts: row.shifts,
    avgSales: round2(row.totalSales / n),
    avgVolume: round2(row.totalVolume / n),
    avgCashVariance: round2(row.totalCashVariance / n),
  };
}

function toTrendDay(date: string, day: InsightsClosedDayRow | undefined): InsightsTrendDay {
  if (!day) return { date, sales: 0, volume: 0, closed: false };
  if (day.draft) return { date, sales: day.sales, volume: day.volume, closed: false, draft: true };
  return { date, sales: day.sales, volume: day.volume, closed: true };
}

function buildProductAndCategoryBreakdowns(
  rows: NonNullable<InsightsSalesSource['productBreakdown']>,
): {
  productBreakdown: InsightsProductBreakdownLine[];
  categoryBreakdown: InsightsCategoryBreakdownLine[];
} {
  const totalRevenue = rows.reduce((sum, r) => sum + r.revenue, 0);
  const categoryTotals = new Map<
    ProductType,
    { revenue: number; previousRevenue: number; quantity: number; previousQuantity: number }
  >();

  const productBreakdown: InsightsProductBreakdownLine[] = rows
    .map((r) => {
      const category: ProductType =
        productCategoryOf(r.category) ?? (r.kind === 'fuel' ? 'FUEL' : 'OTHER');
      const revenue = round2(r.revenue);
      const previousRevenue = round2(r.previousRevenue);
      const quantity = round2(r.quantity);
      const previousQuantity = round2(r.previousQuantity);

      const bucket = categoryTotals.get(category) ?? {
        revenue: 0,
        previousRevenue: 0,
        quantity: 0,
        previousQuantity: 0,
      };
      bucket.revenue += r.revenue;
      bucket.previousRevenue += r.previousRevenue;
      bucket.quantity += r.quantity;
      bucket.previousQuantity += r.previousQuantity;
      categoryTotals.set(category, bucket);

      return {
        productId: r.productId,
        productCode: r.productCode,
        name: r.name,
        category,
        unit: r.unit,
        revenue,
        previousRevenue,
        revenueShare: totalRevenue > 0 ? round1((r.revenue / totalRevenue) * 100) : 0,
        revenueChangePct: percentChange(revenue, previousRevenue),
        quantity,
        previousQuantity,
        quantityChangePct: percentChange(quantity, previousQuantity),
      };
    })
    .sort(
      (a, b) =>
        b.revenue - a.revenue ||
        b.previousRevenue - a.previousRevenue ||
        a.name.localeCompare(b.name),
    );

  const categoryBreakdown: InsightsCategoryBreakdownLine[] = [...categoryTotals.entries()]
    .map(([category, t]) => {
      const revenue = round2(t.revenue);
      const previousRevenue = round2(t.previousRevenue);
      return {
        category,
        revenue,
        previousRevenue,
        share: totalRevenue > 0 ? round1((t.revenue / totalRevenue) * 100) : 0,
        changePct: percentChange(revenue, previousRevenue),
        quantity: round2(t.quantity),
        previousQuantity: round2(t.previousQuantity),
      };
    })
    .sort(
      (a, b) =>
        b.revenue - a.revenue ||
        b.previousRevenue - a.previousRevenue ||
        a.category.localeCompare(b.category),
    );

  return { productBreakdown, categoryBreakdown };
}

function buildDayOfWeek(
  days: InsightsClosedDayRow[],
  previousDays: InsightsClosedDayRow[],
): InsightsDayOfWeekLine[] {
  const aggregate = (rows: InsightsClosedDayRow[]) => {
    const map = new Map<number, { sales: number; volume: number; count: number }>();
    for (const d of rows) {
      const dow = weekdayOfBusinessDate(d.date);
      const bucket = map.get(dow) ?? { sales: 0, volume: 0, count: 0 };
      bucket.sales += d.sales;
      bucket.volume += d.volume;
      bucket.count += 1;
      map.set(dow, bucket);
    }
    return map;
  };

  const currentByDow = aggregate(days);
  const previousByDow = aggregate(previousDays);

  return INSIGHTS_WEEKDAYS.map(({ weekday, label }) => {
    const cur = currentByDow.get(weekday) ?? { sales: 0, volume: 0, count: 0 };
    const prev = previousByDow.get(weekday) ?? { sales: 0, volume: 0, count: 0 };
    const avgSales = cur.count > 0 ? round2(cur.sales / cur.count) : 0;
    const avgVolume = cur.count > 0 ? round2(cur.volume / cur.count) : 0;
    const previousAvgSales = prev.count > 0 ? round2(prev.sales / prev.count) : 0;
    const previousAvgVolume = prev.count > 0 ? round2(prev.volume / prev.count) : 0;
    const changePct =
      cur.count > 0 && prev.count > 0
        ? percentChange(cur.sales / cur.count, prev.sales / prev.count)
        : null;

    return {
      weekday,
      label,
      avgSales,
      avgVolume,
      previousAvgSales,
      previousAvgVolume,
      days: cur.count,
      previousDays: prev.count,
      changePct,
    };
  });
}

/**
 * Compose the Insights sales block from the reader's sealed-data aggregates.
 * Pure: every figure the tab shows is derived here, none in the UI.
 */
export function composeInsightsSales(source: InsightsSalesSource): InsightsSales {
  const { range, days, previous } = source;

  const total = round2(days.reduce((sum, d) => sum + d.sales, 0));
  const previousTotal = round2(previous.sales);
  const totalVolume = round2(days.reduce((sum, d) => sum + d.volume, 0));
  const previousTotalVolume = round2(
    previous.volume ?? source.previousDays.reduce((sum, d) => sum + d.volume, 0),
  );
  const closedDays = days.filter((d) => !d.draft).length;
  const draftDays = days.filter((d) => d.draft).length;
  const includedDays = days.length;
  const previousIncludedDays = previous.closedDays + (previous.draftDays ?? 0);

  let best: InsightsSales['best'] = null;
  for (const d of days) {
    if (!best || d.sales > best.sales) best = { date: d.date, sales: d.sales };
  }

  const byDate = new Map(days.map((d) => [d.date, d]));
  const trend: InsightsTrendDay[] = range
    ? eachDate(range.from, range.to).map((date) => toTrendDay(date, byDate.get(date)))
    : [];

  const previousByDate = new Map(source.previousDays.map((d) => [d.date, d]));
  const previousTrend: InsightsTrendDay[] = source.previousRange
    ? eachDate(source.previousRange.from, source.previousRange.to).map((date) =>
        toTrendDay(date, previousByDate.get(date)),
      )
    : [];

  const litreRows = source.fuelVolumes.filter((p) => isLitre(p.unit));
  const totalLitres = litreRows.reduce((sum, p) => sum + p.quantity, 0);
  const productMix = litreRows
    .filter((p) => p.quantity > 0)
    .map((p) => ({
      productCode: p.productCode,
      litres: round2(p.quantity),
      share: round1((p.quantity / totalLitres) * 100),
    }))
    .sort((a, b) => b.litres - a.litres);
  const otherUnitFuels = source.fuelVolumes
    .filter((p) => !isLitre(p.unit) && p.quantity > 0)
    .map((p) => ({ productCode: p.productCode, quantity: round2(p.quantity), unit: p.unit }))
    .sort((a, b) => b.quantity - a.quantity);

  const otherTotal = round2(source.other.total);
  const otherPrevious = round2(previous.otherSales);
  const { productBreakdown, categoryBreakdown } = buildProductAndCategoryBreakdowns(
    source.productBreakdown ?? [],
  );

  return {
    range,
    previousRange: source.previousRange,
    closedDays,
    previousClosedDays: previous.closedDays,
    draftDays,
    total,
    previousTotal,
    totalVolume,
    previousTotalVolume,
    volumeChangePct: periodChange(
      { total: totalVolume, closedDays: includedDays },
      { total: previousTotalVolume, closedDays: previousIncludedDays },
    ),
    changePct: periodChange(
      { total, closedDays: includedDays },
      { total: previousTotal, closedDays: previousIncludedDays },
    ),
    average: includedDays > 0 ? round2(total / includedDays) : 0,
    previousAverage: previousIncludedDays > 0 ? round2(previousTotal / previousIncludedDays) : 0,
    best,
    trend,
    previousTrend,
    productMix,
    otherUnitFuels,
    otherProducts: {
      total: otherTotal,
      previousTotal: otherPrevious,
      changePct: periodChange(
        { total: otherTotal, closedDays: includedDays },
        { total: otherPrevious, closedDays: previousIncludedDays },
      ),
      top: source.other.top,
    },
    shiftTemplates: source.templates.map(templateAverages),
    productBreakdown,
    categoryBreakdown,
    dayOfWeek: buildDayOfWeek(days, source.previousDays),
  };
}

// ---------------------------------------------------------------------------
// Insights part 2 (#402)
// ---------------------------------------------------------------------------

/**
 * The Attendant block: the reader has already counted short / over Shifts with
 * the shared balanced rule; this orders the bars (most short first, so the
 * diverging chart reads top-down from the worst) and rounds the money.
 */
export function composeAttendantVariance(
  rows: InsightsAttendantVarianceRow[],
): InsightsAttendantVariance[] {
  return rows
    .map((r) => ({
      attendantId: r.attendantId,
      name: r.name,
      shifts: r.shifts,
      shortShifts: r.shortShifts,
      overShifts: r.overShifts,
      netVariance: round2(r.netVariance),
    }))
    .sort((a, b) => a.netVariance - b.netVariance || a.name.localeCompare(b.name));
}

/**
 * The stock-loss block. Per tank: the dip variance in litres (negative =
 * loss), against what the tank sold, and its rupee value as frozen in the
 * DSSR snapshots. The Station's limit determines the tolerance flag.
 */
export function composeStockLoss(
  rows: InsightsStockLossRow[],
  tolerancePct = STOCK_VARIANCE_TOLERANCE_PCT,
): InsightsStockLoss[] {
  return rows
    .map((r): InsightsStockLoss => {
      const varianceLitres = round3(r.varianceLitres);
      const soldLitres = round3(r.soldLitres);
      const rowTolerance =
        r.varianceTolerancePct != null
          ? resolveProductVarianceTolerance(r.varianceTolerancePct)
          : tolerancePct;
      return {
        tankId: r.tankId,
        tankName: r.tankName,
        productCode: r.productCode,
        varianceLitres,
        soldLitres,
        pctOfSold: soldLitres > 0 ? round2((varianceLitres / soldLitres) * 100) : null,
        dips: r.dips,
        valueAtCost: r.valueAtCost === null ? null : round2(r.valueAtCost),
        tolerancePct: rowTolerance,
        withinTolerance: isStockVarianceWithinTolerance(varianceLitres, soldLitres, rowTolerance),
      };
    })
    .sort((a, b) => a.varianceLitres - b.varianceLitres || a.tankName.localeCompare(b.tankName));
}

/**
 * The credit-health block: what was lent against what came back, and how much
 * of the sales were on credit. The change badge compares per-closed-day
 * averages under the same comparable-days rule as the sales block.
 */
export function composeCreditHealth(source: InsightsCreditHealthSource): InsightsCreditHealth {
  const creditGiven = round2(source.creditGiven);
  const collected = round2(source.collected);
  const previousCollected = round2(source.previous.collected);

  const creditByDate = new Map(source.dailyCredit.map((d) => [d.date, round2(d.creditGiven)]));
  const collectedByDate = new Map(source.dailyCollected.map((d) => [d.date, round2(d.collected)]));

  const trend: InsightsCreditTrendPoint[] = source.range
    ? eachDate(source.range.from, source.range.to).map((date) => ({
        date,
        creditGiven: creditByDate.get(date) ?? 0,
        collected: collectedByDate.get(date) ?? 0,
      }))
    : [];

  const agingOverTime: InsightsAgingPoint[] = source.agingOverTime.map((p) => {
    const bucket0To30 = round2(p.bucket0To30);
    const bucket31To60 = round2(p.bucket31To60);
    const bucket61To90 = round2(p.bucket61To90);
    const bucket90Plus = round2(p.bucket90Plus);
    return {
      asOf: p.asOf,
      total: round2(p.total),
      bucket0To30,
      bucket31To60,
      bucket61To90,
      bucket90Plus,
    };
  });

  const draftDays = source.draftDays ?? 0;
  const includedDays = source.closedDays + draftDays;
  const previousIncludedDays = source.previous.closedDays + (source.previous.draftDays ?? 0);

  return {
    range: source.range,
    previousRange: source.previousRange,
    creditGiven,
    collected,
    previousCollected,
    collectedChangePct: percentChange(collected, previousCollected),
    receivablesChange: round2(creditGiven - collected),
    creditShareOfSales: source.sales > 0 ? round1((creditGiven / source.sales) * 100) : null,
    closedDays: source.closedDays,
    draftDays,
    previousCreditGiven: round2(source.previous.creditGiven),
    creditGivenChangePct: periodChange(
      { total: creditGiven, closedDays: includedDays },
      { total: source.previous.creditGiven, closedDays: previousIncludedDays },
    ),
    trend,
    agingOverTime,
  };
}

// ---------------------------------------------------------------------------
// Insights part 3 (#831): Margin (Owner-only)
// ---------------------------------------------------------------------------

function toMarginTrendDay(
  date: string,
  day: InsightsMarginDayRow | undefined,
): InsightsMarginTrendDay {
  if (!day) {
    return { date, revenue: 0, cogs: 0, grossMargin: 0, marginPct: null, closed: false };
  }
  const revenue = round2(day.revenue);
  const cogs = round2(day.cogs);
  const grossMargin = round2(day.grossMargin);
  const marginPct = revenue > 0 ? round1((grossMargin / revenue) * 100) : null;
  if (day.draft) {
    return { date, revenue, cogs, grossMargin, marginPct, closed: false, draft: true };
  }
  return { date, revenue, cogs, grossMargin, marginPct, closed: true };
}

/**
 * Compose the Owner-only gross margin Insights block from sealed DSSR P&L
 * snapshots. Margin % is null when revenue is 0; period change uses the same
 * comparable-days rule as Sales.
 */
export function composeInsightsMargin(source: InsightsMarginSource): InsightsMargin {
  const { range, previousRange, days, previousDays, previous } = source;
  const totalRevenue = round2(days.reduce((sum, d) => sum + d.revenue, 0));
  const totalCogs = round2(days.reduce((sum, d) => sum + d.cogs, 0));
  const grossMargin = round2(days.reduce((sum, d) => sum + d.grossMargin, 0));
  const previousRevenue = round2(previous.revenue);
  const previousGrossMargin = round2(previous.grossMargin);

  const closedDays = days.filter((d) => !d.draft).length;
  const draftDays = days.filter((d) => d.draft).length;
  const includedDays = days.length;
  const previousIncludedDays = previous.closedDays + (previous.draftDays ?? 0);

  const byDate = new Map(days.map((d) => [d.date, d]));
  const trend: InsightsMarginTrendDay[] = range
    ? eachDate(range.from, range.to).map((date) => toMarginTrendDay(date, byDate.get(date)))
    : [];

  const previousByDate = new Map(previousDays.map((d) => [d.date, d]));
  const previousTrend: InsightsMarginTrendDay[] = previousRange
    ? eachDate(previousRange.from, previousRange.to).map((date) =>
        toMarginTrendDay(date, previousByDate.get(date)),
      )
    : [];

  const byProduct: InsightsMarginProductLine[] = source.byProduct
    .map((r) => {
      const category: ProductType =
        productCategoryOf(r.category) ?? (r.kind === 'fuel' ? 'FUEL' : 'OTHER');
      const revenue = round2(r.revenue);
      const cogs = round2(r.cogs);
      const productMargin = round2(r.grossMargin);
      const prevMargin = round2(r.previousGrossMargin);
      return {
        productId: r.productId,
        productCode: r.productCode,
        name: r.name,
        category,
        revenue,
        cogs,
        grossMargin: productMargin,
        marginPct: revenue > 0 ? round1((productMargin / revenue) * 100) : null,
        previousGrossMargin: prevMargin,
        changePct: percentChange(productMargin, prevMargin),
        share: grossMargin > 0 ? round1((productMargin / grossMargin) * 100) : 0,
      };
    })
    .sort(
      (a, b) =>
        b.grossMargin - a.grossMargin ||
        b.previousGrossMargin - a.previousGrossMargin ||
        a.name.localeCompare(b.name),
    );

  const marginPct = totalRevenue > 0 ? round1((grossMargin / totalRevenue) * 100) : null;
  const previousMarginPct =
    previousRevenue > 0 ? round1((previousGrossMargin / previousRevenue) * 100) : null;
  const marginPctDelta =
    marginPct !== null && previousMarginPct !== null ? round1(marginPct - previousMarginPct) : null;

  return {
    range,
    previousRange,
    closedDays,
    previousClosedDays: previous.closedDays,
    draftDays,
    totalRevenue,
    totalCogs,
    grossMargin,
    marginPct,
    previousGrossMargin,
    previousMarginPct,
    marginPctDelta,
    marginChangePct: periodChange(
      { total: grossMargin, closedDays: includedDays },
      { total: previousGrossMargin, closedDays: previousIncludedDays },
    ),
    trend,
    previousTrend,
    byProduct,
  };
}

// ---------------------------------------------------------------------------
// Insights part 3 (#831): Expenses by category & expense ratio
// ---------------------------------------------------------------------------

/**
 * Compose the Expenses Insights block. Expenses are Office Records placed by
 * Entry Date; sales for the expense ratio come from closed Business Days (or
 * draft days when `includeDrafts=true`).
 */
export function composeInsightsExpenses(source: InsightsExpensesSource): InsightsExpenses {
  const { range, previousRange, daily, previousDaily } = source;

  const totalExpenses = round2(daily.reduce((sum, d) => sum + d.total, 0));
  const previousTotalExpenses = round2(previousDaily.reduce((sum, d) => sum + d.total, 0));
  const totalSales = round2(source.totalSales);
  const previousTotalSales = round2(source.previousTotalSales);

  const expenseRatio = totalSales > 0 ? round1((totalExpenses / totalSales) * 100) : null;
  const previousExpenseRatio =
    previousTotalSales > 0 ? round1((previousTotalExpenses / previousTotalSales) * 100) : null;
  const expenseRatioDelta =
    expenseRatio !== null && previousExpenseRatio !== null
      ? round1(expenseRatio - previousExpenseRatio)
      : null;

  const dailyByDate = new Map(daily.map((d) => [d.date, d]));
  const trend: InsightsExpenseTrendPoint[] = range
    ? eachDate(range.from, range.to).map((date) => {
        const entry = dailyByDate.get(date);
        if (!entry) return { date, total: 0, byCategory: {} };
        const byCategory: Record<string, number> = {};
        for (const [k, v] of Object.entries(entry.byCategory)) {
          byCategory[k] = round2(v);
        }
        return { date, total: round2(entry.total), byCategory };
      })
    : [];

  const prevByDate = new Map(previousDaily.map((d) => [d.date, d]));
  const previousTrend: InsightsExpensePreviousTrendPoint[] = previousRange
    ? eachDate(previousRange.from, previousRange.to).map((date) => {
        const entry = prevByDate.get(date);
        return { date, total: entry ? round2(entry.total) : 0 };
      })
    : [];

  const byCategory: InsightsExpenseCategoryLine[] = source.byCategory
    .map((c) => {
      const total = round2(c.total);
      const previousTotal = round2(c.previousTotal);
      return {
        categoryId: c.categoryId,
        categoryName: c.categoryName,
        kind: categoryKindOf(c.kind),
        total,
        previousTotal,
        share: totalExpenses > 0 ? round1((total / totalExpenses) * 100) : 0,
        changePct: percentChange(total, previousTotal),
      };
    })
    .sort(
      (a, b) =>
        b.total - a.total ||
        b.previousTotal - a.previousTotal ||
        a.categoryName.localeCompare(b.categoryName),
    );

  return {
    range,
    previousRange,
    closedDays: source.closedDays,
    previousClosedDays: source.previousClosedDays,
    draftDays: source.draftDays ?? 0,
    totalExpenses,
    previousTotalExpenses,
    changePct: percentChange(totalExpenses, previousTotalExpenses),
    totalSales,
    previousTotalSales,
    expenseRatio,
    previousExpenseRatio,
    expenseRatioDelta,
    trend,
    previousTrend,
    byCategory,
  };
}
