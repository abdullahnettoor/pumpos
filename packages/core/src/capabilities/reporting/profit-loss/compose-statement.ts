import {
  businessDateDiffDays,
  categoryKindOf,
  formatCalendarRange,
  num,
  round2,
  shiftBusinessDate,
  unitLabel,
  type ProfitLossLine,
  type ProfitLossMarginLine,
  type ProfitLossStatementReport,
  type ProfitLossStatementTotals,
} from '@pump/shared';
import type { ProfitLossSalesDay } from './compose.js';
import type {
  ProfitLossExpenseHeadLine,
  ProfitLossOfficeHeadLine,
  ProfitLossProductGstLine,
  ProfitLossStatementReadQuery,
  ProfitLossStatementSource,
} from './ports.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const QTY_FMT = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

interface PeriodWindow {
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
}

const str = (v: unknown): string =>
  typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';

const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

const pad2 = (n: number): string => String(n).padStart(2, '0');

const isFullCalendarMonth = (from: string, to: string): { year: number; month: number } | null => {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  if (fy !== ty || fm !== tm || fd !== 1) return null;
  if (td !== daysInMonth(fy, fm)) return null;
  return { year: fy, month: fm };
};

const periodLabel = (from: string, to: string): string => {
  const month = isFullCalendarMonth(from, to);
  if (month) return `${MONTHS[month.month - 1]} ${month.year}`;
  return formatCalendarRange(from, to);
};

/**
 * Resolve the comparison period immediately preceding `[from, to]`.
 *
 * Full calendar months compare against the previous full calendar month
 * (e.g. Oct 2026 vs Sep 2026); all other ranges compare against the
 * immediately preceding equal-length span.
 */
export function resolvePreviousPeriod(
  from: string,
  to: string,
): { previousFrom: string; previousTo: string } {
  const month = isFullCalendarMonth(from, to);
  if (month) {
    const prevYear = month.month === 1 ? month.year - 1 : month.year;
    const prevMonth = month.month === 1 ? 12 : month.month - 1;
    const lastDay = daysInMonth(prevYear, prevMonth);
    return {
      previousFrom: `${prevYear}-${pad2(prevMonth)}-01`,
      previousTo: `${prevYear}-${pad2(prevMonth)}-${pad2(lastDay)}`,
    };
  }
  const spanDays = businessDateDiffDays(from, to) + 1;
  return {
    previousFrom: shiftBusinessDate(from, -spanDays),
    previousTo: shiftBusinessDate(from, -1),
  };
}

function makeLine(
  id: string,
  label: string,
  now: number,
  prev: number,
  detail?: string,
): ProfitLossLine {
  const n = round2(now);
  const p = round2(prev);
  const change = round2(n - p);
  const changePct = p !== 0 ? round2((change / Math.abs(p)) * 100) : null;
  return detail
    ? { id, label, detail, now: n, prev: p, change, changePct }
    : {
        id,
        label,
        now: n,
        prev: p,
        change,
        changePct,
      };
}

function sumLines(id: string, label: string, lines: readonly ProfitLossLine[]): ProfitLossLine {
  return makeLine(
    id,
    label,
    lines.reduce((acc, l) => acc + l.now, 0),
    lines.reduce((acc, l) => acc + l.prev, 0),
  );
}

function combineLines(
  id: string,
  label: string,
  plus: readonly ProfitLossLine[],
  minus: readonly ProfitLossLine[] = [],
): ProfitLossLine {
  const p = sumLines(id, label, plus);
  const m = sumLines(id, label, minus);
  return makeLine(id, label, p.now - m.now, p.prev - m.prev);
}

function makeMarginLine(
  label: string,
  numerator: ProfitLossLine,
  denominator: ProfitLossLine,
): ProfitLossMarginLine {
  const nowPct = denominator.now > 0 ? round2((numerator.now / denominator.now) * 100) : null;
  const prevPct = denominator.prev > 0 ? round2((numerator.prev / denominator.prev) * 100) : null;
  const ptsChange = nowPct !== null && prevPct !== null ? round2(nowPct - prevPct) : null;
  return { label, nowPct, prevPct, ptsChange };
}

interface ProductBucket {
  id: string;
  label: string;
  kind: 'fuel' | 'merchandise';
  qtyNow: number;
  revNow: number;
  revPrev: number;
  cogsNow: number;
  cogsPrev: number;
}

const sortLines = (lines: ProfitLossLine[]): ProfitLossLine[] =>
  [...lines].sort((a, b) => b.now - a.now || b.prev - a.prev || a.label.localeCompare(b.label));

