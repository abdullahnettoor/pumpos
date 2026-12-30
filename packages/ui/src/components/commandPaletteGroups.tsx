import React from 'react';
import { can, num, type OperatorRole } from '@pump/shared';
import { principalFor } from '../access/effectivePrincipal.js';
import type { NavIntent, NavItem } from './AppShell.js';
import {
  CASH_BOOK_REPORT_ROUTE,
  EXPENSE_REPORT_ROUTE,
  GSTR1_ROUTE,
  GSTR3B_ROUTE,
  INCOME_REPORT_ROUTE,
  LEDGER_REPORT_ROUTE,
  POS_RECONCILIATION_ROUTE,
  PRODUCT_PURCHASES_ROUTE,
  PRODUCT_SALES_ROUTE,
  PROFIT_LOSS_REPORT_ROUTE,
  ROUTES,
  SHIFT_CASH_VARIANCE_ROUTE,
  STOCK_STATEMENT_ROUTE,
  TANK_VARIATION_ROUTE,
  accountRoute,
} from '../nav-intent/routes.js';
import {
  ConceptIcon,
  Icon,
  type CommandGroup,
  type CommandItem,
  type Concept,
} from '../pump-ds/index.js';
import { inr } from '../utils/format.js';
import { isDesktopApp } from '../utils/platform.js';

/** Extra search synonyms for top-level sidebar pages so operators find moved or grouped features. */
const PAGE_KEYWORDS: Partial<Record<string, string[]>> = {
  [ROUTES.dashboard]: ['home', 'overview', 'today', 'forecourt'],
  [ROUTES.shifts]: ['open shift', 'close shift', 'handover', 'nozzle', 'readings', 'business day'],
  [ROUTES.inventory]: ['stock', 'tanks', 'dips', 'density', 'decantation', 'tanker', 'reconcile'],
  [ROUTES.pricing]: ['rates', 'fuel price', 'mrp', 'products'],
  [ROUTES.customers]: ['credit', 'debtors', 'receivables', 'fleet', 'vehicles', 'collections'],
  [ROUTES.suppliers]: [
    'purchases',
    'fuel purchase',
    'creditors',
    'payables',
    'vendors',
    'payments',
  ],
  [ROUTES.accounts]: ['cash book', 'bank', 'safe', 'cash in hand', 'transfers', 'ledger'],
  [ROUTES.expenses]: ['spending', 'office expense', 'voucher'],
  [ROUTES.income]: ['other income', 'receipts'],
  [ROUTES.insights]: ['analytics', 'trends', 'charts'],
  [ROUTES.reports]: [
    'dssr',
    'dsr',
    'gst',
    'profit',
    'loss',
    'pnl',
    'statement',
    'ageing',
    'debtors',
    'creditors',
    'invoices',
    'day book',
    'handovers',
    'decantations',
  ],
  [ROUTES.station]: ['setup', 'dispensers', 'nozzles', 'pos', 'terminals', 'templates', 'rules'],
  [ROUTES.organization]: ['team', 'users', 'staff', 'stations', 'billing', 'desktop', 'profile'],
};

interface SubViewEntry {
  id: string;
  label: string;
  meta: string;
  concept: Concept;
  keywords: string[];
  path: string;
  intent?: NavIntent;
  visible: boolean;
}

export interface PaletteAccountRow {
  id: string;
  name: string;
  accountType?: string;
  currentBalance?: string | number | null;
}

/**
 * Builds the navigation, sub-view, report, and financial-account groups for the
 * ⌘K command palette so every major surface in PumpOS is directly reachable.
 */
