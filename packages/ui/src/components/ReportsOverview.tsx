import React, { useEffect, useRef, useState } from 'react';
import { useNavIntentEntry, clearNavIntent } from '../nav-intent/store.js';
import { CloudShiftService } from '../services/cloud.js';
import { useQueryClient } from '@tanstack/react-query';
import { DailyDssrView } from './DailyDssrView.js';
import { DSR_LABEL } from '@pump/shared';
import { principalFor } from '../access/effectivePrincipal.js';
import { PageFrame } from './page-frame/index.js';
import {
  ROUTES,
  POS_RECONCILIATION_ROUTE,
  CASH_BOOK_REPORT_ROUTE,
  EXPENSE_REPORT_ROUTE,
  GSTR1_ROUTE,
  GSTR3B_ROUTE,
  INCOME_REPORT_ROUTE,
  PROFIT_LOSS_REPORT_ROUTE,
  LEDGER_REPORT_ROUTE,
  PRODUCT_PURCHASES_ROUTE,
  PRODUCT_SALES_ROUTE,
  SHIFT_CASH_VARIANCE_ROUTE,
  STOCK_STATEMENT_ROUTE,
  TANK_VARIATION_ROUTE,
  isReportsSubRoute,
  parsePosReconciliationRoute,
  parseCashBookReportRoute,
  parseProductPurchasesRoute,
  parseProductSalesRoute,
  parseShiftCashVarianceRoute,
  parseStockStatementRoute,
  parseTankVariationRoute,
} from '../nav-intent/routes.js';
import type { RouteNavigate } from '../nav-intent/useRoutePath.js';
import type { NavIntent } from '../nav-intent/store.js';
import { DsrListPanel } from './reports/DsrListPanel.js';
import { ExpenseRegister } from './reports/ExpenseRegister.js';
import { IncomeRegister } from './reports/IncomeRegister.js';
import { LedgersReport } from './reports/LedgersReport.js';
import { InvoicesPanel } from './reports/InvoicesPanel.js';
import { GstReport } from './reports/gst/GstReport.js';
import { Gstr1Panel } from './reports/Gstr1Panel.js';
import { Gstr3bPanel } from './reports/Gstr3bPanel.js';
import { ReportsNav, type ReportsNavGroup, type ReportsNavItem } from './reports/ReportsNav.js';
import { ProfitLossView } from './reports/ProfitLossView.js';
import { ProfitLossReportView } from './reports/ProfitLossReportView.js';
import { AttendantHandoverReportPanel } from './reports/AttendantHandoverReportPanel.js';
import { PosReconciliationPanel } from './reports/PosReconciliationPanel.js';
import { CashBookReportPanel } from './reports/CashBookReportPanel.js';
import { DayBookReportPanel } from './reports/DayBookReportPanel.js';
import { LedgerReportPanel } from './reports/LedgerReportPanel.js';
import { ShiftCashVariancePanel } from './reports/ShiftCashVariancePanel.js';
import { DecantationReportPanel } from './reports/DecantationReportPanel.js';
import { ProductSalesPanel } from './reports/ProductSalesPanel.js';
import { ProductPurchasesPanel } from './reports/ProductPurchasesPanel.js';
import { StockStatementPanel } from './reports/StockStatementPanel.js';
import { TankVariationPanel } from './reports/TankVariationPanel.js';
import { DebtorsAgeingPanel } from './reports/DebtorsAgeingPanel.js';
import { CreditorsAgeingPanel } from './reports/CreditorsAgeingPanel.js';
import { DailyDebtorsPayablesPanel } from './reports/DailyDebtorsPayablesPanel.js';
import { useAccess } from '../query/hooks.js';
import {
  lockedFeatureLocked,
  lockedFeatureState,
  lockedFeatureVisible,
} from '../access/lockedFeatureState.js';
import { ATTENDANT_REPORT_CAPABILITY, can, resolveBusinessDate } from '@pump/shared';
import { isFeatureEnabled } from '../utils/featureFlags.js';
import { useRunTask } from '../utils/runTask.js';
import { officeSubmitKeys } from '../office-records/submitKeys.js';
import { dailyDssrPreviewQuery, invalidateAfterDssrGenerate } from '../query/hooks.js';