function aggregateProducts(
  salesDays: readonly ProfitLossSalesDay[],
  productGstLines: readonly ProfitLossProductGstLine[],
  window: PeriodWindow,
  productUnits: Record<string, string>,
): {
  revenueFuel: ProfitLossLine[];
  revenueProducts: ProfitLossLine[];
  cogsFuel: ProfitLossLine[];
  cogsProducts: ProfitLossLine[];
} {
  const { from, to, previousFrom, previousTo } = window;
  const buckets = new Map<string, ProductBucket>();
  const ensure = (id: string, label: string, kind: 'fuel' | 'merchandise'): ProductBucket => {
    const existing = buckets.get(id);
    if (existing) return existing;
    const created: ProductBucket = {
      id,
      label,
      kind,
      qtyNow: 0,
      revNow: 0,
      revPrev: 0,
      cogsNow: 0,
      cogsPrev: 0,
    };
    buckets.set(id, created);
    return created;
  };

  for (const day of salesDays) {
    const isNow = day.date >= from && day.date <= to;
    const isPrev = !isNow && day.date >= previousFrom && day.date <= previousTo;
    if (!isNow && !isPrev) continue;

    const pnl = day.pnl ?? {};
    const byProduct = Array.isArray(pnl.byProduct)
      ? (pnl.byProduct as Array<Record<string, unknown>>)
      : [];

    if (byProduct.length > 0) {
      for (const row of byProduct) {
        const id = str(row.productId) || `${str(row.kind)}:${str(row.name)}`;
        if (!id) continue;
        const kind: 'fuel' | 'merchandise' = str(row.kind) === 'fuel' ? 'fuel' : 'merchandise';
        const label = str(row.name) || (kind === 'fuel' ? 'Fuel' : 'Product');
        const bucket = ensure(id, label, kind);
        const rev = num(row.revenue);
        const cogs = num(row.cogs);
        if (isNow) {
          bucket.qtyNow = round2(bucket.qtyNow + num(row.quantity));
          bucket.revNow = round2(bucket.revNow + rev);
          bucket.cogsNow = round2(bucket.cogsNow + cogs);
        } else {
          bucket.revPrev = round2(bucket.revPrev + rev);
          bucket.cogsPrev = round2(bucket.cogsPrev + cogs);
        }
      }
      continue;
    }

    // Fallback for legacy snapshots frozen before `byProduct` was added.
    const revFuel = num(pnl.revenueFuel);
    const cogsFuel = num(pnl.cogsFuel);
    if (revFuel !== 0 || cogsFuel !== 0) {
      const b = ensure('__fallback_fuel', 'Fuel sales', 'fuel');
      if (isNow) {
        b.revNow = round2(b.revNow + revFuel);
        b.cogsNow = round2(b.cogsNow + cogsFuel);
      } else {
        b.revPrev = round2(b.revPrev + revFuel);
        b.cogsPrev = round2(b.cogsPrev + cogsFuel);
      }
    }
    const revMerch = num(pnl.revenueMerch);
    const cogsMerch = num(pnl.cogsMerch);
    if (revMerch !== 0 || cogsMerch !== 0) {
      const b = ensure('__fallback_merch', 'Product sales', 'merchandise');
      if (isNow) {
        b.revNow = round2(b.revNow + revMerch);
        b.cogsNow = round2(b.cogsNow + cogsMerch);
      } else {
        b.revPrev = round2(b.revPrev + revMerch);
        b.cogsPrev = round2(b.cogsPrev + cogsMerch);
      }
    }
  }

  // Strip output GST from merchandise revenue so Product Sales are reported net of GST.
  for (const row of productGstLines) {
    const isNow = row.date >= from && row.date <= to;
    const isPrev = !isNow && row.date >= previousFrom && row.date <= previousTo;
    if (!isNow && !isPrev) continue;
    const gst = round2(num(row.gst));
    if (gst === 0) continue;
    const target = buckets.get(row.productId) ?? buckets.get('__fallback_merch');
    if (!target || target.kind !== 'merchandise') continue;
    if (isNow) target.revNow = round2(target.revNow - gst);
    else target.revPrev = round2(target.revPrev - gst);
  }

  const revenueFuel: ProfitLossLine[] = [];
  const revenueProducts: ProfitLossLine[] = [];
  const cogsFuel: ProfitLossLine[] = [];
  const cogsProducts: ProfitLossLine[] = [];

  for (const b of buckets.values()) {
    const rawUnit = productUnits[b.id] ?? (b.kind === 'fuel' ? 'L' : 'Nos');
    const detail = b.qtyNow > 0 ? `${QTY_FMT.format(b.qtyNow)} ${unitLabel(rawUnit)}` : undefined;
    const revLine = makeLine(`rev:${b.id}`, b.label, b.revNow, b.revPrev, detail);
    const cogsLine = makeLine(`cogs:${b.id}`, b.label, b.cogsNow, b.cogsPrev);
    if (b.kind === 'fuel') {
      if (revLine.now !== 0 || revLine.prev !== 0) revenueFuel.push(revLine);
      if (cogsLine.now !== 0 || cogsLine.prev !== 0) cogsFuel.push(cogsLine);
    } else {
      if (revLine.now !== 0 || revLine.prev !== 0) revenueProducts.push(revLine);
      if (cogsLine.now !== 0 || cogsLine.prev !== 0) cogsProducts.push(cogsLine);
    }
  }

  return {
    revenueFuel: sortLines(revenueFuel),
    revenueProducts: sortLines(revenueProducts),
    cogsFuel: sortLines(cogsFuel),
    cogsProducts: sortLines(cogsProducts),
  };
}

