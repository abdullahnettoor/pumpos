import {
  CASH_BOOK_ENTRY_TYPES,
  CASH_BOOK_VOUCHER_TYPES,
  POS_MODES,
  type PermissionId,
  type PosMode,
  type PosReconciliationFilters,
  type ShiftCashVarianceFilters,
  type CashBookReportFilters,
  type CashBookEntryType,
  type CashBookVoucherType,
} from '@pump/shared';
import type { IconName } from '../pump-ds/icon/registry.js';
import { CONCEPT_ICON } from '../pump-ds/icon/concepts.js';
import type { NavIntent } from './store.js';

/**
 * The shell's page routes (#540). One topic, one home: every in-app link and
 * nav intent names a route from here rather than a string literal, so a page
 * that moves only moves here.
 */
export const ROUTES = {
  dashboard: '/dashboard',
  shifts: '/shifts',
  inventory: '/inventory',
  pricing: '/pricing',
  customers: '/customers',
  suppliers: '/suppliers',
  accounts: '/accounts',
  expenses: '/expenses',
  income: '/income',
  insights: '/insights',
  reports: '/reports',
  station: '/setup/station',
  organization: '/organization',
} as const;

export type RoutePath = (typeof ROUTES)[keyof typeof ROUTES];

/**
 * Routes that were renamed. An old bookmark, a reload of an old hash
 * (`#/purchases`) or a stale link resolves to the page's new home.
 */
export const LEGACY_ROUTES: Readonly<Record<string, RoutePath>> = {
  '/purchases': ROUTES.suppliers,
};

/** The current route for `path`: a renamed route resolves to its new home. */
export function resolveRoute(path: string): string {
  return LEGACY_ROUTES[path] ?? path;
}

/**
 * The page a path belongs to, for the shell's page switch and the sidebar: a
 * detail route under a page (`/accounts/<id>?from=…`) belongs to that page.
 * A path under no page comes back without its query.
 */
export function pageRoute(path: string): string {
  const bare = path.split('?')[0];
  const pages: readonly string[] = Object.values(ROUTES);
  if (pages.includes(bare)) return bare;
  return pages.find((page) => bare.startsWith(`${page}/`)) ?? bare;
}

/** A statement period in a route: business dates `YYYY-MM-DD`, `to` inclusive. */
export interface RouteRange {
  from: string;
  to: string;
}

/** A real calendar date `YYYY-MM-DD` (not `2026-02-31`). */
const isCalendarDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};

/**
 * One Financial Account's page (#576): `/accounts/<id>`, and its statement
 * period as `?from=&to=` when it is not the default. A real address, so
 * back, forward, reload and a shared link all land on it.
 */
export function accountRoute(accountId: string, range?: RouteRange | null): string {
  const path = `${ROUTES.accounts}/${encodeURIComponent(accountId)}`;
  if (!range) return path;
  return `${path}?${new URLSearchParams({ from: range.from, to: range.to }).toString()}`;
}

export interface ProductSalesRouteFilters {
  from?: string;
  to?: string;
  category?: string;
  productId?: string;
  shiftId?: string;
  nozzleId?: string;
  attendantId?: string;
}

export const PRODUCT_SALES_ROUTE = `${ROUTES.reports}/product-sales`;
export const LEDGER_REPORT_ROUTE = `${ROUTES.reports}/ledger`;
export const PRODUCT_PURCHASES_ROUTE = `${ROUTES.reports}/product-purchases`;
export const GSTR1_ROUTE = `${ROUTES.reports}/gstr-1`;
export const GSTR3B_ROUTE = `${ROUTES.reports}/gstr-3b`;

export interface ProductPurchasesRouteFilters {
  from?: string;
  to?: string;
  supplierId?: string;
  productId?: string;
  category?: string;
}