export function buildNavigationCommandGroups(params: {
  navItems: NavItem[];
  userRole: OperatorRole;
  stationReady: boolean;
  accounts?: PaletteAccountRow[];
  onNavigate: (path: string, intent?: NavIntent) => void;
}): CommandGroup[] {
  const { navItems, userRole, stationReady, accounts, onNavigate } = params;
  const principal = principalFor(userRole);
  const groups: CommandGroup[] = [];

  // Financial accounts (when station is ready and role can view accounts)
  const canViewAccounts = stationReady && can(principal, 'pages.accounts');
  if (canViewAccounts && (accounts?.length ?? 0) > 0) {
    groups.push({
      heading: 'Accounts',
      items: accounts!.slice(0, 30).map<CommandItem>((a) => {
        const hasBalance = a.currentBalance != null && a.currentBalance !== '';
        return {
          id: `acct-${a.id}`,
          label: a.name,
          icon: <ConceptIcon concept="accounts" />,
          meta: hasBalance ? inr(num(a.currentBalance)) : (a.accountType ?? ''),
          keywords: ['account', 'ledger', 'statement', a.accountType ?? ''].filter(Boolean),
          onSelect: () => onNavigate(accountRoute(a.id)),
        };
      }),
    });
  }

  // Top-level pages + direct sub-views / tabs
  const pageItems: CommandItem[] = navItems
    .filter((n) => !n.permission || can(principal, n.permission))
    .map<CommandItem>((n) => ({
      id: `nav-${n.path}`,
      label: n.label,
      icon: <Icon name={n.icon} />,
      keywords: ['open', 'go', ...(PAGE_KEYWORDS[n.path] ?? [])],
      onSelect: () => onNavigate(n.path),
    }));

  const canViewInventory = stationReady && can(principal, 'pages.inventory');
  const canViewShifts = stationReady && can(principal, 'pages.shifts');
  const canViewOrg = can(principal, 'pages.organization');

  const subViews: SubViewEntry[] = [
    {
      id: 'sub-inv-tanks',
      label: 'Tanks',
      meta: 'Inventory',
      concept: 'tanks',
      keywords: ['fuel stock', 'tank levels', 'underground'],
      path: ROUTES.inventory,
      intent: { focusInventoryTab: 'tanks' },
      visible: canViewInventory,
    },
    {
      id: 'sub-inv-dips',
      label: 'Daily dips',
      meta: 'Inventory',
      concept: 'daily-dips',
      keywords: ['dip reading', 'tank dip', 'morning dip'],
      path: ROUTES.inventory,
      intent: { focusInventoryTab: 'dips' },
      visible: canViewInventory,
    },
    {
      id: 'sub-inv-decantations',
      label: 'Decantations',
      meta: 'Inventory',
      concept: 'decantations',
      keywords: ['tanker', 'unloading', 'fuel delivery', 'awaiting decantation'],
      path: ROUTES.inventory,
      intent: { focusInventoryTab: 'decantations' },
      visible: canViewInventory && can(principal, 'inventory.decantation'),
    },
    {
      id: 'sub-inv-density',
      label: 'Density',
      meta: 'Inventory',
      concept: 'density',
      keywords: ['15c', 'hydrometer', 'morning density', 'fuel density'],
      path: ROUTES.inventory,
      intent: { focusInventoryTab: 'density' },
      visible: canViewInventory,
    },
    {
      id: 'sub-inv-items',
      label: 'Product stock',
      meta: 'Inventory',
      concept: 'product-stock',
      keywords: ['lubes', 'engine oil', 'merchandise', 'accessories'],
      path: ROUTES.inventory,
      intent: { focusInventoryTab: 'items' },
      visible: canViewInventory,
    },
    {
      id: 'sub-inv-movements',
      label: 'Stock movements',
      meta: 'Inventory',
      concept: 'movements',
      keywords: ['stock ledger', 'inventory history'],
      path: ROUTES.inventory,
      intent: { focusInventoryTab: 'movements' },
      visible: canViewInventory,
    },
    {
      id: 'sub-inv-reconciliations',
      label: 'Stock reconciliations',
      meta: 'Inventory',
      concept: 'reconciliations',
      keywords: ['stock count', 'variance', 'shortage'],
      path: ROUTES.inventory,
      intent: { focusInventoryTab: 'variances' },
      visible: canViewInventory,
    },
    {
      id: 'sub-acct-cash-book',
      label: 'Daily cash book',
      meta: 'Accounts',
      concept: 'daily-cash-book',
      keywords: ['cashbook', 'cash register', 'office records'],
      path: ROUTES.accounts,
      intent: { openAccountsTab: 'cash-book' },
      visible: canViewAccounts,
    },
    {
      id: 'sub-acct-transfers',
      label: 'Account transfers',
      meta: 'Accounts',
      concept: 'transfers',
      keywords: ['cash deposit', 'bank deposit', 'safe', 'contra'],
      path: ROUTES.accounts,
      intent: { openAccountsTab: 'transfers' },
      visible: canViewAccounts,
    },
    {
      id: 'sub-shifts-past-days',
      label: 'Open past business days',
      meta: 'Shifts',
      concept: 'business-days',
      keywords: ['close day', 'delayed closure', 'dssr', 'business days'],
      path: ROUTES.shifts,
      intent: { openPastDays: true },
      visible: canViewShifts,
    },
    {
      id: 'sub-org-desktop',
      label: 'Desktop app',
      meta: 'Organization',
      concept: 'desktop-app',
      keywords: ['download', 'installer', 'tauri', 'mac', 'windows'],
      path: ROUTES.organization,
      intent: { openOrganizationTab: 'desktop' },
      visible: canViewOrg && !isDesktopApp(),
    },
  ];

  const visibleSubViews = subViews
    .filter((v) => v.visible)
    .map<CommandItem>((v) => ({
      id: v.id,
      label: v.label,
      meta: v.meta,
      icon: <ConceptIcon concept={v.concept} />,
      keywords: ['open', 'go', v.meta, ...v.keywords],
      onSelect: () => onNavigate(v.path, v.intent),
    }));

  if (pageItems.length > 0 || visibleSubViews.length > 0) {
    groups.push({
      heading: 'Go to',
      items: [...pageItems, ...visibleSubViews],
    });
  }

  // Dedicated report sub-routes (same permission gates as ReportsOverview)
  const canViewReports = stationReady && can(principal, 'reports.view');
  if (canViewReports) {
    const canViewCostReports = can(principal, 'purchases.viewCosts');
    const canViewProfitLoss = can(principal, 'finance.viewProfitLoss');

    const reports: Array<{
      id: string;
      label: string;
      concept: Concept;
      route: string;
      keywords: string[];
      visible: boolean;
    }> = [
      {
        id: 'rep-product-sales',
        label: 'Product-wise sales',
        concept: 'product-sales',
        route: PRODUCT_SALES_ROUTE,
        keywords: ['sales report', 'fuel sales', 'nozzle sales', 'attendant sales'],
        visible: true,
      },
      {
        id: 'rep-product-purchases',
        label: 'Product purchases',
        concept: 'purchases',
        route: PRODUCT_PURCHASES_ROUTE,
        keywords: ['purchase report', 'supplier purchases', 'buying'],
        visible: canViewCostReports,
      },
      {
        id: 'rep-stock-statement',
        label: 'Stock statement',
        concept: 'inventory',
        route: STOCK_STATEMENT_ROUTE,
        keywords: ['closing stock', 'opening stock', 'inventory report'],
        visible: true,
      },
      {
        id: 'rep-tank-variation',
        label: 'Tank variation',
        concept: 'tank-variation',
        route: TANK_VARIATION_ROUTE,
        keywords: ['dip variation', 'evaporation', 'tank loss', 'tank gain'],
        visible: true,
      },
      {
        id: 'rep-shift-cash-variance',
        label: 'Shift cash variance',
        concept: 'shift-cash-variance',
        route: SHIFT_CASH_VARIANCE_ROUTE,
        keywords: ['shortage', 'excess', 'drawer variance', 'attendant variance'],
        visible: true,
      },
      {
        id: 'rep-pos-reconciliation',
        label: 'POS reconciliation',
        concept: 'payment-terminals',
        route: POS_RECONCILIATION_ROUTE,
        keywords: ['card', 'upi', 'paytm', 'phonepe', 'settlement', 'terminal'],
        visible: true,
      },
      {
        id: 'rep-cash-book',
        label: 'Cash book report',
        concept: 'daily-cash-book',
        route: CASH_BOOK_REPORT_ROUTE,
        keywords: ['cashbook', 'receipts', 'payments', 'voucher'],
        visible: true,
      },
      {
        id: 'rep-ledger',
        label: 'Ledger report',
        concept: 'ledgers',
        route: LEDGER_REPORT_ROUTE,
        keywords: ['account ledger', 'customer ledger', 'supplier ledger', 'statement'],
        visible: true,
      },
      {
        id: 'rep-expense',
        label: 'Expense register',
        concept: 'expense-register',
        route: EXPENSE_REPORT_ROUTE,
        keywords: ['expenses report', 'spending', 'cost'],
        visible: true,
      },
      {
        id: 'rep-income',
        label: 'Income register',
        concept: 'income',
        route: INCOME_REPORT_ROUTE,
        keywords: ['income report', 'other income'],
        visible: true,
      },
      {
        id: 'rep-pnl',
        label: 'Profit & Loss',
        concept: 'profit-loss',
        route: PROFIT_LOSS_REPORT_ROUTE,
        keywords: ['pnl', 'p&l', 'margin', 'net profit'],
        visible: canViewProfitLoss,
      },
      {
        id: 'rep-gstr1',
        label: 'GSTR-1',
        concept: 'gstr-1',
        route: GSTR1_ROUTE,
        keywords: ['gst', 'tax', 'outward supplies', 'b2b', 'b2c'],
        visible: true,
      },
      {
        id: 'rep-gstr3b',
        label: 'GSTR-3B',
        concept: 'gstr-3b',
        route: GSTR3B_ROUTE,
        keywords: ['gst', 'tax', 'itc', 'input tax credit'],
        visible: canViewCostReports,
      },
    ];

    groups.push({
      heading: 'Reports',
      items: reports
        .filter((r) => r.visible)
        .map<CommandItem>((r) => ({
          id: r.id,
          label: r.label,
          meta: 'Report',
          icon: <ConceptIcon concept={r.concept} />,
          keywords: ['report', ...r.keywords],
          onSelect: () => onNavigate(r.route),
        })),
    });
  }

  return groups;
}
