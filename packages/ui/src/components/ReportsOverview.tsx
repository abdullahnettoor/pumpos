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
import { DsrListPanel } from './reports/DsrListPanel.js';
import { ExpenseRegister } from './reports/ExpenseRegister.js';
import { IncomeRegister } from './reports/IncomeRegister.js';
import { InvoicesPanel } from './reports/InvoicesPanel.js';
import { Gstr1Panel } from './reports/Gstr1Panel.js';
import { Gstr3bPanel } from './reports/Gstr3bPanel.js';
import { ReportsNav, type ReportsNavGroup, type ReportsNavItem } from './reports/ReportsNav.js';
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
import { can, resolveBusinessDate } from '@pump/shared';
import { useRunTask } from '../utils/runTask.js';
import { officeSubmitKeys } from '../office-records/submitKeys.js';
import { dailyDssrPreviewQuery, invalidateAfterDssrGenerate } from '../query/hooks.js';

const shiftService = new CloudShiftService();

interface ReportsOverviewProps {
  selectedStation: any | null;
  userRole: 'Owner' | 'Manager' | 'Accountant' | 'Staff';
  /** Current route (`#/reports/...`) so report filters and bookmarks resolve cleanly. */
  route?: string;
  onRouteChange?: RouteNavigate;
}

/**
 * Reports, grouped (#540). The Daily cash book moved to Accounts and Report
 * templates to Station.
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
  | 'debtors-ageing'
  | 'creditors-ageing'
  | 'daily-debtors-payables'
  | 'invoices'
  | 'gstr-1'
  | 'gstr-3b'
  | 'expense-register'
  | 'income-register';

export const ReportsOverview: React.FC<ReportsOverviewProps> = ({
  selectedStation,
  userRole,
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
  const canViewReports = can(principalFor(userRole), 'reports.view');
  const canViewCostReports = canViewReports && can(principalFor(userRole), 'purchases.viewCosts');
  const canViewProfitLoss = can(principalFor(userRole), 'finance.viewProfitLoss');
  const canViewAttendantReport = can(principalFor(userRole), 'reports.attendant');
  const canManageAccounts = can(principalFor(userRole), 'accounts.manage');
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
    !(routeProductSales && canViewReports) &&
    !(routeProductPurchases && canViewCostReports) &&
    !(routeGstr1 && canViewReports) &&
    !(routeGstr3b && canViewCostReports) &&
    !(routeStockStatement && canViewReports) &&
    !(routeTankVariation && canViewReports) &&
    !(routeShiftCashVariance && canViewReports) &&
    !(routePosReconciliation && canViewReports) &&
    !(routeCashBook && canViewReports) &&
    !(routeExpenseReport && canViewReports) &&
    !(routeIncomeReport && canViewReports) &&
    !(routeProfitLossReport && canViewProfitLoss) &&
    !(routeLedgerReport && canViewReports);
  useEffect(() => {
    if (routeHiddenReport && onRouteChange) {
      onRouteChange(ROUTES.reports, { replace: true });
    }
  }, [routeHiddenReport, onRouteChange]);

  const activeTab: ReportsTab = intent?.openDssrDate
    ? 'daily-dssr'
    : routeGstr1 && canViewReports
      ? 'gstr-1'
      : routeGstr3b && canViewCostReports
        ? 'gstr-3b'
        : routeProductPurchases && canViewCostReports
          ? 'product-purchases'
          : routeProductSales && canViewReports
            ? 'product-sales'
            : routeStockStatement && canViewReports
              ? 'stock-statement'
              : routeTankVariation && canViewReports
                ? 'tank-variation'
                : routeShiftCashVariance && canViewReports
                  ? 'shift-cash-variance'
                  : routePosReconciliation && canViewReports
                    ? 'pos-reconciliation'
                    : routeCashBook && canViewReports
                      ? 'cash-book'
                      : routeExpenseReport && canViewReports
                        ? 'expense-register'
                        : routeIncomeReport && canViewReports
                          ? 'income-register'
                          : routeProfitLossReport && canViewProfitLoss
                            ? 'pnl'
                            : routeLedgerReport && canViewReports
                              ? 'ledger-report'
                              : (!canViewReports &&
                                    (selectedTab === 'product-sales' ||
                                      selectedTab === 'gstr-1' ||
                                      selectedTab === 'stock-statement' ||
                                      selectedTab === 'tank-variation' ||
                                      selectedTab === 'shift-cash-variance' ||
                                      selectedTab === 'pos-reconciliation' ||
                                      selectedTab === 'decantations' ||
                                      selectedTab === 'cash-book' ||
                                      selectedTab === 'day-book' ||
                                      selectedTab === 'expense-register' ||
                                      selectedTab === 'income-register' ||
                                      selectedTab === 'ledger-report')) ||
                                  (!canViewCostReports &&
                                    (selectedTab === 'product-purchases' ||
                                      selectedTab === 'gstr-3b')) ||
                                  (!canViewProfitLoss && selectedTab === 'pnl') ||
                                  (!canViewAttendantReport &&
                                    selectedTab === 'attendant-handovers') ||
                                  (!canManageAccounts && selectedTab === 'daily-debtors-payables')
                                ? 'daily-dssr'
                                : selectedTab;
  const setActiveTab = (tab: ReportsTab) => {
    clearNavIntent();
    setSelectedTab(tab);
    if (onRouteChange) {
      if (tab === 'gstr-1' && canViewReports) {
        onRouteChange(GSTR1_ROUTE);
      } else if (tab === 'gstr-3b' && canViewCostReports) {
        onRouteChange(GSTR3B_ROUTE);
      } else if (tab === 'product-purchases' && canViewCostReports) {
        onRouteChange(PRODUCT_PURCHASES_ROUTE);
      } else if (tab === 'product-sales' && canViewReports) {
        onRouteChange(PRODUCT_SALES_ROUTE);
      } else if (tab === 'stock-statement' && canViewReports) {
        onRouteChange(STOCK_STATEMENT_ROUTE);
      } else if (tab === 'tank-variation' && canViewReports) {
        onRouteChange(TANK_VARIATION_ROUTE);
      } else if (tab === 'shift-cash-variance' && canViewReports) {
        onRouteChange(SHIFT_CASH_VARIANCE_ROUTE);
      } else if (tab === 'pos-reconciliation' && canViewReports) {
        onRouteChange(POS_RECONCILIATION_ROUTE);
      } else if (tab === 'cash-book' && canViewReports) {
        onRouteChange(CASH_BOOK_REPORT_ROUTE);
      } else if (tab === 'expense-register' && canViewReports) {
        onRouteChange(EXPENSE_REPORT_ROUTE);
      } else if (tab === 'income-register' && canViewReports) {
        onRouteChange(INCOME_REPORT_ROUTE);
      } else if (tab === 'pnl' && canViewProfitLoss) {
        onRouteChange(PROFIT_LOSS_REPORT_ROUTE);
      } else if (tab === 'ledger-report' && canViewReports) {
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
        ...(canViewReports
          ? [
              {
                id: 'product-sales',
                label: 'Product-wise sales',
                concept: 'product-sales',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(canViewCostReports
          ? [
              {
                id: 'product-purchases',
                label: 'Product-wise purchases',
                concept: 'purchases',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(canViewAttendantReport
          ? [
              {
                id: 'attendant-handovers',
                label: 'Attendant handovers',
                concept: 'attendant-handovers',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(canViewReports
          ? [
              {
                id: 'shift-cash-variance',
                label: 'Shift cash variance',
                concept: 'attendant-handovers',
              } satisfies ReportsNavItem<ReportsTab>,
              {
                id: 'pos-reconciliation',
                label: 'POS reconciliation',
                concept: 'payment-terminals',
              } satisfies ReportsNavItem<ReportsTab>,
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
      items: canViewReports
        ? [
            {
              id: 'stock-statement',
              label: 'Stock statement',
              concept: 'product-stock',
            } satisfies ReportsNavItem<ReportsTab>,
            {
              id: 'tank-variation',
              label: 'Tank variation',
              concept: 'tank-variation',
            } satisfies ReportsNavItem<ReportsTab>,
          ]
        : [],
    },
    {
      heading: 'Finance',
      items: [
        ...(canViewReports
          ? [
              {
                id: 'cash-book',
                label: 'Cash Book',
                concept: 'daily-cash-book',
              } satisfies ReportsNavItem<ReportsTab>,
              {
                id: 'day-book',
                label: 'Day Book',
                concept: 'day-book',
              } satisfies ReportsNavItem<ReportsTab>,
              {
                id: 'ledger-report',
                label: 'Ledgers',
                concept: 'ledgers',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(canViewProfitLoss
          ? [
              {
                id: 'pnl',
                label: 'Profit & loss',
                concept: 'profit-loss',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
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
        ...(canManageAccounts
          ? [
              {
                id: 'daily-debtors-payables',
                label: 'Debtors & payables',
                concept: 'ledgers',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        { id: 'invoices', label: 'Invoices', concept: 'invoices' },
      ],
    },
    {
      heading: 'Tax & registers',
      items: [
        ...(canViewReports
          ? [
              {
                id: 'gstr-1',
                label: 'GSTR-1',
                concept: 'gst',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(canViewCostReports
          ? [
              {
                id: 'gstr-3b',
                label: 'GSTR-3B',
                concept: 'gst',
              } satisfies ReportsNavItem<ReportsTab>,
            ]
          : []),
        ...(canViewReports
          ? [
              {
                id: 'expense-register',
                label: 'Expense Report',
                concept: 'expense-register',
              } satisfies ReportsNavItem<ReportsTab>,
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

          {activeTab === 'debtors-ageing' && <DebtorsAgeingPanel station={selectedStation} />}

          {activeTab === 'creditors-ageing' && <CreditorsAgeingPanel station={selectedStation} />}

          {activeTab === 'daily-debtors-payables' && canManageAccounts && (
            <DailyDebtorsPayablesPanel station={selectedStation} clock={clock} />
          )}

          {activeTab === 'pnl' && canViewProfitLoss && (
            <ProfitLossReportView selectedStation={selectedStation} />
          )}

          {activeTab === 'invoices' && (
            <InvoicesPanel selectedStation={selectedStation} userRole={userRole} />
          )}

          {activeTab === 'gstr-1' && canViewReports && (
            <Gstr1Panel selectedStation={selectedStation} />
          )}

          {activeTab === 'gstr-3b' && canViewCostReports && (
            <Gstr3bPanel selectedStation={selectedStation} />
          )}

          {activeTab === 'expense-register' && canViewReports && (
            <ExpenseRegister selectedStation={selectedStation} canViewReports={canViewReports} />
          )}

          {activeTab === 'income-register' && canViewReports && (
            <IncomeRegister selectedStation={selectedStation} canViewReports={canViewReports} />
          )}

          {activeTab === 'attendant-handovers' && canViewAttendantReport && (
            <AttendantHandoverReportPanel selectedStation={selectedStation} />
          )}

          {activeTab === 'shift-cash-variance' && canViewReports && (
            <ShiftCashVariancePanel
              selectedStation={selectedStation}
              route={route}
              onRouteChange={onRouteChange}
            />
          )}

          {activeTab === 'pos-reconciliation' && canViewReports && (
            <PosReconciliationPanel
              selectedStation={selectedStation}
              route={route}
              onRouteChange={onRouteChange}
            />
          )}
          {activeTab === 'cash-book' && canViewReports && (
            <CashBookReportPanel
              selectedStation={selectedStation}
              route={route}
              onRouteChange={onRouteChange}
            />
          )}
          {activeTab === 'day-book' && canViewReports && (
            <DayBookReportPanel selectedStation={selectedStation} />
          )}
          {activeTab === 'ledger-report' && canViewReports && (
            <LedgerReportPanel selectedStation={selectedStation} />
          )}

          {activeTab === 'decantations' && canViewReports && (
            <DecantationReportPanel selectedStation={selectedStation} />
          )}

          {activeTab === 'product-purchases' && canViewCostReports && (
            <ProductPurchasesPanel
              selectedStation={selectedStation}
              route={route}
              onRouteChange={onRouteChange}
            />
          )}
          {activeTab === 'product-sales' && canViewReports && (
            <ProductSalesPanel
              selectedStation={selectedStation}
              route={route}
              onRouteChange={onRouteChange}
            />
          )}

          {activeTab === 'stock-statement' && canViewReports && (
            <StockStatementPanel
              selectedStation={selectedStation}
              route={route}
              onRouteChange={onRouteChange}
            />
          )}
          {activeTab === 'tank-variation' && canViewReports && (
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