export function productPurchasesRoute(filters?: ProductPurchasesRouteFilters): string {
  if (!filters) return PRODUCT_PURCHASES_ROUTE;
  const params = new URLSearchParams();
  if (
    filters.from &&
    filters.to &&
    isCalendarDate(filters.from) &&
    isCalendarDate(filters.to) &&
    filters.from <= filters.to
  ) {
    params.set('from', filters.from);
    params.set('to', filters.to);
  }
  if (filters.supplierId) params.set('supplierId', filters.supplierId);
  if (filters.productId) params.set('productId', filters.productId);
  if (filters.category) params.set('category', filters.category);
  const qs = params.toString();
  return qs ? `${PRODUCT_PURCHASES_ROUTE}?${qs}` : PRODUCT_PURCHASES_ROUTE;
}

export function parseProductPurchasesRoute(path: string): ProductPurchasesRouteFilters | null {
  const [bare, query = ''] = path.split('?');
  if (bare !== PRODUCT_PURCHASES_ROUTE) return null;
  const params = new URLSearchParams(query);
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const hasRange = isCalendarDate(from) && isCalendarDate(to) && from <= to;
  return {
    ...(hasRange ? { from, to } : {}),
    supplierId: params.get('supplierId') || undefined,
    productId: params.get('productId') || undefined,
    category: params.get('category') || undefined,
  };
}

/** Product-wise Sales sub-route with optional filter query parameters (#735). */
export function productSalesRoute(filters?: ProductSalesRouteFilters): string {
  if (!filters) return PRODUCT_SALES_ROUTE;
  const params = new URLSearchParams();
  if (
    filters.from &&
    filters.to &&
    isCalendarDate(filters.from) &&
    isCalendarDate(filters.to) &&
    filters.from <= filters.to
  ) {
    params.set('from', filters.from);
    params.set('to', filters.to);
  }
  if (filters.category) params.set('category', filters.category);
  if (filters.productId) params.set('productId', filters.productId);
  if (filters.shiftId) params.set('shiftId', filters.shiftId);
  if (filters.nozzleId) params.set('nozzleId', filters.nozzleId);
  if (filters.attendantId) params.set('attendantId', filters.attendantId);
  const qs = params.toString();
  return qs ? `${PRODUCT_SALES_ROUTE}?${qs}` : PRODUCT_SALES_ROUTE;
}

/** Parse `/reports/product-sales?...` into its validated filters, or null for any other path. */
export function parseProductSalesRoute(path: string): ProductSalesRouteFilters | null {
  const [bare, query = ''] = path.split('?');
  if (bare !== PRODUCT_SALES_ROUTE) return null;
  const params = new URLSearchParams(query);
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const hasRange = isCalendarDate(from) && isCalendarDate(to) && from <= to;
  return {
    ...(hasRange ? { from, to } : {}),
    category: params.get('category') || undefined,
    productId: params.get('productId') || undefined,
    shiftId: params.get('shiftId') || undefined,
    nozzleId: params.get('nozzleId') || undefined,
    attendantId: params.get('attendantId') || undefined,
  };
}

export interface StockStatementRouteFilters {
  from?: string;
  to?: string;
  category?: string;
  productId?: string;
  lowStockOnly?: boolean;
}

export const STOCK_STATEMENT_ROUTE = `${ROUTES.reports}/stock-statement`;

/** Stock Statement sub-route with optional filter query parameters (#737). */
export function stockStatementRoute(filters?: StockStatementRouteFilters): string {
  if (!filters) return STOCK_STATEMENT_ROUTE;
  const params = new URLSearchParams();
  if (
    filters.from &&
    filters.to &&
    isCalendarDate(filters.from) &&
    isCalendarDate(filters.to) &&
    filters.from <= filters.to
  ) {
    params.set('from', filters.from);
    params.set('to', filters.to);
  }
  if (filters.category) params.set('category', filters.category);
  if (filters.productId) params.set('productId', filters.productId);
  if (filters.lowStockOnly) params.set('lowStockOnly', 'true');
  const qs = params.toString();
  return qs ? `${STOCK_STATEMENT_ROUTE}?${qs}` : STOCK_STATEMENT_ROUTE;
}