const shiftService = new CloudShiftService();

interface ReportsOverviewProps {
  selectedStation: any | null;
  userRole: 'Owner' | 'Manager' | 'Accountant' | 'Staff';
  /** Leaves Reports for another page (a cash & bank row opens its account on Accounts). */
  onNavigate?: (path: string, intent?: NavIntent) => void;
  /** Current route (`#/reports/...`) so report filters and bookmarks resolve cleanly. */
  route?: string;
  onRouteChange?: RouteNavigate;
}

/**
 * Reports, grouped (#540). The Daily cash book moved to Accounts and Report
 * templates to Station; GST is one report (sales · purchases · income) and
 * Ledgers holds the party ledger and the cash & bank period view.
 */
type ReportsTab =
  | 'daily-dssr'
  | 'product-sales'
  | 'product-purchases'
  | 'stock-statement'
  | 'tank-variation'
  | 'attendant-handovers'
  | 'shift-cash-variance'
  | 'pos-reconciliation'
  | 'cash-book'
  | 'day-book'
  | 'ledger-report'
  | 'decantations'
  | 'pnl'
  | 'ledger'
  | 'debtors-ageing'
  | 'creditors-ageing'
  | 'daily-debtors-payables'
  | 'invoices'
  | 'gst'
  | 'gstr-1'
  | 'gstr-3b'
  | 'expense-register'
  | 'income-register';

