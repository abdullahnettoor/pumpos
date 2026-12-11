import { can, type Principal } from './catalogue.js';
import type { StockStatementReport } from '../types/stock-statement-report.js';
import type { DayBookReport } from '../types/day-book-report.js';
import { round2 } from '../utils/money.js';
import { calculateDayBookKpis } from '../utils/day-book.js';

type Loose = Record<string, unknown>;

/**
 * Strip the sensitive figures from a DSSR payload (persisted row or live
 * preview, `{ snapshotData }`) the principal may not see. The server is the
 * gate: `finance.viewMargin` guards COGS / margin, `purchases.viewCosts` the
 * purchase value. Revenue and counts stay.
 */
export function redactSensitiveDssr<T>(row: T, principal: Principal): T {
  if (!row || typeof row !== 'object') return row;
  const data = (row as { snapshotData?: unknown }).snapshotData;
  if (!data || typeof data !== 'object') return row;
  const next: Loose = { ...(data as Loose) };
  if (!can(principal, 'finance.viewMargin') && next.pnl && typeof next.pnl === 'object') {
    const pnl = next.pnl as Loose;
    next.pnl = pnl.revenue !== undefined ? { revenue: pnl.revenue } : {};
  }
  if (
    !can(principal, 'purchases.viewCosts') &&
    next.purchases &&
    typeof next.purchases === 'object'
  ) {
    const { total: _total, ...rest } = next.purchases as Loose;
    next.purchases = rest;
  }
  if (!can(principal, 'purchases.viewCosts')) {
    for (const key of ['fuelStockVariance', 'merchandiseStockVariance']) {
      const rows: unknown = next[key];
      if (Array.isArray(rows)) {
        next[key] = (rows as unknown[]).map((r: unknown): unknown => {
          if (!r || typeof r !== 'object') return r;
          const { unitCost: _u, ...rest } = r as Loose;
          return rest;
        });
      }
    }
  }
  return { ...row, snapshotData: next };
}

/** Drop `costBasis` from product rows when the principal lacks `purchases.viewCosts`. */
export function redactProductCosts<T extends object>(rows: T[], principal: Principal): T[] {
  if (can(principal, 'purchases.viewCosts')) return rows;
  return rows.map((r) => {
    const { costBasis: _c, ...rest } = r as Loose;
    return rest as T;
  });
}

/** Null the rupee-at-cost value of stock-loss rows without `purchases.viewCosts`. */
export function redactStockLoss<T extends object>(rows: T[], principal: Principal): T[] {
  if (can(principal, 'purchases.viewCosts')) return rows;
  return rows.map((r) => ({ ...r, valueAtCost: null }));
}

/** Null cost-derived Stock Statement figures without `purchases.viewCosts`. */
export function redactStockStatementReport(
  report: StockStatementReport,
  principal: Principal,
): StockStatementReport {
  if (can(principal, 'purchases.viewCosts')) return report;
  return {
    ...report,
    kpis: {
      ...report.kpis,
      totalStockValue: null,
      fuelStockValue: null,
      productStockValue: null,
    },
    lines: report.lines.map((line) => ({ ...line, rate: null, stockValue: null })),
    categoryBreakdown: report.categoryBreakdown.map((category) => ({
      ...category,
      stockValue: null,
      sharePct: null,
    })),
  };
}

/** Drop a supplier's `currentBalance` (purchases owed) without `purchases.viewCosts`. */
export function redactSupplierBalances<T extends object>(rows: T[], principal: Principal): T[] {
  if (can(principal, 'purchases.viewCosts')) return rows;
  return rows.map((r) => {
    const { currentBalance: _b, ...rest } = r as Loose;
    return rest as T;
  });
}

const PURCHASE_COST_FIELDS = [
  'amount',
  'taxableAmount',
  'cgstTotal',
  'sgstTotal',
  'igstTotal',
  'vatTotal',
  'cessTotal',
  'roundOff',
  'totalAmount',
  'unitPrice',
  'cgst',
  'sgst',
  'igst',
  'vat',
  'cess',
  'lineTotal',
] as const;

/**
 * Null the price / cost fields of a purchase or purchase-line row when the
 * principal lacks `purchases.viewCosts`. Quantities, names and dates stay.
 */
export function redactPurchaseCosts<T extends object>(row: T, principal: Principal): T {
  if (can(principal, 'purchases.viewCosts')) return row;
  const next = { ...row } as Record<string, unknown>;
  for (const field of PURCHASE_COST_FIELDS) if (field in next) next[field] = null;
  return next as T;
}

/**
 * Null cost-price and rupee-at-cost variance figures on a Tank Variation
 * report when the principal lacks `purchases.viewCosts`.
 */
/** Null purchase and supplier-payment money in Day Book without purchase-cost access. */
export function redactDayBookReport(report: DayBookReport, principal: Principal): DayBookReport {
  if (can(principal, 'purchases.viewCosts')) return report;
  const redactEntry = (entry: DayBookReport['forecourt'][number]) =>
    entry.type === 'Purchase' || entry.type === 'Supplier payment'
      ? { ...entry, debit: null, credit: null }
      : entry;
  const forecourt = report.forecourt.map(redactEntry);
  const office = report.office.map(redactEntry);
  const summary = report.summary.map((row) =>
    row.type === 'Purchase' || row.type === 'Supplier payment'
      ? { ...row, debit: 0, credit: 0 }
      : row,
  );
  const forecourtDebit = round2(forecourt.reduce((sum, entry) => sum + (entry.debit ?? 0), 0));
  const forecourtCredit = round2(forecourt.reduce((sum, entry) => sum + (entry.credit ?? 0), 0));
  const officeDebit = round2(office.reduce((sum, entry) => sum + (entry.debit ?? 0), 0));
  const officeCredit = round2(office.reduce((sum, entry) => sum + (entry.credit ?? 0), 0));
  return {
    ...report,
    forecourt,
    office,
    summary,
    forecourtDebit,
    forecourtCredit,
    officeDebit,
    officeCredit,
    totalDebit: round2(forecourtDebit + officeDebit),
    totalCredit: round2(forecourtCredit + officeCredit),
    kpis: calculateDayBookKpis([...forecourt, ...office]),
  };
}

export function redactTankVariationReport<
  T extends {
    kpis: { netVarianceValue: number | null };
    tanks: Array<{ costPrice: number | null; netValue: number | null }>;
  },
>(report: T, principal: Principal): T {
  if (can(principal, 'purchases.viewCosts')) return report;
  return {
    ...report,
    kpis: { ...report.kpis, netVarianceValue: null },
    tanks: report.tanks.map((t) => ({ ...t, costPrice: null, netValue: null })),
  };
}