/** Parse `/reports/stock-statement?...` into its validated filters, or null for any other path. */
export function parseStockStatementRoute(path: string): StockStatementRouteFilters | null {
  const [bare, query = ''] = path.split('?');
  if (bare !== STOCK_STATEMENT_ROUTE) return null;
  const params = new URLSearchParams(query);
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const hasRange = isCalendarDate(from) && isCalendarDate(to) && from <= to;
  return {
    from: hasRange ? from : undefined,
    to: hasRange ? to : undefined,
    category: params.get('category') || undefined,
    productId: params.get('productId') || undefined,
    lowStockOnly:
      params.get('lowStockOnly') === 'true' || params.get('lowStockOnly') === '1' || undefined,
  };
}

export interface TankVariationRouteFilters {
  from?: string;
  to?: string;
  tankId?: string;
  productId?: string;
}

export const TANK_VARIATION_ROUTE = `${ROUTES.reports}/tank-variation`;

export interface ShiftCashVarianceRouteFilters extends ShiftCashVarianceFilters {
  from?: string;
  to?: string;
}

export const SHIFT_CASH_VARIANCE_ROUTE = `${ROUTES.reports}/shift-cash-variance`;

/** Shift cash variance sub-route with optional filters (#742). */
export function shiftCashVarianceRoute(filters?: ShiftCashVarianceRouteFilters): string {
  if (!filters) return SHIFT_CASH_VARIANCE_ROUTE;
  const params = new URLSearchParams();
  if (
    filters.from &&
    filters.to &&
    isCalendarDate(filters.from) &&
    isCalendarDate(filters.to) &&
    filters.from <= filters.to
  ) {
    params.set('from', filters.from);
    params.set('to', filters.to);
  }
  if (filters.shiftId) params.set('shiftId', filters.shiftId);
  if (filters.attendantId) params.set('attendantId', filters.attendantId);
  if (filters.duId) params.set('duId', filters.duId);
  if (filters.varianceOnly) params.set('varianceOnly', 'true');
  const qs = params.toString();
  return qs ? `${SHIFT_CASH_VARIANCE_ROUTE}?${qs}` : SHIFT_CASH_VARIANCE_ROUTE;
}

/** Parse a shift cash variance path into validated filters, or null for another path. */
export function parseShiftCashVarianceRoute(path: string): ShiftCashVarianceRouteFilters | null {
  const [bare, query = ''] = path.split('?');
  if (bare !== SHIFT_CASH_VARIANCE_ROUTE) return null;
  const params = new URLSearchParams(query);
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const hasRange = isCalendarDate(from) && isCalendarDate(to) && from <= to;
  return {
    from: hasRange ? from : undefined,
    to: hasRange ? to : undefined,
    shiftId: params.get('shiftId') || undefined,
    attendantId: params.get('attendantId') || undefined,
    duId: params.get('duId') || undefined,
    varianceOnly: params.get('varianceOnly') === 'true' ? true : undefined,
  };
}

/** Tank variation sub-route with optional filters (#736). */
export function tankVariationRoute(filters?: TankVariationRouteFilters): string {
  if (!filters) return TANK_VARIATION_ROUTE;
  const params = new URLSearchParams();
  if (
    filters.from &&
    filters.to &&
    isCalendarDate(filters.from) &&
    isCalendarDate(filters.to) &&
    filters.from <= filters.to
  ) {
    params.set('from', filters.from);
    params.set('to', filters.to);
  }
  if (filters.tankId) params.set('tankId', filters.tankId);
  if (filters.productId) params.set('productId', filters.productId);
  const qs = params.toString();
  return qs ? `${TANK_VARIATION_ROUTE}?${qs}` : TANK_VARIATION_ROUTE;
}