export const ReportsOverview: React.FC<ReportsOverviewProps> = ({
  selectedStation,
  userRole,
  onNavigate,
  route,
  onRouteChange,
}) => {
  const qc = useQueryClient();
  const runTask = useRunTask();
  const stationId = selectedStation?.id ?? null;
  const s = selectedStation?.settings || {};
  const clock = { timeZone: s.timezone, dayStartsAt: s.business_day_starts_at };

  const [selectedTab, setSelectedTab] = useState<ReportsTab>('daily-dssr');
  // One decision drives both the tab and its panel, so they cannot disagree.
  const { data: access } = useAccess();
  const attendantReport = lockedFeatureState(access, ATTENDANT_REPORT_CAPABILITY);
  const canViewReports = can(principalFor(userRole), 'reports.view');
  const showProductSales = isFeatureEnabled('reports.wave1') && canViewReports;
  const showGstr1 = isFeatureEnabled('reports.wave7') && canViewReports;
  const showGstr3b =
    isFeatureEnabled('reports.wave7') &&
    canViewReports &&
    can(principalFor(userRole), 'purchases.viewCosts');
  const showProductPurchases =
    isFeatureEnabled('reports.wave7') &&
    canViewReports &&
    can(principalFor(userRole), 'purchases.viewCosts');
  const showStockStatement = isFeatureEnabled('reports.wave2') && canViewReports;
  const showTankVariation = isFeatureEnabled('reports.wave2') && canViewReports;
  const showShiftCashVariance = isFeatureEnabled('reports.wave4') && canViewReports;
  const showPosReconciliation = isFeatureEnabled('reports.wave4') && canViewReports;
  const showCashBook = isFeatureEnabled('reports.wave5') && canViewReports;
  const showDayBook = isFeatureEnabled('reports.wave5') && canViewReports;
  const showLedgerReport = isFeatureEnabled('reports.wave5') && canViewReports;
  const wave6ReportsEnabled = isFeatureEnabled('reports.wave6');
  const canViewProfitLoss = can(principalFor(userRole), 'finance.viewProfitLoss');
  const showExpenseReport = wave6ReportsEnabled && canViewReports;
  const showIncomeReport = wave6ReportsEnabled && canViewReports;
  const showProfitLossReport = wave6ReportsEnabled && canViewProfitLoss;
  const showExpenseRegister = !wave6ReportsEnabled || canViewReports;
  /*
   * Two axes, as the server checks them. The Role must allow it, or the tab
   * would 403 on click. A locked report still shows, with a lock (#605): the
   * panel renders the locked-feature screen — the plan and Contact us for an
   * Owner or Manager, whom to ask for anyone else. `hidden` (access unknown)
   * shows nothing at all.
   */
  const showAttendantReport =
    can(principalFor(userRole), 'reports.attendant') && lockedFeatureVisible(attendantReport);
  const { intent, token: intentToken } = useNavIntentEntry();
  const routeProductSales = !!route && parseProductSalesRoute(route) !== null;
  const routeProductPurchases = !!route && parseProductPurchasesRoute(route) !== null;
  const routeGstr1 = !!route && (route.split('?')[0] ?? '') === GSTR1_ROUTE;
  const routeGstr3b = !!route && (route.split('?')[0] ?? '') === GSTR3B_ROUTE;
  const routeStockStatement = !!route && parseStockStatementRoute(route) !== null;
  const routeTankVariation = !!route && parseTankVariationRoute(route) !== null;
  const routeShiftCashVariance = !!route && parseShiftCashVarianceRoute(route) !== null;
  const routePosReconciliation = !!route && parsePosReconciliationRoute(route) !== null;
  const routeCashBook = !!route && parseCashBookReportRoute(route) !== null;
  const routeExpenseReport = !!route && (route.split('?')[0] ?? '') === EXPENSE_REPORT_ROUTE;
  const routeIncomeReport = !!route && (route.split('?')[0] ?? '') === INCOME_REPORT_ROUTE;
  const routeProfitLossReport = !!route && (route.split('?')[0] ?? '') === PROFIT_LOSS_REPORT_ROUTE;
  const routeLedgerReport = !!route && (route.split('?')[0] ?? '') === LEDGER_REPORT_ROUTE;
  const routeHiddenReport =
    !!route &&
    isReportsSubRoute(route) &&
    !(routeProductSales && showProductSales) &&
    !(routeProductPurchases && showProductPurchases) &&
    !(routeGstr1 && showGstr1) &&
    !(routeGstr3b && showGstr3b) &&
    !(routeStockStatement && showStockStatement) &&
    !(routeTankVariation && showTankVariation) &&
    !(routeShiftCashVariance && showShiftCashVariance) &&
    !(routePosReconciliation && showPosReconciliation) &&
    !(routeCashBook && showCashBook) &&
    !(routeExpenseReport && showExpenseReport) &&
    !(routeIncomeReport && showIncomeReport) &&
    !(routeProfitLossReport && showProfitLossReport) &&
    !(routeLedgerReport && showLedgerReport);
  useEffect(() => {
    if (routeHiddenReport && onRouteChange) {
      onRouteChange(ROUTES.reports, { replace: true });
    }
  }, [routeHiddenReport, onRouteChange]);

  const activeTab: ReportsTab = intent?.openDssrDate
    ? 'daily-dssr'
    : intent?.openReportsTab === 'gst'
      ? 'gst'
      : routeGstr1 && showGstr1
        ? 'gstr-1'
        : routeGstr3b && showGstr3b
          ? 'gstr-3b'
          : routeProductPurchases && showProductPurchases
            ? 'product-purchases'
            : routeProductSales && showProductSales
              ? 'product-sales'
              : routeStockStatement && showStockStatement
                ? 'stock-statement'
                : routeTankVariation && showTankVariation
                  ? 'tank-variation'
                  : routeShiftCashVariance && showShiftCashVariance
                    ? 'shift-cash-variance'
                    : routePosReconciliation && showPosReconciliation
                      ? 'pos-reconciliation'
                      : routeCashBook && showCashBook
                        ? 'cash-book'
                        : routeExpenseReport && showExpenseReport
                          ? 'expense-register'
                          : routeIncomeReport && showIncomeReport
                            ? 'income-register'
                            : routeProfitLossReport && showProfitLossReport
                              ? 'pnl'
                              : routeLedgerReport && showLedgerReport
                                ? 'ledger-report'
                                : (selectedTab === 'product-sales' && !showProductSales) ||
                                    (selectedTab === 'product-purchases' &&
                                      !showProductPurchases) ||
                                    (selectedTab === 'gstr-1' && !showGstr1) ||
                                    (selectedTab === 'gstr-3b' && !showGstr3b) ||
                                    (selectedTab === 'stock-statement' && !showStockStatement) ||
                                    (selectedTab === 'tank-variation' && !showTankVariation) ||
                                    (selectedTab === 'shift-cash-variance' &&
                                      !showShiftCashVariance) ||
                                    (selectedTab === 'pos-reconciliation' &&
                                      !showPosReconciliation) ||
                                    (selectedTab === 'cash-book' && !showCashBook) ||
                                    (selectedTab === 'day-book' && !showDayBook) ||
                                    (selectedTab === 'expense-register' && !showExpenseRegister) ||
                                    (selectedTab === 'income-register' && !showIncomeReport) ||
                                    (selectedTab === 'ledger-report' && !showLedgerReport)
                                  ? 'daily-dssr'
                                  : selectedTab;
  const setActiveTab = (tab: ReportsTab) => {
    clearNavIntent();
    setSelectedTab(tab);
    if (onRouteChange) {
      if (tab === 'gstr-1' && showGstr1) {
        onRouteChange(GSTR1_ROUTE);
      } else if (tab === 'gstr-3b' && showGstr3b) {
        onRouteChange(GSTR3B_ROUTE);
      } else if (tab === 'product-purchases' && showProductPurchases) {
        onRouteChange(PRODUCT_PURCHASES_ROUTE);
      } else if (tab === 'product-sales' && showProductSales) {
        onRouteChange(PRODUCT_SALES_ROUTE);
      } else if (tab === 'stock-statement' && showStockStatement) {
        onRouteChange(STOCK_STATEMENT_ROUTE);
      } else if (tab === 'tank-variation' && showTankVariation) {
        onRouteChange(TANK_VARIATION_ROUTE);
      } else if (tab === 'shift-cash-variance' && showShiftCashVariance) {
        onRouteChange(SHIFT_CASH_VARIANCE_ROUTE);
      } else if (tab === 'pos-reconciliation' && showPosReconciliation) {
        onRouteChange(POS_RECONCILIATION_ROUTE);
      } else if (tab === 'cash-book' && showCashBook) {
        onRouteChange(CASH_BOOK_REPORT_ROUTE);
      } else if (tab === 'expense-register' && showExpenseReport) {
        onRouteChange(EXPENSE_REPORT_ROUTE);
      } else if (tab === 'income-register' && showIncomeReport) {
        onRouteChange(INCOME_REPORT_ROUTE);
      } else if (tab === 'pnl' && showProfitLossReport) {
        onRouteChange(PROFIT_LOSS_REPORT_ROUTE);
      } else if (tab === 'ledger-report' && showLedgerReport) {
        onRouteChange(LEDGER_REPORT_ROUTE);
      } else if (route && isReportsSubRoute(route)) {
        onRouteChange(ROUTES.reports);
      }
    }
  };
  const [activeDailyDssr, setActiveDailyDssr] = useState<any | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    resolveBusinessDate({ timeZone: clock.timeZone, dayStartsAt: clock.dayStartsAt }),
  );
  const [generatingDailyDssr, setGeneratingDailyDssr] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);

  // Deep-link: opening a past business day from the top-bar anchor dropdown.
  // Uses the on-the-fly preview so it works whether or not a snapshot exists.
  // The only consumer that still needs an effect, because it performs I/O — but
  // the tab is derived like everywhere else, and the guard is now the store's
  // token rather than the date string. The old date-keyed ref silently ignored
  // a second navigation to the same day.
  const handledTokenRef = useRef<number | null>(null);
  useEffect(() => {
    const date = intent?.openDssrDate;
    if (!date || !stationId) return;
    if (handledTokenRef.current === intentToken) return;
    handledTokenRef.current = intentToken;
    let cancelled = false;
    let settled = false;
    runTask(
      (async () => {
        try {
          // Through the preview key, so the DSR screen reads the same cache entry.
          const result = await qc.fetchQuery(dailyDssrPreviewQuery(stationId, date));
          if (!cancelled) setActiveDailyDssr(result);
        } catch (err) {
          if (cancelled) return;
          if ((err as { code?: unknown } | null)?.code === 'CONFLICT') {
            // A closed day with no stored report: the DSR screen opens on the
            // day (no figures), reads it again and shows "Report missing" (#579).
            setActiveDailyDssr({ businessDate: date, snapshotData: null });
          } else {
            // Any other failure: select the day so the operator can generate it.
            setSelectedDate(date);
          }
        } finally {
          // Cancelled: the operator moved on (another report, another deep
          // link) while this loaded — committing the DSSR tab would snap them
          // back. Whoever cancelled owns the tab and the intent now.
          if (!cancelled) {
            // Commit the tab before dropping the intent that derived it, or a
            // Reports page already on another report snaps back to it.
            setSelectedTab('daily-dssr');
            clearNavIntent();
          }
          settled = true;
        }
      })(),
      'Could not open the report for that day.',
    );
    return () => {
      cancelled = true;
      // Re-run (StrictMode, a new runTask) while still loading: let the next
      // effect pick the same intent up instead of leaving it pending forever.
      if (!settled) handledTokenRef.current = null;
    };
  }, [intent?.openDssrDate, intentToken, stationId, runTask, qc]);

  // One Idempotency-Key per logical Generate of a day, from the shared office
  // submit keys (scope + station and date), as the DSR screen sends (#579): kept
  // while the outcome is unknown, so a retry cannot freeze the day twice.
  const handleGenerateDailyDssr = async () => {
    if (!selectedStation || !selectedDate) return;
    const stationKey = selectedStation.id as string;
    const keys = officeSubmitKeys.session('dssr:generate');
    const idempotencyKey = keys.next(
      JSON.stringify({ stationId: stationKey, businessDate: selectedDate }),
    );
    try {
      setGeneratingDailyDssr(true);
      setGenerateError(null);
      const result = await shiftService.generateDailyDssr(stationKey, selectedDate, {
        idempotencyKey,
      });
      keys.settle();
      // The response is the DSR: open it now; the list catches up in the background.
      setActiveDailyDssr(result);
      invalidateAfterDssrGenerate(qc, stationKey, selectedDate, result);
    } catch (err: any) {
      keys.settle(err);
      setGenerateError(err.message || 'Failed to generate the DSR');
    } finally {
      setGeneratingDailyDssr(false);
    }
  };

  const navGroups: ReportsNavGroup<ReportsTab>[] = [
    {
      heading: 'Sales',
      items: [
        { id: 'daily-dssr', label: DSR_LABEL, concept: 'dssr' },
        ...(showProductSales
          ? [
              {
                id: 'product-sales',
                label: 'Product-wise sales',
                concept: 'product-sales',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(showProductPurchases
          ? [
              {
                id: 'product-purchases',
                label: 'Product-wise purchases',
                concept: 'purchases',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(showAttendantReport
          ? [
              {
                id: 'attendant-handovers',
                label: 'Attendant handovers',
                concept: 'attendant-handovers',
                locked: lockedFeatureLocked(attendantReport),
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(showShiftCashVariance
          ? [
              {
                id: 'shift-cash-variance',
                label: 'Shift cash variance',
                concept: 'attendant-handovers',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(showPosReconciliation
          ? [
              {
                id: 'pos-reconciliation',
                label: 'POS reconciliation',
                concept: 'payment-terminals',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(can(principalFor(userRole), 'reports.view')
          ? [
              {
                id: 'decantations',
                label: 'Decantations',
                concept: 'decantations',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
      ],
    },
    {
      heading: 'Stock & inventory',
      items: [
        ...(showStockStatement
          ? [
              {
                id: 'stock-statement',
                label: 'Stock statement',
                concept: 'product-stock',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(showTankVariation
          ? [
              {
                id: 'tank-variation',
                label: 'Tank variation',
                concept: 'tank-variation',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
      ],
    },
    {
      heading: 'Finance',
      items: [
        ...(showCashBook
          ? [
              {
                id: 'cash-book',
                label: 'Cash Book',
                concept: 'daily-cash-book',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(showDayBook
          ? [
              {
                id: 'day-book',
                label: 'Day Book',
                concept: 'day-book',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(showLedgerReport
          ? [
              {
                id: 'ledger-report',
                label: 'Ledger Report',
                concept: 'ledgers',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(can(principalFor(userRole), 'finance.viewProfitLoss')
          ? [
              {
                id: 'pnl',
                label: 'Profit & loss',
                concept: 'profit-loss',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        { id: 'ledger', label: 'Ledgers', concept: 'ledgers' },
        ...(isFeatureEnabled('reports.wave3')
          ? [
              {
                id: 'debtors-ageing',
                label: 'Sundry debtors',
                concept: 'ledgers',
              } satisfies ReportsNavItem<ReportsTab>,
              {
                id: 'creditors-ageing',
                label: 'Sundry creditors',
                concept: 'ledgers',
              } satisfies ReportsNavItem<ReportsTab>,
              ...(can(principalFor(userRole), 'accounts.manage')
                ? [
                    {
                      id: 'daily-debtors-payables',
                      label: 'Debtors & payables',
                      concept: 'ledgers',
                    } satisfies ReportsNavItem<ReportsTab>,
                  ]
                : []),
            ]
          : []),
        { id: 'invoices', label: 'Invoices', concept: 'invoices' },
      ],
    },
    {
      heading: 'Tax & registers',
      items: [
        { id: 'gst', label: 'GST', concept: 'gst' },
        ...(showGstr1
          ? [
              {
                id: 'gstr-1',
                label: 'GSTR-1',
                concept: 'gst',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(showGstr3b
          ? [
              {
                id: 'gstr-3b',
                label: 'GSTR-3B',
                concept: 'gst',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(showExpenseRegister
          ? [
              {
                id: 'expense-register',
                label: showExpenseReport ? 'Expense Report' : 'Expense register',
                concept: 'expense-register',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(showIncomeReport
          ? [
              {
                id: 'income-register',
                label: 'Income Report',
                concept: 'income',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
      ],
    },
  ];

  if (!selectedStation) {
    return (
      <p className="m-0 p-6 text-[13px] text-ink-muted">Select a station to see its reports.</p>
    );
  }

  if (activeDailyDssr) {
    return (
      <div className="animate-fade-in">
        <DailyDssrView
          dailyDssr={activeDailyDssr}
          station={selectedStation}
          userRole={userRole}
          onBack={() => setActiveDailyDssr(null)}
        />
      </div>
    );
  }

  return (
    <PageFrame
      route={ROUTES.reports}
      subtitle="Daily sales summaries, profit & loss, ledgers, and tax registers."
    >
      <div className="grid grid-cols-[200px_minmax(0,1fr)] gap-4">
        <ReportsNav groups={navGroups} activeId={activeTab} onChange={setActiveTab} />
        <div className="min-w-0">
          {activeTab === 'daily-dssr' && (
            <DsrListPanel
              stationId={stationId}
              clock={clock}
              enabled={activeTab === 'daily-dssr'}
              generateDate={selectedDate}
              onGenerateDateChange={setSelectedDate}
              generating={generatingDailyDssr}
              generateError={generateError}
              onGenerate={
                can(principalFor(userRole), 'reports.export')
                  ? () => void handleGenerateDailyDssr()
                  : undefined
              }
              onOpen={setActiveDailyDssr}
            />
          )}

          {activeTab === 'ledger' && (
            <LedgersReport selectedStation={selectedStation} onNavigate={onNavigate} />
          )}

          {activeTab === 'debtors-ageing' && isFeatureEnabled('reports.wave3') && (
            <DebtorsAgeingPanel station={selectedStation} />
          )}

          {activeTab === 'creditors-ageing' && isFeatureEnabled('reports.wave3') && (
            <CreditorsAgeingPanel station={selectedStation} />
          )}

          {activeTab === 'daily-debtors-payables' &&
            isFeatureEnabled('reports.wave3') &&
            can(principalFor(userRole), 'accounts.manage') && (
              <DailyDebtorsPayablesPanel station={selectedStation} clock={clock} />
            )}

          {activeTab === 'pnl' &&
            canViewProfitLoss &&
            (showProfitLossReport ? (
              <ProfitLossReportView selectedStation={selectedStation} />
            ) : (
              <ProfitLossView selectedStation={selectedStation} />
            ))}

          {activeTab === 'invoices' && (
            <InvoicesPanel selectedStation={selectedStation} userRole={userRole} />
          )}

          {activeTab === 'gstr-1' && showGstr1 && <Gstr1Panel selectedStation={selectedStation} />}

          {activeTab === 'gstr-3b' && showGstr3b && (
            <Gstr3bPanel selectedStation={selectedStation} />
          )}

          {activeTab === 'gst' && (
            <GstReport
              selectedStation={selectedStation}
              canViewPurchases={can(principalFor(userRole), 'purchases.viewCosts')}
              initialView={intent?.openReportsTab === 'gst' ? intent.openGstView : undefined}
              onViewChange={() => {
                // Commit the durable half (we are on GST) before clearing the
                // deep link that derived it — clearing alone falls back to DSSR.
                setSelectedTab('gst');
                clearNavIntent();
              }}
            />
          )}

          {activeTab === 'expense-register' && showExpenseRegister && (
            <ExpenseRegister selectedStation={selectedStation} canViewReports={canViewReports} />
          )}

          {activeTab === 'income-register' && showIncomeReport && (
            <IncomeRegister selectedStation={selectedStation} canViewReports={canViewReports} />
          )}

          {activeTab === 'attendant-handovers' && showAttendantReport && (
            <AttendantHandoverReportPanel selectedStation={selectedStation} />
          )}

          {activeTab === 'shift-cash-variance' && showShiftCashVariance && (
            <ShiftCashVariancePanel
              selectedStation={selectedStation}
              route={route}
              onRouteChange={onRouteChange}
            />
          )}

          {activeTab === 'pos-reconciliation' && showPosReconciliation && (
            <PosReconciliationPanel
              selectedStation={selectedStation}
              route={route}
              onRouteChange={onRouteChange}
            />
          )}
          {activeTab === 'cash-book' && showCashBook && (
            <CashBookReportPanel
              selectedStation={selectedStation}
              route={route}
              onRouteChange={onRouteChange}
            />
          )}
          {activeTab === 'day-book' && showDayBook && (
            <DayBookReportPanel selectedStation={selectedStation} />
          )}
          {activeTab === 'ledger-report' && showLedgerReport && (
            <LedgerReportPanel selectedStation={selectedStation} />
          )}

          {activeTab === 'decantations' && can(principalFor(userRole), 'reports.view') && (
            <DecantationReportPanel selectedStation={selectedStation} />
          )}

          {activeTab === 'product-purchases' && showProductPurchases && (
            <ProductPurchasesPanel
              selectedStation={selectedStation}
              route={route}
              onRouteChange={onRouteChange}
            />
          )}
          {activeTab === 'product-sales' && showProductSales && (
            <ProductSalesPanel
              selectedStation={selectedStation}
              route={route}
              onRouteChange={onRouteChange}
            />
          )}

          {activeTab === 'stock-statement' && showStockStatement && (
            <StockStatementPanel
              selectedStation={selectedStation}
              route={route}
              onRouteChange={onRouteChange}
            />
          )}
          {activeTab === 'tank-variation' && showTankVariation && (
            <TankVariationPanel
              selectedStation={selectedStation}
              route={route}
              onRouteChange={onRouteChange}
            />
          )}
        </div>
      </div>
    </PageFrame>
  );
};