function aggregateHeads(
  lines: readonly ProfitLossOfficeHeadLine[],
  window: PeriodWindow,
  prefix: string,
): ProfitLossLine[] {
  const { from, to, previousFrom, previousTo } = window;
  const byHead = new Map<string, { id: string; label: string; now: number; prev: number }>();
  for (const row of lines) {
    const isNow = row.date >= from && row.date <= to;
    const isPrev = !isNow && row.date >= previousFrom && row.date <= previousTo;
    if (!isNow && !isPrev) continue;
    const key = row.headId || row.headName;
    const existing = byHead.get(key) ?? {
      id: `${prefix}:${key}`,
      label: row.headName || 'Uncategorised',
      now: 0,
      prev: 0,
    };
    if (isNow) existing.now = round2(existing.now + row.amount);
    else existing.prev = round2(existing.prev + row.amount);
    byHead.set(key, existing);
  }
  return sortLines(
    [...byHead.values()]
      .filter((h) => h.now !== 0 || h.prev !== 0)
      .map((h) => makeLine(h.id, h.label, h.now, h.prev)),
  );
}

/**
 * Pure R16 Profit & Loss statement composer (#749).
 *
 * Revenue & COGS come from sealed DSSR snapshots (plus live open-day previews,
 * flagged via `hasPreview` / `previewDates`). Other income (net of GST) and
 * Direct / Indirect expenses come from Office Records by Entry Date.
 */
export function composeProfitLossStatement(
  source: ProfitLossStatementSource,
  query: ProfitLossStatementReadQuery,
  generatedAt: string,
): ProfitLossStatementReport {
  const { from, to, previousFrom, previousTo, stationId } = query;
  const window: PeriodWindow = { from, to, previousFrom, previousTo };
  const stationName = source.stationName.trim() || 'Station';

  const productSets = aggregateProducts(
    source.salesDays,
    source.productGstLines ?? [],
    window,
    source.productUnits ?? {},
  );

  const otherIncome = aggregateHeads(source.incomeLines, window, 'inc');

  const directRaw: ProfitLossExpenseHeadLine[] = [];
  const indirectRaw: ProfitLossExpenseHeadLine[] = [];
  for (const exp of source.expenseLines) {
    if (categoryKindOf(exp.kind) === 'DIRECT') directRaw.push(exp);
    else indirectRaw.push(exp);
  }

  const directExpenses = aggregateHeads(directRaw, window, 'dir-exp');
  const indirectExpenses = aggregateHeads(indirectRaw, window, 'ind-exp');

  const fuelRev = sumLines('total:fuelRev', 'Fuel sales', productSets.revenueFuel);
  const prodRev = sumLines('total:prodRev', 'Product sales', productSets.revenueProducts);
  const revenue = sumLines('total:revenue', 'Total revenue', [fuelRev, prodRev]);

  const fuelCost = sumLines('total:fuelCost', 'Fuel cost of sales', productSets.cogsFuel);
  const prodCost = sumLines('total:prodCost', 'Product cost of sales', productSets.cogsProducts);
  const cost = sumLines('total:cost', 'Total cost of sales', [fuelCost, prodCost]);

  const gross = combineLines('total:gross', 'Gross profit', [revenue], [cost]);
  const income = sumLines('total:income', 'Total other income', otherIncome);
  const direct = sumLines('total:direct', 'Direct expenses', directExpenses);
  const indirect = sumLines('total:indirect', 'Indirect expenses', indirectExpenses);
  const expenses = sumLines('total:expenses', 'Total expenses', [direct, indirect]);
  const net = combineLines('total:net', 'Net profit', [gross, income], [expenses]);

  const totals: ProfitLossStatementTotals = {
    fuelRev,
    prodRev,
    revenue,
    fuelCost,
    prodCost,
    cost,
    gross,
    income,
    direct,
    indirect,
    expenses,
    net,
    grossMargin: makeMarginLine('Gross margin %', gross, revenue),
    netMargin: makeMarginLine('Net profit % (of revenue)', net, revenue),
  };

  const previewDates = [
    ...new Set(
      source.salesDays
        .filter(
          (d) =>
            d.live &&
            ((d.date >= from && d.date <= to) || (d.date >= previousFrom && d.date <= previousTo)),
        )
        .map((d) => d.date),
    ),
  ].sort();

  const nowLabel = periodLabel(from, to);
  const prevLabel = periodLabel(previousFrom, previousTo);

  return {
    stationId,
    stationName,
    from,
    to,
    previousFrom,
    previousTo,
    periods: { now: nowLabel, prev: prevLabel },
    filters: {
      period: formatCalendarRange(from, to),
      compare: formatCalendarRange(previousFrom, previousTo),
      station: stationName,
    },
    hasPreview: previewDates.length > 0,
    previewDates,
    revenue: {
      fuel: productSets.revenueFuel,
      products: productSets.revenueProducts,
    },
    costOfSales: {
      fuel: productSets.cogsFuel,
      products: productSets.cogsProducts,
    },
    otherIncome,
    directExpenses,
    indirectExpenses,
    totals,
    generatedAt,
  };
}