/** Parse a tank variation path into validated filters, or null for another path. */
export function parseTankVariationRoute(path: string): TankVariationRouteFilters | null {
  const [bare, query = ''] = path.split('?');
  if (bare !== TANK_VARIATION_ROUTE) return null;
  const params = new URLSearchParams(query);
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const hasRange = isCalendarDate(from) && isCalendarDate(to) && from <= to;
  return {
    from: hasRange ? from : undefined,
    to: hasRange ? to : undefined,
    tankId: params.get('tankId') || undefined,
    productId: params.get('productId') || undefined,
  };
}

export interface PosReconciliationRouteFilters extends PosReconciliationFilters {
  from?: string;
  to?: string;
}

export const POS_RECONCILIATION_ROUTE = `${ROUTES.reports}/pos-reconciliation`;

/** POS collection & reconciliation sub-route with optional filters (#743). */
export function posReconciliationRoute(filters?: PosReconciliationRouteFilters): string {
  if (!filters) return POS_RECONCILIATION_ROUTE;
  const params = new URLSearchParams();
  if (
    filters.from &&
    filters.to &&
    isCalendarDate(filters.from) &&
    isCalendarDate(filters.to) &&
    filters.from <= filters.to
  ) {
    params.set('from', filters.from);
    params.set('to', filters.to);
  }
  if (filters.settledTo && isCalendarDate(filters.settledTo)) {
    params.set('settledTo', filters.settledTo);
  }
  if (filters.mode) params.set('mode', filters.mode);
  if (filters.terminalId) params.set('terminalId', filters.terminalId);
  const qs = params.toString();
  return qs ? `${POS_RECONCILIATION_ROUTE}?${qs}` : POS_RECONCILIATION_ROUTE;
}

/** Parse a POS reconciliation path into validated filters, or null for another path. */
export function parsePosReconciliationRoute(path: string): PosReconciliationRouteFilters | null {
  const [bare, query = ''] = path.split('?');
  if (bare !== POS_RECONCILIATION_ROUTE) return null;
  const params = new URLSearchParams(query);
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const hasRange = isCalendarDate(from) && isCalendarDate(to) && from <= to;
  const settledTo = params.get('settledTo') ?? '';
  const modeParam = params.get('mode') ?? '';
  const mode = (POS_MODES as readonly string[]).includes(modeParam)
    ? (modeParam as PosMode)
    : undefined;
  return {
    from: hasRange ? from : undefined,
    to: hasRange ? to : undefined,
    settledTo: isCalendarDate(settledTo) ? settledTo : undefined,
    mode,
    terminalId: params.get('terminalId') || undefined,
  };
}

export interface CashBookReportRouteFilters extends CashBookReportFilters {
  from?: string;
  to?: string;
}
export const CASH_BOOK_REPORT_ROUTE = `${ROUTES.reports}/cash-book`;
export const EXPENSE_REPORT_ROUTE = `${ROUTES.reports}/expense`;
export const INCOME_REPORT_ROUTE = `${ROUTES.reports}/income`;
export const PROFIT_LOSS_REPORT_ROUTE = `${ROUTES.reports}/profit-loss`;
export function cashBookReportRoute(filters?: CashBookReportRouteFilters): string {
  if (!filters) return CASH_BOOK_REPORT_ROUTE;
  const params = new URLSearchParams();
  if (
    filters.from &&
    filters.to &&
    isCalendarDate(filters.from) &&
    isCalendarDate(filters.to) &&
    filters.from <= filters.to
  ) {
    params.set('from', filters.from);
    params.set('to', filters.to);
  }
  if (filters.accountId) params.set('accountId', filters.accountId);
  if (filters.entryType) params.set('entryType', filters.entryType);
  if (filters.voucherType) params.set('voucherType', filters.voucherType);
  const query = params.toString();
  return query ? `${CASH_BOOK_REPORT_ROUTE}?${query}` : CASH_BOOK_REPORT_ROUTE;
}
export function parseCashBookReportRoute(path: string): CashBookReportRouteFilters | null {
  const [bare, query = ''] = path.split('?');
  if (bare !== CASH_BOOK_REPORT_ROUTE) return null;
  const params = new URLSearchParams(query);
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const entryType = params.get('entryType') ?? '';
  return {
    ...(isCalendarDate(from) && isCalendarDate(to) && from <= to ? { from, to } : {}),
    accountId: params.get('accountId') || undefined,
    entryType: (CASH_BOOK_ENTRY_TYPES as readonly string[]).includes(entryType)
      ? (entryType as CashBookEntryType)
      : undefined,
    voucherType: (CASH_BOOK_VOUCHER_TYPES as readonly string[]).includes(
      params.get('voucherType') ?? '',
    )
      ? (params.get('voucherType') as CashBookVoucherType)
      : undefined,
  };
}

/** True for any `/reports/<subpath>` address below the Reports overview. */
export function isReportsSubRoute(path: string): boolean {
  const [bare] = path.split('?');
  return bare.startsWith(`${ROUTES.reports}/`) && bare.length > `${ROUTES.reports}/`.length;
}

/**
 * The account and period an account route names, or null for any other path.
 * A period that is not two dates in order is dropped (the page shows its
 * default), never half-applied.
 */
export function parseAccountRoute(
  path: string,
): { accountId: string; range: RouteRange | null } | null {
  const [bare, query = ''] = path.split('?');
  const prefix = `${ROUTES.accounts}/`;
  if (!bare.startsWith(prefix)) return null;
  const rest = bare.slice(prefix.length);
  if (!rest || rest.includes('/')) return null;
  let accountId: string;
  try {
    accountId = decodeURIComponent(rest);
  } catch {
    return null;
  }
  const params = new URLSearchParams(query);
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const range = isCalendarDate(from) && isCalendarDate(to) && from <= to ? { from, to } : null;
  return { accountId, range };
}

/** The steps of the Close shift page (#534), in order; `done` is its success state. */
export const SHIFT_CLOSE_STEPS = ['readings', 'handovers', 'cash', 'confirm'] as const;
export type ShiftCloseStep = (typeof SHIFT_CLOSE_STEPS)[number] | 'done';

const isCloseStep = (value: string | null): value is ShiftCloseStep =>
  value === 'done' || (SHIFT_CLOSE_STEPS as readonly string[]).includes(value ?? '');

/**
 * One shift's Close shift page (#534): `/shifts/<id>/close`, and its step as
 * `?step=` past the first. A real address, so a reload resumes the step.
 */
export function shiftCloseRoute(shiftId: string, step: ShiftCloseStep = 'readings'): string {
  const path = `${ROUTES.shifts}/${encodeURIComponent(shiftId)}/close`;
  return step === 'readings' ? path : `${path}?step=${step}`;
}

/**
 * The shift and step a Close shift route names, or null for any other path.
 * An unknown step reads as the first.
 */
export function parseShiftCloseRoute(
  path: string,
): { shiftId: string; step: ShiftCloseStep } | null {
  const [bare, query = ''] = path.split('?');
  const match = /^\/shifts\/([^/]+)\/close$/.exec(bare);
  if (!match) return null;
  let shiftId: string;
  try {
    shiftId = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  const step = new URLSearchParams(query).get('step');
  return { shiftId, step: isCloseStep(step) ? step : 'readings' };
}

/**
 * Where a navigation lands once its intent is applied. `{ openAccountId }`
 * names an address of its own (#576), so it becomes a navigation to the
 * account's route rather than an intent the Accounts page takes.
 */
export function navTarget(
  path: string,
  intent?: NavIntent | null,
): { path: string; intent: NavIntent | null } {
  if (!intent?.openAccountId) return { path, intent: intent ?? null };
  const { openAccountId, ...rest } = intent;
  return {
    path: accountRoute(openAccountId),
    intent: Object.keys(rest).length ? rest : null,
  };
}

export interface NavPage {
  label: string;
  path: RoutePath;
  icon: IconName;
  /** The "View <page>" Permission that shows the page. */
  permission: PermissionId;
}

/**
 * The operational sidebar, in order. Labels are the page titles (sentence
 * case).
 */
export const NAV_PAGES: readonly NavPage[] = [
  {
    label: 'Dashboard',
    path: ROUTES.dashboard,
    permission: 'pages.dashboard',
    icon: CONCEPT_ICON.dashboard,
  },
  {
    label: 'Shifts',
    path: ROUTES.shifts,
    permission: 'pages.shifts',
    icon: CONCEPT_ICON.shifts,
  },
  {
    label: 'Inventory',
    path: ROUTES.inventory,
    permission: 'pages.inventory',
    icon: CONCEPT_ICON.inventory,
  },
  {
    label: 'Pricing',
    path: ROUTES.pricing,
    permission: 'pages.pricing',
    icon: CONCEPT_ICON.pricing,
  },
  {
    label: 'Customers',
    path: ROUTES.customers,
    permission: 'pages.customers',
    icon: CONCEPT_ICON.customers,
  },
  {
    label: 'Suppliers',
    path: ROUTES.suppliers,
    permission: 'pages.suppliers',
    icon: CONCEPT_ICON.suppliers,
  },
  {
    label: 'Accounts',
    path: ROUTES.accounts,
    permission: 'pages.accounts',
    icon: CONCEPT_ICON.accounts,
  },
  {
    label: 'Expenses',
    path: ROUTES.expenses,
    permission: 'pages.expenses',
    icon: CONCEPT_ICON.expenses,
  },
  { label: 'Income', path: ROUTES.income, permission: 'pages.income', icon: CONCEPT_ICON.income },
  {
    label: 'Insights',
    path: ROUTES.insights,
    permission: 'pages.reports',
    icon: CONCEPT_ICON.insights,
  },
  {
    label: 'Reports',
    path: ROUTES.reports,
    permission: 'pages.reports',
    icon: CONCEPT_ICON.reports,
  },
  {
    label: 'Station',
    path: ROUTES.station,
    permission: 'pages.station',
    icon: CONCEPT_ICON.station,
  },
  {
    label: 'Organization',
    path: ROUTES.organization,
    permission: 'pages.organization',
    icon: CONCEPT_ICON.organization,
  },
];

/** A page's title: its sidebar label (#523). Undefined off the sidebar. */
export function pageTitle(path: RoutePath): string | undefined {
  return NAV_PAGES.find((p) => p.path === path)?.label;
}

/**
 * Sidebar groups. Items are matched by path; order within a group follows
 * `paths`. Anything unmatched falls into a trailing group.
 */
export const NAV_GROUPS: readonly { heading: string; paths: readonly string[] }[] = [
  {
    heading: 'Operate',
    paths: [ROUTES.dashboard, ROUTES.shifts, ROUTES.inventory, ROUTES.pricing],
  },
  { heading: 'Parties', paths: [ROUTES.customers, ROUTES.suppliers] },
  { heading: 'Books', paths: [ROUTES.accounts, ROUTES.expenses, ROUTES.income] },
  { heading: 'Insight', paths: [ROUTES.insights, ROUTES.reports] },
  { heading: 'Setup', paths: [ROUTES.station, ROUTES.organization] },
];

/**
 * Goes to a page from outside the shell's navigate (a toast's "View" action,
 * #606): through the hash, so the shell's leave guard still asks first.
 */
export function goToRoute(path: string): void {
  if (typeof window !== 'undefined') window.location.hash = path;
}

/** The page the window shows now (from the hash), or null outside a browser. */
export function currentPage(): string | null {
  if (typeof window === 'undefined') return null;
  const raw = window.location.hash.replace(/^#/, '');
  return raw.startsWith('/') ? pageRoute(resolveRoute(raw)) : null;
}
