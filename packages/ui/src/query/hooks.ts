import { useMemo } from 'react';
import {
  useQueryClient,
  useQuery,
  useInfiniteQuery,
  useMutation,
  useQueries,
  type QueryClient,
  type UseQueryOptions,
} from '@tanstack/react-query';
import {
  CloudShiftService,
  CloudTransactionService,
  CloudProductService,
  CloudTankService,
  CloudStationService,
  CloudDispenserService,
  CloudNozzleService,
  CloudUserAssignmentService,
  CloudShiftTemplateService,
  CloudPricingService,
  CloudOrganizationService,
  CloudEventsService,
  CloudFinanceService,
  CloudPaymentTerminalService,
  CloudAccessService,
  CloudDesktopDownloadsService,
  type DecantationDayCloseWarnings,
} from '../services/cloud.js';
import {
  resolveTankLevelSettings,
  type CopyShiftPlansBody,
  type CreateShiftPlanBody,
  type ProfitLossStatementReport,
  type RoleChangePreview,
  type TankLevelSettings,
  type UpdateShiftPlanBody,
  type UserPermissionsView,
  type UserUpcomingPlan,
} from '@pump/shared';
import { patchQueryData } from './patches/applyPatch.js';
import {
  withCancelledActiveShift,
  withUpdatedOpenShiftSetup,
  withUpdatedShiftSetupResources,
  type ShiftStatusSlice,
} from './patches/shiftStatus.js';
import { flashRows } from '../utils/rowFlash.js';
import {
  withRecordedCurrentPrice,
  withRecordedPriceInHistory,
  type FuelPriceHistoryRow,
  type RecordedFuelPrice,
} from './patches/fuelPrices.js';
import {
  billedSaleRow,
  handoverProductSaleRow,
  withBilledSale,
  withHandoverProductSale,
  withoutSale,
  type SaleAnswer,
  type SaleLabels,
} from './patches/productSales.js';
import type {
  DensityTodaySummary,
  ShiftTemplate,
  DensityReadingWithContext,
  SaveDecantationBody,
  RecordDensityReadingPayload,
} from '@pump/shared';
import type {
  ArchiveShiftPlanResponse,
  BusinessDayStatusResponse,
  CancelShiftPayload,
  CancelShiftResult,
  CopyShiftPlansResponse,
  DailyCashBook,
  DashboardSummary,
  FuelPrice,
  FundingAccount,
  FinancialAccountRow,
  ShiftPlanMutationResponse,
  ShiftPlansListResponse,
  SupplierPaymentRow,
  UpdateOpenShiftSetupPayload,
  UpdateOpenShiftSetupResult,
  UpNextShiftPlansResponse,
} from '../services/cloud.js';
import type {
  AccessDocument,
  DesktopDownloads,
  AttendantHandoverReport,
  PosReconciliationFilters,
  PosReconciliationReport,
  ShiftCashVarianceFilters,
  ShiftCashVarianceReport,
  AttendantReportFilters,
  DecantationReport,
  DecantationReportFilters,
  ProductSalesQuery,
  ProductSalesReport,
  BusinessDayList,
  InsightsAttendantVariance,
  InsightsCreditHealth,
  InsightsExpenses,
  InsightsMargin,
  InsightsRangeDays,
  InsightsRangeFilter,
  SalesInsightsDays,
  InsightsSales,
  CustomerReceivableSummary,
  PayablesSummary,
  RangedPartyLedger,
  ReceivablesSummary,
  SupplierPayableSummary,
  InsightsStockLoss,
  DecantationView,
  OrganizationPayload,
  DebtorsAgeingReport,
  CreditorsAgeingReport,
  DailyDebtorsPayablesReport,
  CashBookReport,
  CashBookReportFilters,
  DayBookReport,
  DayBookReportFilters,
  ExpenseReport,
  ExpenseReportQuery,
  Gstr1ReportQuery,
  Gstr3bReport,
  Gstr3bReportQuery,
  ProductPurchasesReport,
  ProductPurchasesReportQuery,
  IncomeReport,
  IncomeReportQuery,
  LedgerReportData,
  LedgerType,
} from '@pump/shared';

/**
 * Centralised query hooks. These replace the hand-rolled
 * useState+useEffect+fetch loops that were duplicated across every screen.
 * One cache, one source of truth — e.g. the shift status (previously refetched
 * independently by Dashboard, Expenses, Purchases and Customers) is now a single
 * cached entry keyed by station.
 */

const shiftService = new CloudShiftService();
const txService = new CloudTransactionService();
const productSvc = new CloudProductService();
const tankSvc = new CloudTankService();
const stationSvc = new CloudStationService();
const dispenserSvc = new CloudDispenserService();
const nozzleSvc = new CloudNozzleService();
const userSvc = new CloudUserAssignmentService();
const templateSvc = new CloudShiftTemplateService();
const pricingSvc = new CloudPricingService();
const orgSvc = new CloudOrganizationService();
const eventsSvc = new CloudEventsService();
const financeSvc = new CloudFinanceService();
const terminalSvc = new CloudPaymentTerminalService();
const accessSvc = new CloudAccessService();
const desktopDownloadsSvc = new CloudDesktopDownloadsService();

export const queryKeys = {
  densityReadings: (
    stationId: string,
    productId = '',
    from = '',
    to = '',
    kind = '',
    limit = 500,
  ) => ['density-readings', stationId, productId, from, to, kind, limit] as const,
  densityReadingsPrefix: (stationId: string) => ['density-readings', stationId] as const,
  densityToday: (stationId: string, businessDate = '') =>
    ['density-today', stationId, businessDate] as const,
  densityTodayPrefix: (stationId: string) => ['density-today', stationId] as const,

  shiftStatus: (stationId: string, lite = false) => ['shift-status', stationId, lite] as const,
  // Prefix keys for station-wide invalidation (TanStack matches by prefix).
  shiftStatusPrefix: (stationId: string) => ['shift-status', stationId] as const,
  dssrPreviewPrefix: (stationId: string) => ['dssr-preview', stationId] as const,
  activityGroupsPrefix: (stationId: string) => ['activity-groups', stationId] as const,
  businessDayStatus: (stationId: string, businessDate = '') =>
    ['business-day-status', stationId, businessDate] as const,
  businessDayStatusPrefix: (stationId: string) => ['business-day-status', stationId] as const,
  myAssignment: () => ['my-assignment'] as const,
  shiftSummaries: (stationId: string) => ['shift-summaries', stationId] as const,
  // Both sit under the 'shift-summaries' prefix, so useInvalidateOperational refreshes them.
  shiftSummaryHistory: (stationId: string) => ['shift-summaries', 'history', stationId] as const,
  shiftSummary: (shiftId: string) => ['shift-summaries', 'one', shiftId] as const,
  shiftPlansPrefix: () => ['shift-plans'] as const,
  shiftPlans: (stationId: string, from: string, to: string) =>
    ['shift-plans', stationId, from, to] as const,
  upNextShiftPlansPrefix: () => ['shift-plans-up-next'] as const,
  upNextShiftPlans: (stationId: string) => ['shift-plans-up-next', stationId] as const,
  myUpcomingPlans: () => ['my-upcoming-plans'] as const,
  dashboardSummary: (stationId: string) => ['dashboard-summary', stationId] as const,
  shiftTransactions: (shiftId: string) => ['shift-transactions', shiftId] as const,
  merchandiseHandovers: (shiftId: string) => ['merchandise-handovers', shiftId] as const,
  merchandiseSales: (shiftId: string) => ['merchandise-sales', shiftId] as const,
  expenses: () => ['expenses'] as const,
  income: (stationId = '', from = '', to = '') => ['income', stationId, from, to] as const,
  /** Every cached Income list, whatever station and range. */
  incomeAll: () => ['income'] as const,
  /** Every cached Income range of a station. */
  incomePrefix: (stationId: string) => ['income', stationId] as const,
  purchases: (stationId?: string) =>
    stationId ? (['purchases', stationId] as const) : (['purchases'] as const),
  purchaseItems: (purchaseId: string) => ['purchase-items', purchaseId] as const,
  supplierPayments: (stationId: string, from = '', to = '') =>
    ['supplier-payments', stationId, from, to] as const,
  /** Every cached Supplier payments range of a station. */
  supplierPaymentsPrefix: (stationId: string) => ['supplier-payments', stationId] as const,
  decantations: (stationId: string, status = '') => ['decantations', stationId, status] as const,
  collections: () => ['collections'] as const,
  creditSales: () => ['credit-sales'] as const,
  vehicles: (activeOnly = false) => ['vehicles', activeOnly] as const,
  /** Every cached vehicle list (active-only and full). */
  vehiclesPrefix: () => ['vehicles'] as const,
  customers: (activeOnly = true) => ['customers', activeOnly] as const,
  /** The Organization's suppliers (pickers, search); also the prefix of `stationSuppliers`. */
  suppliers: (activeOnly = true) => ['suppliers', activeOnly] as const,
  /** One Station's suppliers, balanced on its own ledger (#575). */
  stationSuppliers: (stationId: string, activeOnly = true) =>
    ['suppliers', activeOnly, stationId] as const,
  customerLedger: (customerId: string) => ['customer-ledger', customerId] as const,
  /** Every cached all-time ledger of one supplier, any Station (prefix of `supplierLedger`). */
  supplierLedgers: (supplierId: string) => ['supplier-ledger', supplierId] as const,
  /** One supplier's all-time ledger at one Station (#575). */
  supplierLedger: (supplierId: string, stationId: string) =>
    ['supplier-ledger', supplierId, stationId] as const,
  /** Every cached statement window of one customer (prefix of `customerStatement`). */
  customerStatements: (customerId: string) => ['customer-statement', customerId] as const,
  customerStatement: (customerId: string, from: string, to: string) =>
    ['customer-statement', customerId, from, to] as const,
  /** Every cached statement window of one supplier, any Station (prefix of `supplierStatement`). */
  supplierStatements: (supplierId: string) => ['supplier-statement', supplierId] as const,
  /** One supplier's statement window at one Station (#575: each pump has its own account). */
  supplierStatement: (supplierId: string, from: string, to: string, stationId: string) =>
    ['supplier-statement', supplierId, from, to, stationId] as const,
  payables: (stationId: string) => ['payables', stationId] as const,
  supplierPayable: (stationId: string, supplierId: string) =>
    ['payables', stationId, supplierId] as const,
  receivables: (stationId: string) => ['receivables', stationId] as const,
  customerReceivable: (stationId: string, customerId: string) =>
    ['receivables', stationId, customerId] as const,
  inventoryStatus: (stationId: string) => ['inventory-status', stationId] as const,
  /** Prefix of every Decantation list (invalidated as one by operational writes). */
  decantationsPrefix: (stationId: string) => ['decantations', stationId] as const,
  linkablePurchases: (stationId: string, productId: string) =>
    ['linkable-purchases', stationId, productId] as const,
  decantationDayCloseWarnings: (stationId: string, businessDayId: string) =>
    ['decantation-day-close-warnings', stationId, businessDayId] as const,
  inventoryItems: (stationId: string) => ['inventory-items', stationId] as const,
  inventoryMovements: (stationId: string) => ['inventory-movements', stationId] as const,
  inventoryVariances: (stationId: string) => ['inventory-variances', stationId] as const,
  inventoryDailyDips: (stationId: string, date?: string) =>
    ['inventory-daily-dips', stationId, date ?? 'today'] as const,
  /** Every stored DSR (`dssr`): what a new DSR invalidates. */
  dssrPrefix: () => ['dssr'] as const,
  dssr: (stationId: string, date: string) => ['dssr', stationId, date] as const,
  dssrPreview: (stationId: string, date: string) => ['dssr-preview', stationId, date] as const,
  businessDayList: (stationId: string) => ['business-day-list', stationId] as const,
  /** Every `dssrRange` window: what a new DSR invalidates. */
  dssrRangePrefix: () => ['dssr-range'] as const,
  dssrRange: (stationId: string, from: string, to: string) =>
    ['dssr-range', stationId, from, to] as const,
  attendantHandoverReport: (
    stationId: string,
    from: string,
    to: string,
    filters?: { attendantId?: string; duId?: string; nonZeroOnly?: boolean },
  ) =>
    [
      'attendant-handover-report',
      stationId,
      from,
      to,
      filters?.attendantId ?? '',
      filters?.duId ?? '',
      filters?.nonZeroOnly ?? false,
    ] as const,
  shiftCashVarianceReport: (
    stationId: string,
    from: string,
    to: string,
    filters?: ShiftCashVarianceFilters,
  ) =>
    [
      'shift-cash-variance-report',
      stationId,
      from,
      to,
      filters?.shiftId ?? '',
      filters?.attendantId ?? '',
      filters?.duId ?? '',
      filters?.varianceOnly ?? false,
    ] as const,
  posReconciliationReport: (
    stationId: string,
    from: string,
    to: string,
    filters?: PosReconciliationFilters,
  ) =>
    [
      'pos-reconciliation-report',
      stationId,
      from,
      to,
      filters?.settledTo ?? '',
      filters?.mode ?? '',
      filters?.terminalId ?? '',
    ] as const,
  cashBookReport: (stationId: string, from: string, to: string, filters?: CashBookReportFilters) =>
    [
      'cash-book-report',
      stationId,
      from,
      to,
      filters?.accountId ?? '',
      filters?.entryType ?? '',
      filters?.voucherType ?? '',
    ] as const,
  cashBookReportPrefix: () => ['cash-book-report'] as const,
  dayBookReport: (stationId: string, date: string, filters?: DayBookReportFilters) =>
    [
      'day-book-report',
      stationId,
      date,
      filters?.voucherType ?? '',
      filters?.party ?? '',
      filters?.accountId ?? '',
      filters?.accountName ?? '',
    ] as const,
  dayBookReportPrefix: () => ['day-book-report'] as const,
  ledgerReport: (
    stationId: string,
    ledgerType: LedgerType,
    ledgerId: string,
    from: string,
    to: string,
  ) => ['ledger-report', stationId, ledgerType, ledgerId, from, to] as const,
  ledgerReportPrefix: () => ['ledger-report'] as const,
  decantationReport: (stationId: string, from: string, to: string) =>
    ['decantation-report', stationId, from, to] as const,
  expenseReportPrefix: () => ['expense-report'] as const,
  gstr1ReportPrefix: () => ['gstr-1-report'] as const,
  gstr1Report: (stationId: string, from: string, to: string) =>
    ['gstr-1-report', stationId, from, to] as const,
  gstr3bReportPrefix: () => ['gstr-3b-report'] as const,
  gstr3bReport: (stationId: string, from: string, to: string) =>
    ['gstr-3b-report', stationId, from, to] as const,
  expenseReport: (
    stationId: string,
    from: string,
    to: string,
    filters?: Pick<ExpenseReportQuery, 'headId' | 'type' | 'fundingAccountId'>,
  ) =>
    [
      'expense-report',
      stationId,
      from,
      to,
      filters?.headId ?? '',
      filters?.type ?? '',
      filters?.fundingAccountId ?? '',
    ] as const,
  incomeReportPrefix: () => ['income-report'] as const,
  productPurchasesReportPrefix: () => ['product-purchases-report'] as const,
  productPurchasesReport: (
    stationId: string,
    from: string,
    to: string,
    filters?: Pick<ProductPurchasesReportQuery, 'supplierId' | 'productId' | 'category'>,
  ) =>
    [
      'product-purchases-report',
      stationId,
      from,
      to,
      filters?.supplierId ?? '',
      filters?.productId ?? '',
      filters?.category ?? '',
    ] as const,
  incomeReport: (
    stationId: string,
    from: string,
    to: string,
    filters?: Pick<IncomeReportQuery, 'headId' | 'type' | 'fundingAccountId'>,
  ) =>
    [
      'income-report',
      stationId,
      from,
      to,
      filters?.headId ?? '',
      filters?.type ?? '',
      filters?.fundingAccountId ?? '',
    ] as const,
  productSalesReport: (
    stationId: string,
    from: string,
    to: string,
    filters?: {
      category?: string;
      productId?: string;
      shiftId?: string;
      nozzleId?: string;
      attendantId?: string;
    },
  ) =>
    [
      'product-sales-report',
      stationId,
      from,
      to,
      filters?.category ?? '',
      filters?.productId ?? '',
      filters?.shiftId ?? '',
      filters?.nozzleId ?? '',
      filters?.attendantId ?? '',
    ] as const,
  stockStatementReport: (
    stationId: string,
    from: string,
    to: string,
    filters?: {
      category?: string;
      productId?: string;
      lowStockOnly?: boolean;
    },
  ) =>
    [
      'stock-statement-report',
      stationId,
      from,
      to,
      filters?.category ?? '',
      filters?.productId ?? '',
      filters?.lowStockOnly ? 'low' : '',
    ] as const,
  debtorsAgeingReport: (
    stationId: string,
    asOf = '',
    filters?: { customerId?: string; customerType?: string; bucket?: string; overLimit?: boolean },
  ) =>
    [
      'debtors-ageing-report',
      stationId,
      asOf,
      filters?.customerId ?? '',
      filters?.customerType ?? '',
      filters?.bucket ?? '',
      filters?.overLimit ? 'over-limit' : '',
    ] as const,
  creditorsAgeingReport: (
    stationId: string,
    asOf = '',
    filters?: { supplierId?: string; bucket?: string },
  ) =>
    [
      'creditors-ageing-report',
      stationId,
      asOf,
      filters?.supplierId ?? '',
      filters?.bucket ?? '',
    ] as const,
  dailyDebtorsPayablesReport: (
    stationId: string,
    from = '',
    to = '',
    filters?: { customerId?: string; supplierId?: string },
  ) =>
    [
      'daily-debtors-payables-report',
      stationId,
      from,
      to,
      filters?.customerId ?? '',
      filters?.supplierId ?? '',
    ] as const,
  tankVariationReport: (
    stationId: string,
    from: string,
    to: string,
    filters?: { tankId?: string; productId?: string },
  ) =>
    [
      'tank-variation-report',
      stationId,
      from,
      to,
      filters?.tankId ?? '',
      filters?.productId ?? '',
    ] as const,
  insightsSales: (stationId: string, days: number) => ['insights-sales', stationId, days] as const,
  insightsSalesRange: (stationId: string, filter: InsightsRangeFilter) =>
    [
      'insights-sales',
      'range',
      stationId,
      filter.from ?? '',
      filter.to ?? '',
      filter.compareFrom ?? '',
      filter.compareTo ?? '',
      filter.productId ?? '',
      filter.category ?? '',
      filter.includeDrafts ? 'drafts' : 'closed',
    ] as const,
  insightsMarginRange: (stationId: string, filter: InsightsRangeFilter) =>
    [
      'insights-margin',
      'range',
      stationId,
      filter.from ?? '',
      filter.to ?? '',
      filter.compareFrom ?? '',
      filter.compareTo ?? '',
      filter.includeDrafts ? 'drafts' : 'closed',
    ] as const,
  insightsExpensesRange: (stationId: string, filter: InsightsRangeFilter) =>
    [
      'insights-expenses',
      'range',
      stationId,
      filter.from ?? '',
      filter.to ?? '',
      filter.compareFrom ?? '',
      filter.compareTo ?? '',
      filter.includeDrafts ? 'drafts' : 'closed',
    ] as const,
  insightsAttendantVariance: (stationId: string, days: number) =>
    ['insights-attendant-variance', stationId, days] as const,
  insightsAttendantVarianceRange: (stationId: string, filter: InsightsRangeFilter) =>
    [
      'insights-attendant-variance',
      'range',
      stationId,
      filter.from ?? '',
      filter.to ?? '',
      filter.includeDrafts ? 'drafts' : 'closed',
    ] as const,
  insightsStockLoss: (stationId: string, days: number) =>
    ['insights-stock-loss', stationId, days] as const,
  insightsStockLossRange: (stationId: string, filter: InsightsRangeFilter) =>
    [
      'insights-stock-loss',
      'range',
      stationId,
      filter.from ?? '',
      filter.to ?? '',
      filter.includeDrafts ? 'drafts' : 'closed',
    ] as const,
  insightsStockLossStation: (stationId: string) => ['insights-stock-loss', stationId] as const,
  insightsCreditHealth: (stationId: string, days: number) =>
    ['insights-credit-health', stationId, days] as const,
  insightsCreditHealthRange: (stationId: string, filter: InsightsRangeFilter) =>
    [
      'insights-credit-health',
      'range',
      stationId,
      filter.from ?? '',
      filter.to ?? '',
      filter.compareFrom ?? '',
      filter.compareTo ?? '',
      filter.includeDrafts ? 'drafts' : 'closed',
    ] as const,
  expenseCategories: () => ['expense-categories'] as const,
  incomeCategories: () => ['income-categories'] as const,
  products: () => ['products'] as const,
  tanks: (stationId: string) => ['tanks', stationId] as const,
  stations: () => ['stations'] as const,
  dispensers: (stationId: string) => ['dispensers', stationId] as const,
  nozzles: (stationId: string) => ['nozzles', stationId] as const,
  users: () => ['users'] as const,
  userPermissions: (userId: string) => ['user-permissions', userId] as const,
  roleChangePreview: (userId: string, role: string) =>
    ['user-role-change-preview', userId, role] as const,
  shiftTemplates: () => ['shift-templates'] as const,
  paymentTerminals: (stationId: string) => ['payment-terminals', stationId] as const,
  pricing: (stationId: string) => ['pricing', stationId] as const,
  pricingHistory: (stationId: string) => ['pricing-history', stationId] as const,
  organization: () => ['organization'] as const,
  access: () => ['access'] as const,
  desktopDownloads: () => ['desktop-downloads'] as const,
  /** An on-screen PDF preview (#605), drawn in the browser: never persisted. */
  pdfPreview: (kind: string, fingerprint: string, width: number, maxPages: number) =>
    ['pdf-preview', kind, fingerprint, width, maxPages] as const,
  activityGroups: (stationId: string, type: string, limit: number) =>
    ['activity-groups', stationId, type, limit] as const,
  activityGroup: (groupId: string) => ['activity-group', groupId] as const,
  /** One station's activity for one Business Day (under the activity-groups prefix). */
  dayActivity: (stationId: string, date: string, entryDate: string = date) =>
    ['activity-groups', stationId, 'day', date, entryDate] as const,
  moneyMovements: (stationId: string, from: string, to: string) =>
    ['money-movements', stationId, from, to] as const,
  invoices: (stationId: string, from: string, to: string) =>
    ['invoices', stationId, from, to] as const,
  sales: (stationId: string, from: string, to: string) => ['sales', stationId, from, to] as const,
  financialAccounts: (stationId: string) => ['financial-accounts', stationId] as const,
  /** Accounts an Office Record may use (no balances) — semi tier, persisted. */
  fundingAccounts: (stationId: string) => ['funding-accounts', stationId] as const,
  fundingAccountsAll: () => ['funding-accounts'] as const,
  profitLossReportPrefix: () => ['profit-loss-report'] as const,
  profitLossReport: (stationId: string, from: string, to: string) =>
    ['profit-loss-report', stationId, from, to] as const,
  accountLedger: (accountId: string, from: string, to: string) =>
    ['account-ledger', accountId, from, to] as const,
  financeMovements: (stationId: string, from: string, to: string) =>
    ['finance-movements', stationId, from, to] as const,
  /** Daily Cash Book (ADR 0005) — live per-account opening/in/out/closing for a date. */
  dailyCashBook: (stationId: string, date: string) => ['daily-cash-book', stationId, date] as const,
  dailyCashBookPrefix: () => ['daily-cash-book'] as const,
  /** Every `financeMovements` range: what a money write invalidates. */
  financeMovementsPrefix: () => ['finance-movements'] as const,
} as const;

/**
 * Mutation keys (#606): a write in flight is found by its key and variables
 * (`useMutationState`), so a row can read "Saving…" from the mutation itself
 * rather than from a local flag, even after the drawer that sent it closed.
 */
export const mutationKeys = {
  handover: () => ['record-handover'] as const,
  handoverProductSale: () => ['record-handover-product-sale'] as const,
  deleteHandoverProductSale: () => ['delete-handover-product-sale'] as const,
  productSale: () => ['record-product-sale'] as const,
  officeRecord: () => ['record-office-record'] as const,
  voidOfficeRecord: () => ['void-office-record'] as const,
  fuelPrice: () => ['record-fuel-price'] as const,
  updateOpenShiftSetup: () => ['update-open-shift-setup'] as const,
  cancelShift: () => ['cancel-shift'] as const,
} as const;

type Options<T> = Omit<UseQueryOptions<T, Error, T, readonly unknown[]>, 'queryKey' | 'queryFn'>;

/**
 * Cache policy tiered by how often the data changes (Phase P):
 *  - static: infrastructure (tanks/DUs/nozzles/terminals/templates) — rarely edited.
 *  - semi: master data (products/customers/suppliers/categories) — changes occasionally.
 *  - operational: live shift/sales/inventory — changes constantly.
 * Hooks spread the tier BEFORE caller options so callers can still override.
 */
export const TIER = {
  static: {
    staleTime: 24 * 60 * 60_000,
    gcTime: 24 * 60 * 60_000,
    refetchOnWindowFocus: false,
  } as const,
  semi: { staleTime: 10 * 60_000, gcTime: 60 * 60_000, refetchOnWindowFocus: false } as const,
  operational: { staleTime: 15_000, gcTime: 5 * 60_000, refetchOnWindowFocus: true } as const,
};

/**
 * After a DSR is generated (from the DSR screen or Reports): the day holds the
 * write's own answer, and everything that shows a day's DSR state refreshes in
 * the background — other days' previews, the stored DSRs (`dssr`, read by
 * Shifts › Business Day), the DSR lists (`dssr-range`) and the business-day
 * list. Synchronous on purpose (pump-data-caching rule 6): the caller shows the
 * response at once and never waits on a refetch.
 *
 * @param generated the write's response; omit to refresh the day too.
 */
export function invalidateAfterDssrGenerate(
  qc: QueryClient,
  stationId: string,
  date: string,
  generated?: unknown,
): void {
  const dayKey = queryKeys.dssrPreview(stationId, date);
  const keyOf = JSON.stringify(dayKey);
  if (generated !== undefined) qc.setQueryData(dayKey, generated);
  void qc.invalidateQueries({
    queryKey: queryKeys.dssrPreviewPrefix(stationId),
    // The day just generated already holds the write's answer.
    predicate: (q) => generated === undefined || JSON.stringify(q.queryKey) !== keyOf,
  });
  void qc.invalidateQueries({ queryKey: queryKeys.dssrPrefix() });
  void qc.invalidateQueries({ queryKey: queryKeys.dssrRangePrefix() });
  void qc.invalidateQueries({ queryKey: queryKeys.businessDayList(stationId) });
}

/**
 * The key of one party's statement window: `[prefix, partyId, from, to]`, and
 * for a supplier the Station last (`[..., stationId]`).
 */
export type StatementKey =
  | ReturnType<typeof queryKeys.customerStatement>
  | ReturnType<typeof queryKeys.supplierStatement>;

/** Whether `key` is a customer or supplier statement window (the shape the two builders above make). */
export function isStatementKey(key: readonly unknown[] | undefined): key is StatementKey {
  if (!key) return false;
  const length = key[0] === 'customer-statement' ? 4 : key[0] === 'supplier-statement' ? 5 : 0;
  return (
    length > 0 && key.length === length && key.slice(1).every((part) => typeof part === 'string')
  );
}

export const stationsQueryOptions = () => ({
  queryKey: queryKeys.stations(),
  queryFn: () => stationSvc.getStations(),
  ...TIER.static,
});

export const onboardingProvisionedQueryKeys = (stationId: string) => [
  queryKeys.stations(),
  queryKeys.users(),
  queryKeys.products(),
  queryKeys.tanks(stationId),
  queryKeys.dispensers(stationId),
  queryKeys.nozzles(stationId),
  queryKeys.shiftTemplates(),
  queryKeys.paymentTerminals(stationId),
  queryKeys.pricing(stationId),
  queryKeys.financialAccounts(stationId),
  queryKeys.businessDayStatusPrefix(stationId),
  queryKeys.inventoryStatus(stationId),
  queryKeys.inventoryItems(stationId),
  queryKeys.inventoryMovements(stationId),
];

export function useProducts(options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.products(),
    queryFn: () => productSvc.listProducts(),
    ...TIER.semi,
    ...options,
  });
}

export function useStations(options?: Options<any[]>) {
  return useQuery({
    ...stationsQueryOptions(),
    ...options,
  });
}

/**
 * The station's IANA timezone from the (static, persisted) stations cache, for
 * defaulting an Office Record's entry date with `resolveEntryDate`.
 */
export function useStationTimeZone(stationId: string | null | undefined): string | undefined {
  const { data } = useStations();
  const station = (data ?? []).find((s: any) => s.id === stationId);
  return (station?.settings as { timezone?: string } | undefined)?.timezone;
}

/**
 * The station's tank levels (#520) from the (static, persisted) stations cache:
 * the one source for every tank colour (Dashboard, alerts, Inventory, mobile).
 * A station save invalidates `queryKeys.stations()`, so a change shows on every
 * screen of this session; `useInvalidateOperational` also refreshes it, so a
 * change made on another device lands with the next operational write (else on
 * the 24h static refresh). Defaults (25 / 40) until the station is known.
 */
export function useTankLevelSettings(stationId: string | null | undefined): TankLevelSettings {
  const { data } = useStations();
  const station = (data ?? []).find((s: any) => s.id === stationId);
  const settings = station?.settings;
  return useMemo(() => resolveTankLevelSettings(settings), [settings]);
}

export function useUsers(options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.users(),
    queryFn: () => userSvc.listUsers(),
    ...TIER.static,
    ...options,
  });
}

/**
 * One member's Permissions (Owner only). Operational tier and never persisted:
 * an edit on another device must show, and a stale switch is a wrong grant.
 */
export function useUserPermissions(
  userId: string | null | undefined,
  options?: Options<UserPermissionsView>,
) {
  return useQuery({
    queryKey: queryKeys.userPermissions(userId ?? ''),
    queryFn: () => userSvc.getUserPermissions(userId!),
    enabled: !!userId,
    ...TIER.operational,
    ...options,
  });
}

/**
 * What a Role change would drop (Owner / Manager). Read at the moment the form
 * saves, through the query cache under a centralized key: operational tier, so
 * a preview older than the stale time is refetched, never persisted.
 */
export function fetchRoleChangePreview(
  client: QueryClient,
  userId: string,
  role: string,
): Promise<RoleChangePreview> {
  return client.fetchQuery({
    queryKey: queryKeys.roleChangePreview(userId, role),
    queryFn: () => userSvc.previewUserRoleChange(userId, role),
    staleTime: TIER.operational.staleTime,
    gcTime: TIER.operational.gcTime,
    // The caller blocks the save on a failure and offers a retry itself.
    retry: false,
  });
}

export function useDispensers(stationId: string | null | undefined, options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.dispensers(stationId ?? ''),
    queryFn: () => dispenserSvc.listDispensers(stationId!),
    enabled: !!stationId,
    ...TIER.static,
    ...options,
  });
}

export function useNozzles(stationId: string | null | undefined, options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.nozzles(stationId ?? ''),
    queryFn: () => nozzleSvc.listNozzles(stationId!),
    enabled: !!stationId,
    ...TIER.static,
    ...options,
  });
}

export function useShiftTemplates(options?: Options<ShiftTemplate[]>) {
  return useQuery({
    queryKey: queryKeys.shiftTemplates(),
    queryFn: () => templateSvc.listTemplates(),
    ...TIER.static,
    ...options,
  });
}

export function usePaymentTerminals(
  stationId: string | null | undefined,
  options?: Options<any[]>,
) {
  return useQuery({
    queryKey: queryKeys.paymentTerminals(stationId ?? ''),
    queryFn: () => terminalSvc.listTerminals(stationId!),
    enabled: !!stationId,
    ...TIER.static,
    ...options,
  });
}

export function usePricing(stationId: string | null | undefined, options?: Options<FuelPrice[]>) {
  return useQuery({
    queryKey: queryKeys.pricing(stationId ?? ''),
    queryFn: () => pricingSvc.getPricing(stationId!),
    enabled: !!stationId,
    ...TIER.semi,
    ...options,
  });
}

/**
 * Change a fuel's price (#537, #606): keyed by the caller's session. The answer
 * goes into the price history and, when the server would now read it as
 * current, into the current prices; the card is highlighted. The caller starts
 * the background refresh.
 */
export function useRecordFuelPrice() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: mutationKeys.fuelPrice(),
    // The attempt is what a retry restores (same body, same key), so it stays
    // for the session rather than the default five minutes.
    gcTime: Infinity,
    mutationFn: (vars: {
      payload: {
        stationId: string;
        productId: string;
        price: number;
        effectiveFrom?: string | null;
      };
      idempotencyKey: string;
    }): Promise<RecordedFuelPrice> => {
      // Bounded (#606 review): a hung request ends as an unknown outcome, so
      // the card can never stay "Saving…" for good.
      const timeout = new AbortController();
      const timer = setTimeout(() => timeout.abort(), FUEL_PRICE_TIMEOUT_MS);
      return pricingSvc
        .recordPricing(vars.payload, {
          idempotencyKey: vars.idempotencyKey,
          signal: timeout.signal,
        })
        .finally(() => clearTimeout(timer));
    },
    onSuccess: (answer, { payload }): void => {
      if (!answer?.id || !answer.effectiveFrom) return;
      const { stationId } = payload;
      const row = qc
        .getQueryData<FuelPrice[]>(queryKeys.pricing(stationId))
        ?.find((c) => c.productId === answer.productId);
      // The current price is judged against the history as it was before the answer.
      const history = qc.getQueryData<FuelPriceHistoryRow[]>(queryKeys.pricingHistory(stationId));
      const now = Date.now();
      patchQueryData<FuelPrice[]>(qc, queryKeys.pricing(stationId), (c) =>
        withRecordedCurrentPrice(c, answer, history, now),
      );
      patchQueryData<FuelPriceHistoryRow[]>(qc, queryKeys.pricingHistory(stationId), (h) =>
        withRecordedPriceInHistory(h, answer, {
          productName: row?.productName ?? null,
          productCode: row?.productCode ?? null,
        }),
      );
      flashRows([answer.productId]);
    },
  });
}

/** How long a fuel price change may wait for its answer before it reads as unconfirmed. */
export const FUEL_PRICE_TIMEOUT_MS = 20_000;

/** Past price changes for a station. Semi-static: appended to, never edited. */
export function usePricingHistory(stationId: string | null | undefined, options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.pricingHistory(stationId ?? ''),
    queryFn: () => pricingSvc.getPricingHistory(stationId!),
    enabled: !!stationId,
    ...TIER.semi,
    ...options,
  });
}

/** How often the Access Document (and so the effective Permissions) refreshes. */
export const ACCESS_REFRESH_MS = 60_000;

/**
 * The Organization's Access Document: what it may use and the user's effective
 * Permissions. Operational tier and never persisted (it is authorization data:
 * an old copy must not outlive a revoke), refreshed on focus and every minute so
 * a change lands within about a minute.
 *
 * A cold start has no document at all: read it with `capabilityState` (or the
 * `CapabilityGate` components built on it), which hides optional capabilities
 * rather than inventing access.
 */
export function useAccess(options?: Options<AccessDocument>) {
  return useQuery({
    queryKey: queryKeys.access(),
    queryFn: () => accessSvc.getAccess(),
    ...TIER.operational,
    refetchOnWindowFocus: true,
    // Menus follow Permission changes within about a minute (ADR 0013).
    refetchInterval: ACCESS_REFRESH_MS,
    ...options,
  });
}

/**
 * Desktop installers per platform. Changes only when a desktop release is
 * published, so it is neither static nor operational: a short stale time,
 * never persisted (not in PERSIST_PREFIXES).
 */
export function useDesktopDownloads(options?: Options<DesktopDownloads>) {
  return useQuery({
    queryKey: queryKeys.desktopDownloads(),
    queryFn: () => desktopDownloadsSvc.getDesktopDownloads(),
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    ...options,
  });
}

export function useOrganization(options?: Options<OrganizationPayload>) {
  return useQuery({
    queryKey: queryKeys.organization(),
    queryFn: () => orgSvc.getOrganization(),
    ...TIER.static,
    ...options,
  });
}

export function useActivityGroups(params?: { stationId?: string; type?: string; limit?: number }) {
  const stationId = params?.stationId ?? '';
  const type = params?.type ?? '';
  const limit = params?.limit ?? 50;
  return useInfiniteQuery({
    queryKey: queryKeys.activityGroups(stationId, type, limit),
    queryFn: ({ pageParam }) =>
      eventsSvc.getActivityGroups({
        stationId: params?.stationId,
        type: params?.type,
        limit,
        cursor: pageParam ?? undefined,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    ...TIER.operational,
  });
}

/** The dashboard timeline's events (operational tier, not persisted). */
export function useDayActivity(
  stationId: string | null | undefined,
  date: string | null | undefined,
  options?: { enabled?: boolean; entryDate?: string },
) {
  const entryDate = options?.entryDate ?? date ?? '';
  return useQuery({
    queryKey: queryKeys.dayActivity(stationId ?? '', date ?? '', entryDate),
    queryFn: () => eventsSvc.getDayActivity(stationId!, date!, entryDate),
    ...TIER.operational,
    enabled: !!stationId && !!date && (options?.enabled ?? true),
  });
}

export function useActivityGroup(groupId: string | null | undefined) {
  return useQuery({
    queryKey: queryKeys.activityGroup(groupId ?? ''),
    queryFn: () => eventsSvc.getActivityGroup(groupId!),
    enabled: Boolean(groupId),
    ...TIER.operational,
  });
}

export function useMoneyMovements(
  params: { stationId?: string | null; from?: string; to?: string },
  options?: Options<any>,
) {
  return useQuery({
    queryKey: queryKeys.moneyMovements(params.stationId ?? '', params.from ?? '', params.to ?? ''),
    queryFn: () =>
      txService.getMoneyMovements({
        stationId: params.stationId!,
        from: params.from,
        to: params.to,
      }),
    enabled: !!params.stationId,
    ...TIER.operational,
    ...options,
  });
}

export function useInvoices(
  params: { stationId?: string | null; from?: string; to?: string },
  options?: Options<any[]>,
) {
  return useQuery({
    queryKey: queryKeys.invoices(params.stationId ?? '', params.from ?? '', params.to ?? ''),
    queryFn: () =>
      txService.getInvoices({
        stationId: params.stationId ?? undefined,
        from: params.from,
        to: params.to,
      }),
    enabled: !!params.stationId,
    ...TIER.operational,
    ...options,
  });
}

export function useMerchandiseHandovers(
  shiftId: string | null | undefined,
  options?: Options<any[]>,
) {
  return useQuery({
    queryKey: queryKeys.merchandiseHandovers(shiftId ?? ''),
    queryFn: () => txService.getMerchandiseHandovers(shiftId!),
    enabled: !!shiftId,
    ...TIER.operational,
    ...options,
  });
}

export function useMerchandiseSales(shiftId: string | null | undefined, options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.merchandiseSales(shiftId ?? ''),
    // A failure fails the query (its Data Section offers Retry); it is never
    // read as "no sales", which would also wipe a sale patched in from its answer.
    queryFn: () => txService.getMerchandiseSales(shiftId!),
    enabled: !!shiftId,
    ...TIER.operational,
    ...options,
  });
}

export function useShiftTransactions(shiftId: string | null | undefined, options?: Options<any>) {
  return useQuery({
    queryKey: queryKeys.shiftTransactions(shiftId ?? ''),
    queryFn: () => txService.getShiftTransactions(shiftId!),
    enabled: !!shiftId,
    ...TIER.operational,
    ...options,
  });
}

export function useSales(
  params: { stationId?: string | null; from?: string; to?: string },
  options?: Options<any[]>,
) {
  return useQuery({
    queryKey: queryKeys.sales(params.stationId ?? '', params.from ?? '', params.to ?? ''),
    queryFn: () =>
      txService.getSales({ stationId: params.stationId!, from: params.from, to: params.to }),
    enabled: !!params.stationId,
    ...TIER.operational,
    ...options,
  });
}

export function useFinancialAccounts(
  stationId: string | null | undefined,
  options?: Options<FinancialAccountRow[]>,
) {
  return useQuery({
    queryKey: queryKeys.financialAccounts(stationId ?? ''),
    queryFn: () => financeSvc.listAccounts(stationId),
    ...TIER.operational,
    ...options,
    enabled: !!stationId && (options?.enabled ?? true),
  });
}

/**
 * Active funding accounts (station + org-shared) for the Office Record pickers.
 * Readable by every role except Attendant, unlike `useFinancialAccounts`.
 */
export function useFundingAccounts(
  stationId: string | null | undefined,
  options?: Options<FundingAccount[]>,
) {
  return useQuery({
    queryKey: queryKeys.fundingAccounts(stationId ?? ''),
    queryFn: () => financeSvc.getFundingAccounts(stationId!),
    enabled: !!stationId,
    ...TIER.semi,
    ...options,
  });
}

export function useAccountLedger(
  accountId: string | null | undefined,
  params?: { from?: string; to?: string },
  options?: Options<any>,
) {
  return useQuery({
    queryKey: queryKeys.accountLedger(accountId ?? '', params?.from ?? '', params?.to ?? ''),
    queryFn: () => financeSvc.getAccountLedger(accountId!, params?.from, params?.to),
    enabled: !!accountId,
    ...TIER.operational,
    ...options,
  });
}

export function useFinanceMovements(
  params: { stationId?: string | null; from?: string; to?: string },
  options?: Options<any>,
) {
  return useQuery({
    queryKey: queryKeys.financeMovements(
      params.stationId ?? '',
      params.from ?? '',
      params.to ?? '',
    ),
    queryFn: () =>
      financeSvc.getMovements({ stationId: params.stationId!, from: params.from, to: params.to }),
    enabled: !!params.stationId,
    ...TIER.operational,
    ...options,
  });
}

/** Daily Cash Book for one station-calendar date — operational tier, not persisted. */
export function useDailyCashBook(
  stationId: string | null | undefined,
  date: string,
  options?: Options<DailyCashBook>,
) {
  return useQuery({
    queryKey: queryKeys.dailyCashBook(stationId ?? '', date),
    queryFn: () => financeSvc.getDailyCashBook(stationId!, date),
    enabled: !!stationId && !!date,
    ...TIER.operational,
    ...options,
  });
}

export function useCashBookReport(
  params: {
    stationId: string | null | undefined;
    from: string;
    to: string;
  } & CashBookReportFilters,
  options?: Options<CashBookReport>,
) {
  const { stationId, from, to, accountId, entryType, voucherType } = params;
  const filters = { accountId, entryType, voucherType };
  return useQuery({
    queryKey: queryKeys.cashBookReport(stationId ?? '', from, to, filters),
    queryFn: () => financeSvc.getCashBookReport({ stationId: stationId!, from, to, filters }),
    enabled: !!stationId && !!from && !!to,
    ...TIER.operational,
    ...options,
  });
}

export function useDayBookReport(
  params: {
    stationId: string | null | undefined;
    date: string;
  } & DayBookReportFilters,
  options?: Options<DayBookReport>,
) {
  const { stationId, date, voucherType, party, accountId, accountName } = params;
  const filters = { voucherType, party, accountId, accountName };
  return useQuery({
    queryKey: queryKeys.dayBookReport(stationId ?? '', date, filters),
    queryFn: () => financeSvc.getDayBookReport({ stationId: stationId!, date, filters }),
    enabled: !!stationId && !!date,
    ...TIER.operational,
    ...options,
  });
}

export function useLedgerReport(
  params: {
    stationId: string | null | undefined;
    ledgerType: LedgerType;
    ledgerId: string;
    from: string;
    to: string;
  },
  options?: Options<LedgerReportData>,
) {
  const { stationId, ledgerType, ledgerId, from, to } = params;
  return useQuery({
    queryKey: queryKeys.ledgerReport(stationId ?? '', ledgerType, ledgerId, from, to),
    queryFn: () =>
      financeSvc.getLedgerReport({
        stationId: stationId!,
        ledgerType,
        ledgerId,
        from,
        to,
      }),
    enabled: !!stationId && !!ledgerId && !!from && !!to,
    ...TIER.operational,
    ...options,
  });
}

export function useTanks(stationId: string | null | undefined, options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.tanks(stationId ?? ''),
    queryFn: () => tankSvc.listTanks(stationId!),
    enabled: !!stationId,
    ...TIER.static,
    ...options,
  });
}

/**
 * Shift status for a station. `lite: true` fetches the light payload (no
 * assignments/handovers); it is part of the query key, so lite and full are
 * cached separately.
 */
export function useShiftStatus(
  stationId: string | null | undefined,
  { lite = false, ...options }: Options<any> & { lite?: boolean } = {},
) {
  return useQuery({
    queryKey: queryKeys.shiftStatus(stationId ?? '', lite),
    queryFn: () => shiftService.getShiftStatus(stationId!, lite),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

export function useBusinessDayStatus(
  stationId: string | null | undefined,
  businessDate?: string,
  options?: Options<BusinessDayStatusResponse>,
) {
  return useQuery({
    queryKey: queryKeys.businessDayStatus(stationId ?? '', businessDate),
    queryFn: () => shiftService.getBusinessDayStatus(stationId!, businessDate),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

export function useShiftSummaries(stationId: string | null | undefined, options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.shiftSummaries(stationId ?? ''),
    queryFn: () => shiftService.getShiftSummaries(stationId!),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

/**
 * Planned shifts for a station across `[from, to]`. Operational tier and never
 * persisted so edits, skips, and opens reflect promptly across devices.
 */
export function useShiftPlans(
  stationId: string | null | undefined,
  from: string,
  to: string,
  options?: Options<ShiftPlansListResponse>,
) {
  return useQuery({
    queryKey: queryKeys.shiftPlans(stationId ?? '', from, to),
    queryFn: () => shiftService.getShiftPlans(stationId!, from, to),
    enabled: !!stationId && !!from && !!to,
    ...TIER.operational,
    ...options,
  });
}

/**
 * Upcoming `PLANNED` shifts for the station's current Business Day (falling back
 * to tomorrow if none remain today). Operational tier, never persisted.
 */
export function useUpNextShiftPlans(
  stationId: string | null | undefined,
  options?: Options<UpNextShiftPlansResponse>,
) {
  return useQuery({
    queryKey: queryKeys.upNextShiftPlans(stationId ?? ''),
    queryFn: () => shiftService.getUpNextShiftPlans(stationId!),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

/**
 * Self-scoped read of the signed-in user's next 7 Business Days of `PLANNED`
 * shift assignments across their assigned stations (`GET /shifts/my-upcoming-plans`).
 * Operational tier: 15s staleTime, never persisted.
 */
export function useMyUpcomingPlans(options?: Options<UserUpcomingPlan[]>) {
  return useQuery({
    queryKey: queryKeys.myUpcomingPlans(),
    queryFn: () => shiftService.getMyUpcomingPlans(),
    ...TIER.operational,
    ...options,
  });
}

/** What the history's cursor reads from a summary row. */
type ShiftSummaryPageRow = { generatedAt?: string | null };

/** Summaries per page of the closed-Shift history. */
export const SHIFT_SUMMARY_PAGE_SIZE = 20;

/**
 * Closed-Shift history, newest first, one cursor page at a time (the cursor is the
 * oldest `generatedAt` loaded). Operational tier, not persisted.
 */
export function useShiftSummaryHistory(stationId: string | null | undefined) {
  return useInfiniteQuery({
    queryKey: queryKeys.shiftSummaryHistory(stationId ?? ''),
    queryFn: ({ pageParam }) =>
      shiftService.getShiftSummaryPage(stationId!, SHIFT_SUMMARY_PAGE_SIZE, pageParam ?? undefined),
    enabled: !!stationId,
    initialPageParam: null as string | null,
    getNextPageParam: (page: ShiftSummaryPageRow[]): string | undefined =>
      page.length < SHIFT_SUMMARY_PAGE_SIZE
        ? undefined
        : (page[page.length - 1]?.generatedAt ?? undefined),
    ...TIER.operational,
  });
}

/**
 * One Shift's stored summary by id, whatever its age. `placeholderData` lets a
 * caller that already holds the row paint it at once while the read confirms it.
 */
export function useShiftSummaryById(shiftId: string | null | undefined, options?: Options<any>) {
  return useQuery({
    queryKey: queryKeys.shiftSummary(shiftId ?? ''),
    queryFn: () => shiftService.getShiftSummary(shiftId!),
    enabled: !!shiftId,
    ...TIER.operational,
    ...options,
  });
}

/**
 * The dashboard's single shift read (#147): open/last shift identity, stored
 * last-summary scalars, reopen/grace state, and today's rollup — one bounded
 * request instead of full shift status + every historical shift summary.
 */
export function useDashboardSummary(
  stationId: string | null | undefined,
  options?: Options<DashboardSummary>,
) {
  return useQuery({
    queryKey: queryKeys.dashboardSummary(stationId ?? ''),
    queryFn: () => shiftService.getDashboardSummary(stationId!),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

export function useMyAssignment(options?: Options<any>) {
  return useQuery({
    queryKey: queryKeys.myAssignment(),
    queryFn: () => shiftService.getMyAssignment(),
    ...TIER.operational,
    ...options,
  });
}

export function useExpenses(options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.expenses(),
    queryFn: () => txService.getExpenses(),
    ...TIER.operational,
    ...options,
  });
}

export function usePurchases(stationId = '', options?: Options<any[]>) {
  return useQuery({
    queryKey: stationId ? queryKeys.purchases(stationId) : queryKeys.purchases(),
    queryFn: () => txService.getPurchases(stationId || undefined),
    ...TIER.operational,
    ...options,
  });
}

/**
 * Supplier Payments of a station over an Entry Date range (Suppliers →
 * Payments). Operational tier; the range is in the key, so a new range fetches
 * at once and a tile reading the month shares the ledger's cache when they match.
 */
export function useSupplierPayments(
  params: { stationId?: string | null; from?: string; to?: string },
  options?: Options<SupplierPaymentRow[]>,
) {
  return useQuery({
    queryKey: queryKeys.supplierPayments(params.stationId ?? '', params.from, params.to),
    queryFn: () =>
      txService.getSupplierPayments({
        stationId: params.stationId!,
        from: params.from,
        to: params.to,
      }),
    enabled: !!params.stationId,
    ...TIER.operational,
    ...options,
  });
}

export function usePurchaseItems(purchaseId: string | null, options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.purchaseItems(purchaseId ?? ''),
    queryFn: () => txService.getPurchaseItems(purchaseId as string),
    enabled: !!purchaseId,
    ...TIER.operational,
    ...options,
  });
}

export function useCollections(options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.collections(),
    queryFn: () => txService.getCollections(),
    ...TIER.operational,
    ...options,
  });
}

export function useCreditSales(options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.creditSales(),
    queryFn: () => txService.getCreditSales(),
    ...TIER.operational,
    ...options,
  });
}

export function useAllVehicles(activeOnly = false, options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.vehicles(activeOnly),
    queryFn: () => txService.getAllVehicles(activeOnly),
    ...TIER.semi,
    ...options,
  });
}

export function useCustomers(activeOnly = true, options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.customers(activeOnly),
    queryFn: () => txService.getCustomers(activeOnly),
    ...TIER.semi,
    ...options,
  });
}

/**
 * The Organization's suppliers, each balanced on every Station's ledger. For
 * pickers and search; a screen that shows balances next to a Station's
 * payables reads `useStationSuppliers` instead.
 */
export function useSuppliers(activeOnly = true, options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.suppliers(activeOnly),
    queryFn: () => txService.getSuppliers(activeOnly),
    ...TIER.semi,
    ...options,
  });
}

/**
 * One Station's suppliers (#575): its own and shared ones, plus any it has
 * ledger entries with, each `currentBalance` read from the Station's ledger
 * only, so the rows agree with `usePayables(stationId)`. Disabled until a
 * Station is chosen. Semi tier; `useInvalidateOperational` refreshes the
 * `suppliers` prefix whenever a balance moves.
 */
export function useStationSuppliers(
  stationId: string | null | undefined,
  activeOnly = true,
  options?: Options<any[]>,
) {
  return useQuery({
    queryKey: queryKeys.stationSuppliers(stationId ?? '', activeOnly),
    queryFn: () => txService.getSuppliers(activeOnly, stationId!),
    ...TIER.semi,
    ...options,
    enabled: !!stationId && (options?.enabled ?? true),
  });
}

export function useCustomerLedger(customerId: string | null | undefined, options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.customerLedger(customerId ?? ''),
    queryFn: () => txService.getCustomerLedger(customerId!),
    enabled: !!customerId,
    ...TIER.operational,
    ...options,
  });
}

/**
 * Statement rows stay on screen while a request is in flight only when the
 * window of the SAME party widens into the past with the same end ("Earlier
 * months"). Picking another range, or another party, shows a loading state
 * instead of rows that belong to somewhere else.
 */
function widensStatementWindow(
  previousKey: readonly unknown[] | undefined,
  key: readonly unknown[],
): boolean {
  if (!isStatementKey(previousKey) || !isStatementKey(key)) return false;
  const [kind, previousId, previousFrom, previousTo, previousStation] = previousKey;
  const [nextKind, partyId, from, to, stationId] = key;
  return (
    kind === nextKind &&
    previousId === partyId &&
    previousStation === stationId &&
    previousTo === to &&
    previousFrom > from
  );
}

/**
 * A party's statement for a date range (enriched rows + opening balance), from the
 * ranged ledger API: one hook for both kinds. Operational tier; every operational
 * write invalidates the `customer-statement` / `supplier-statement` prefix.
 *
 * Widening the range into the past ("Earlier months") changes the key; the
 * previous range's rows stay on screen (`isPlaceholderData`) until the wider one
 * arrives, so the list never collapses to a spinner. Only that case carries rows
 * over: another range (the Filter) or another party loads from scratch.
 */
/**
 * Whose statement: a customer (Organization-wide), or a supplier at one
 * Station (#575: each pump has its own account with its OMC).
 */
export type StatementParty =
  | { kind: 'customer'; id: string | null | undefined }
  | { kind: 'supplier'; id: string | null | undefined; stationId: string | null | undefined };

export function usePartyStatement(
  party: StatementParty,
  range: { from: string; to: string },
  options?: Options<RangedPartyLedger>,
) {
  const partyId = party.id ?? '';
  const stationId = party.kind === 'supplier' ? (party.stationId ?? '') : '';
  const queryKey =
    party.kind === 'customer'
      ? queryKeys.customerStatement(partyId, range.from, range.to)
      : queryKeys.supplierStatement(partyId, range.from, range.to, stationId);
  return useQuery({
    queryKey,
    queryFn: () =>
      party.kind === 'customer'
        ? txService.getCustomerLedgerRange(partyId, range)
        : txService.getSupplierLedgerRange(partyId, range, stationId),
    placeholderData: (previous, previousQuery) =>
      widensStatementWindow(previousQuery?.queryKey, queryKey) ? previous : undefined,
    ...TIER.operational,
    ...options,
    enabled: !!partyId && (party.kind === 'customer' || !!stationId) && (options?.enabled ?? true),
  });
}

/** A customer's statement: `usePartyStatement` for a customer. */
export const useCustomerStatement = (
  customerId: string | null | undefined,
  range: { from: string; to: string },
  options?: Options<RangedPartyLedger>,
) => usePartyStatement({ kind: 'customer', id: customerId }, range, options);

/** A supplier's statement at one Station: `usePartyStatement` for a supplier. */
export const useSupplierStatement = (
  stationId: string | null | undefined,
  supplierId: string | null | undefined,
  range: { from: string; to: string },
  options?: Options<RangedPartyLedger>,
) => usePartyStatement({ kind: 'supplier', id: supplierId, stationId }, range, options);

/** One supplier's all-time ledger rows at one Station (#575). Disabled until both are known. */
export function useSupplierLedger(
  stationId: string | null | undefined,
  supplierId: string | null | undefined,
  options?: Options<any[]>,
) {
  return useQuery({
    queryKey: queryKeys.supplierLedger(supplierId ?? '', stationId ?? ''),
    queryFn: () => txService.getSupplierLedger(supplierId!, stationId!),
    ...TIER.operational,
    ...options,
    enabled: !!supplierId && !!stationId && (options?.enabled ?? true),
  });
}

export function useExpenseCategories(options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.expenseCategories(),
    queryFn: () => txService.getExpenseCategories(),
    ...TIER.semi,
    ...options,
  });
}

export function useIncome(
  params?: { stationId?: string; from?: string; to?: string },
  options?: Options<any[]>,
) {
  return useQuery({
    queryKey: queryKeys.income(params?.stationId ?? '', params?.from ?? '', params?.to ?? ''),
    queryFn: () => txService.getIncome(params),
    ...TIER.operational,
    ...options,
  });
}

export function useIncomeCategories(options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.incomeCategories(),
    queryFn: () => txService.getIncomeCategories(),
    ...TIER.semi,
    ...options,
  });
}

export function useInventoryStatus(stationId: string | null | undefined, options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.inventoryStatus(stationId ?? ''),
    queryFn: () => txService.getInventoryStatus(stationId!),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

/** Decantations of a station, tank lines grouped per tanker visit. Operational tier. */
export function useDecantations(
  stationId: string | null | undefined,
  status = '',
  options?: Options<DecantationView[]>,
) {
  return useQuery({
    queryKey: queryKeys.decantations(stationId ?? '', status),
    queryFn: () => txService.getDecantations(stationId!, status ? { status } : {}),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

/** Linkable Fuel Purchases per product (one query each, shared cache keys). */
export function useLinkablePurchases(
  stationId: string | null | undefined,
  productIds: readonly string[],
  enabled = true,
) {
  return useQueries({
    queries: productIds.map((productId) => ({
      queryKey: queryKeys.linkablePurchases(stationId ?? '', productId),
      queryFn: () => txService.getLinkablePurchases(stationId!, productId),
      enabled: enabled && !!stationId,
      ...TIER.operational,
    })),
  });
}

export function useDecantationDayCloseWarnings(
  stationId: string | null | undefined,
  businessDayId: string | null | undefined,
  options?: Options<DecantationDayCloseWarnings>,
) {
  return useQuery({
    queryKey: queryKeys.decantationDayCloseWarnings(stationId ?? '', businessDayId ?? ''),
    queryFn: () => txService.getDecantationDayCloseWarnings(stationId!, businessDayId!),
    enabled: !!stationId && !!businessDayId,
    ...TIER.operational,
    ...options,
  });
}

export function useInventoryItems(stationId: string | null | undefined, options?: Options<any[]>) {
  return useQuery({
    queryKey: queryKeys.inventoryItems(stationId ?? ''),
    queryFn: () => txService.getInventoryItems(stationId!),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

export function useInventoryMovements(
  stationId: string | null | undefined,
  options?: Options<any[]>,
) {
  return useQuery({
    queryKey: queryKeys.inventoryMovements(stationId ?? ''),
    queryFn: () => txService.getInventoryMovements(stationId!),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

export function useInventoryVariances(
  stationId: string | null | undefined,
  options?: Options<any[]>,
) {
  return useQuery({
    queryKey: queryKeys.inventoryVariances(stationId ?? ''),
    queryFn: () => txService.getInventoryVariances(stationId!),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

export function useDailyTankDips(
  stationId: string | null | undefined,
  date?: string,
  options?: Options<import('../services/cloud.js').DailyTankDipsResponse>,
) {
  return useQuery({
    queryKey: queryKeys.inventoryDailyDips(stationId ?? '', date),
    queryFn: () => txService.getDailyTankDips(stationId!, date),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

/** A Sealed day's immutable DSSR snapshot (null when none is stored). */
export function useDailyDssr(
  stationId: string | null | undefined,
  date: string,
  options?: Options<any>,
) {
  return useQuery({
    queryKey: queryKeys.dssr(stationId ?? '', date),
    queryFn: () => shiftService.getDailyDssr(stationId!, date),
    enabled: !!stationId && !!date,
    ...TIER.operational,
    ...options,
  });
}

/**
 * One day's DSR read (the stored snapshot for a closed day, live figures for an
 * open one), as query options: the hook reads it, and a deep link fetches it
 * through the same key (`qc.fetchQuery(dailyDssrPreviewQuery(…))`).
 */
export const dailyDssrPreviewQuery = (stationId: string, date: string) => ({
  queryKey: queryKeys.dssrPreview(stationId, date),
  queryFn: () => shiftService.getDailyDssrPreview(stationId, date),
  ...TIER.operational,
});

// Live (non-persisted) DSSR/P&L for the open day — recomputed on demand.
export function useDailyDssrPreview(
  stationId: string | null | undefined,
  date: string,
  options?: Options<any>,
) {
  return useQuery({
    ...dailyDssrPreviewQuery(stationId ?? '', date),
    enabled: !!stationId && !!date,
    ...options,
  });
}

/** R16 Profit & Loss statement report, computed server-side. Operational tier. */
export function useProfitLossReport(
  stationId: string | null | undefined,
  from: string,
  to: string,
  options?: Options<ProfitLossStatementReport>,
) {
  return useQuery({
    queryKey: queryKeys.profitLossReport(stationId ?? '', from, to),
    queryFn: () => shiftService.getProfitLossReport(stationId!, from, to),
    enabled: !!stationId && !!from && !!to,
    ...TIER.operational,
    ...options,
  });
}

/**
 * The Reports tab's Business Day list, one calendar month per page, newest first.
 * `fetchNextPage` loads the next older month that has any Business Day
 * (`olderMonth`), so a station with a gap never shows an empty page. Operational
 * tier: it reads live day state (Live → Draft → Sealed), so it must never serve
 * same-session stale data; `useInvalidateOperational` refreshes it.
 */
export function useBusinessDayList(stationId: string | null | undefined) {
  return useInfiniteQuery({
    queryKey: queryKeys.businessDayList(stationId ?? ''),
    queryFn: ({ pageParam }): Promise<BusinessDayList> =>
      shiftService.getBusinessDayList(stationId!, pageParam ?? undefined),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.olderMonth,
    enabled: !!stationId,
    ...TIER.operational,
  });
}

export function useDailyDssrRange(
  stationId: string | null | undefined,
  from: string,
  to: string,
  options?: Options<any[]>,
) {
  return useQuery({
    queryKey: queryKeys.dssrRange(stationId ?? '', from, to),
    queryFn: () => shiftService.getDailyDssrRange(stationId!, from, to),
    enabled: !!stationId && !!from && !!to,
    ...TIER.operational,
    ...options,
  });
}

/**
 * Attendant Handover Report over a Business-Date range. Operational tier: it
 * reads live operational rows, so it must never serve same-session stale data.
 *
 * Entitlement is NOT checked here — callers mount this behind the capability
 * gate, and the server refuses regardless of what the client believes.
 */
/**
 * Decantation Report over a Business Date range (ticket #473).
 * Tanker visits, tank line dips, invoice reconciliation and chamber results.
 */
export function useDecantationReport(
  filters: Partial<DecantationReportFilters> & { stationId: string | null | undefined },
  options?: Options<DecantationReport>,
) {
  const { stationId, from = '', to = '' } = filters;
  return useQuery({
    queryKey: queryKeys.decantationReport(stationId ?? '', from, to),
    queryFn: () => shiftService.getDecantationReport({ stationId: stationId!, from, to }),
    enabled: !!stationId && !!from && !!to,
    ...TIER.operational,
    ...options,
  });
}

export function useAttendantHandoverReport(
  filters: Partial<AttendantReportFilters> & { stationId: string | null | undefined },
  options?: Options<AttendantHandoverReport>,
) {
  // The query key and request both include the selected report filters so cache
  // variants never reuse another period/Attendant/DU/non-zero view.
  const { stationId, from = '', to = '', attendantId, duId, nonZeroOnly } = filters;
  return useQuery({
    queryKey: queryKeys.attendantHandoverReport(stationId ?? '', from, to, {
      attendantId,
      duId,
      nonZeroOnly,
    }),
    queryFn: () =>
      shiftService.getAttendantHandoverReport({
        stationId: stationId!,
        from,
        to,
        attendantId,
        duId,
        nonZeroOnly,
      }),
    enabled: !!stationId && !!from && !!to,
    ...TIER.operational,
    ...options,
  });
}

export function useShiftCashVarianceReport(
  filters: ShiftCashVarianceFilters & {
    stationId: string | null | undefined;
    from?: string;
    to?: string;
  },
  options?: Options<ShiftCashVarianceReport>,
) {
  const { stationId, from = '', to = '', shiftId, attendantId, duId, varianceOnly } = filters;
  return useQuery({
    queryKey: queryKeys.shiftCashVarianceReport(stationId ?? '', from, to, {
      shiftId,
      attendantId,
      duId,
      varianceOnly,
    }),
    queryFn: () =>
      shiftService.getShiftCashVarianceReport({
        stationId: stationId!,
        from,
        to,
        shiftId,
        attendantId,
        duId,
        varianceOnly,
      }),
    enabled: !!stationId && !!from && !!to,
    ...TIER.operational,
    ...options,
  });
}

export function usePosReconciliationReport(
  filters: PosReconciliationFilters & {
    stationId: string | null | undefined;
    from?: string;
    to?: string;
  },
  options?: Options<PosReconciliationReport>,
) {
  const { stationId, from = '', to = '', settledTo, mode, terminalId } = filters;
  return useQuery({
    queryKey: queryKeys.posReconciliationReport(stationId ?? '', from, to, {
      settledTo,
      mode,
      terminalId,
    }),
    queryFn: () =>
      shiftService.getPosReconciliationReport({
        stationId: stationId!,
        from,
        to,
        settledTo,
        mode,
        terminalId,
      }),
    enabled: !!stationId && !!from && !!to,
    ...TIER.operational,
    ...options,
  });
}

/**
 * Expense Report over an inclusive Entry Date range (R12, #747).
 * Operational tier (15s, not persisted); all figures come from `@pump/core`.
 */
export function useExpenseReport(
  filters: Omit<Partial<ExpenseReportQuery>, 'stationId'> & {
    stationId: string | null | undefined;
  },
  options?: Options<ExpenseReport>,
) {
  const { stationId, from = '', to = '', headId, type, fundingAccountId } = filters;
  return useQuery({
    queryKey: queryKeys.expenseReport(stationId ?? '', from, to, {
      headId,
      type,
      fundingAccountId,
    }),
    queryFn: () =>
      shiftService.getExpenseReport({
        stationId: stationId!,
        from,
        to,
        headId,
        type,
        fundingAccountId,
      }),
    enabled: !!stationId && !!from && !!to,
    ...TIER.operational,
    ...options,
  });
}

export function useGstr1Report(
  filters: Omit<Partial<Gstr1ReportQuery>, 'stationId'> & {
    stationId: string | null | undefined;
  },
) {
  const { stationId, from = '', to = '' } = filters;
  return useQuery({
    queryKey: queryKeys.gstr1Report(stationId ?? '', from, to),
    queryFn: () =>
      shiftService.getGstr1Report({
        stationId: stationId!,
        from,
        to,
      }),
    enabled: !!stationId && !!from && !!to,
    ...TIER.operational,
  });
}

export function useGstr3bReport(
  filters: Omit<Partial<Gstr3bReportQuery>, 'stationId'> & {
    stationId: string | null | undefined;
  },
) {
  const { stationId, from = '', to = '' } = filters;
  return useQuery({
    queryKey: queryKeys.gstr3bReport(stationId ?? '', from, to),
    queryFn: (): Promise<Gstr3bReport> =>
      shiftService.getGstr3bReport({
        stationId: stationId!,
        from,
        to,
      }),
    enabled: !!stationId && !!from && !!to,
    ...TIER.operational,
  });
}

export function useProductPurchasesReport(
  filters: Omit<Partial<ProductPurchasesReportQuery>, 'stationId'> & {
    stationId: string | null | undefined;
  },
  options?: Options<ProductPurchasesReport>,
) {
  const { stationId, from = '', to = '', supplierId, productId, category } = filters;
  return useQuery({
    queryKey: queryKeys.productPurchasesReport(stationId ?? '', from, to, {
      supplierId,
      productId,
      category,
    }),
    queryFn: () =>
      shiftService.getProductPurchasesReport({
        stationId: stationId!,
        from,
        to,
        supplierId,
        productId,
        category,
      }),
    enabled: !!stationId && !!from && !!to,
    ...TIER.operational,
    ...options,
  });
}

/**
 * Income Report over an inclusive Entry Date range (R13, #748).
 * Operational tier (15s, not persisted); all figures come from `@pump/core`.
 */
export function useIncomeReport(
  filters: Omit<Partial<IncomeReportQuery>, 'stationId'> & {
    stationId: string | null | undefined;
  },
  options?: Options<IncomeReport>,
) {
  const { stationId, from = '', to = '', headId, type, fundingAccountId } = filters;
  return useQuery({
    queryKey: queryKeys.incomeReport(stationId ?? '', from, to, {
      headId,
      type,
      fundingAccountId,
    }),
    queryFn: () =>
      shiftService.getIncomeReport({
        stationId: stationId!,
        from,
        to,
        headId,
        type,
        fundingAccountId,
      }),
    enabled: !!stationId && !!from && !!to,
    ...TIER.operational,
    ...options,
  });
}

/**
 * Product-wise Sales Report over a Business-Date range (R01, #735).
 * Operational tier (15s, not persisted): open days and POS product sales move
 * within a session.
 */
export function useProductSalesReport(
  filters: Omit<Partial<ProductSalesQuery>, 'stationId'> & {
    stationId: string | null | undefined;
  },
  options?: Options<ProductSalesReport>,
) {
  const {
    stationId,
    from = '',
    to = '',
    category,
    productId,
    shiftId,
    nozzleId,
    attendantId,
  } = filters;
  return useQuery({
    queryKey: queryKeys.productSalesReport(stationId ?? '', from, to, {
      category,
      productId,
      shiftId,
      nozzleId,
      attendantId,
    }),
    queryFn: () =>
      shiftService.getProductSalesReport({
        stationId: stationId!,
        from,
        to,
        category,
        productId,
        shiftId,
        nozzleId,
        attendantId,
      }),
    enabled: !!stationId && !!from && !!to,
    ...TIER.operational,
    ...options,
  });
}

export function useStockStatementReport(
  filters: {
    stationId: string | null | undefined;
    from: string | null | undefined;
    to: string | null | undefined;
    category?: string;
    productId?: string;
    lowStockOnly?: boolean;
  },
  options?: { enabled?: boolean },
) {
  const { stationId, category, productId, lowStockOnly } = filters;
  const from = filters.from ?? '';
  const to = filters.to ?? '';
  return useQuery({
    queryKey: queryKeys.stockStatementReport(stationId ?? '', from, to, {
      category,
      productId,
      lowStockOnly,
    }),
    queryFn: () =>
      shiftService.getStockStatementReport({
        stationId: stationId!,
        from,
        to,
        category,
        productId,
        lowStockOnly,
      }),
    enabled: !!stationId && !!from && !!to,
    ...TIER.operational,
    ...options,
  });
}

export function useTankVariationReport(
  filters: {
    stationId: string | null | undefined;
    from: string | null | undefined;
    to: string | null | undefined;
    tankId?: string;
    productId?: string;
  },
  options?: { enabled?: boolean },
) {
  const { stationId, tankId, productId } = filters;
  const from = filters.from ?? '';
  const to = filters.to ?? '';
  return useQuery({
    queryKey: queryKeys.tankVariationReport(stationId ?? '', from, to, { tankId, productId }),
    queryFn: () =>
      shiftService.getTankVariationReport({
        stationId: stationId!,
        from,
        to,
        tankId,
        productId,
      }),
    enabled: !!stationId && !!from && !!to,
    ...TIER.operational,
    ...options,
  });
}

export function useDebtorsAgeingReport(
  filters: {
    stationId: string | null | undefined;
    asOf?: string;
    customerId?: string;
    customerType?: string;
    bucket?: string;
    overLimit?: boolean;
  },
  options?: Options<DebtorsAgeingReport>,
) {
  const { stationId, asOf = '', customerId, customerType, bucket, overLimit } = filters;
  return useQuery({
    queryKey: queryKeys.debtorsAgeingReport(stationId ?? '', asOf, {
      customerId,
      customerType,
      bucket,
      overLimit,
    }),
    queryFn: () =>
      shiftService.getDebtorsAgeing({
        stationId: stationId!,
        asOf,
        customerId,
        customerType,
        bucket,
        overLimit,
      }),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

export function useCreditorsAgeingReport(
  filters: {
    stationId: string | null | undefined;
    asOf?: string;
    supplierId?: string;
    bucket?: string;
  },
  options?: Options<CreditorsAgeingReport>,
) {
  const { stationId, asOf = '', supplierId, bucket } = filters;
  return useQuery({
    queryKey: queryKeys.creditorsAgeingReport(stationId ?? '', asOf, { supplierId, bucket }),
    queryFn: () =>
      shiftService.getCreditorsAgeing({ stationId: stationId!, asOf, supplierId, bucket }),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

export function useDailyDebtorsPayablesReport(
  filters: {
    stationId: string | null | undefined;
    from?: string;
    to?: string;
    customerId?: string;
    supplierId?: string;
  },
  options?: Options<DailyDebtorsPayablesReport>,
) {
  const { stationId, from = '', to = '', customerId, supplierId } = filters;
  return useQuery({
    queryKey: queryKeys.dailyDebtorsPayablesReport(stationId ?? '', from, to, {
      customerId,
      supplierId,
    }),
    queryFn: () =>
      shiftService.getDailyDebtorsPayables({
        stationId: stationId!,
        from: from || undefined,
        to: to || undefined,
        customerId,
        supplierId,
      }),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

/**
 * Insights sales block over the last `days` closed Business Days. Everything in
 * it is sealed (closed-day snapshots), but the range END is the newest closed
 * day, which the server resolves, so it moves whenever any device closes a day.
 * Operational tier: same-session closes invalidate it (`useInvalidateOperational`,
 * which the desktop Business Day tab calls too), and a close made on ANOTHER
 * device is picked up by the tier's short stale time. One aggregate statement,
 * so a revalidation is cheap. Not persisted (not in PERSIST_PREFIXES).
 */
export function useInsightsSales(
  stationId: string | null | undefined,
  days: SalesInsightsDays,
  options?: Options<InsightsSales>,
) {
  return useQuery({
    queryKey: queryKeys.insightsSales(stationId ?? '', days),
    queryFn: () => shiftService.getInsightsSales(stationId!, days),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

/**
 * Insights sales block for an arbitrary Business Date range with comparison
 * period, optional product/category filter, and optional open (draft) days.
 * Semi tier (10m staleTime, keyed by range/comparison/filter/drafts), cleared
 * by `useInvalidateOperational` via the shared `'insights-sales'` prefix.
 * Not persisted (not in PERSIST_PREFIXES).
 */
export function useInsightsSalesRange(
  stationId: string | null | undefined,
  filter: InsightsRangeFilter,
  options?: Options<InsightsSales>,
) {
  return useQuery({
    queryKey: queryKeys.insightsSalesRange(stationId ?? '', filter),
    queryFn: () => shiftService.getInsightsSalesRange(stationId!, filter),
    ...TIER.semi,
    ...options,
    enabled: !!stationId && !!filter.from && !!filter.to && (options?.enabled ?? true),
  });
}

/**
 * Owner-only gross margin Insights block (`finance.viewMargin`). Semi tier
 * (10m staleTime, keyed by range/comparison/drafts), cleared by
 * `useInvalidateOperational` via the `'insights-margin'` prefix.
 * Not persisted (not in PERSIST_PREFIXES).
 */
export function useInsightsMarginRange(
  stationId: string | null | undefined,
  filter: InsightsRangeFilter,
  options?: Options<InsightsMargin>,
) {
  return useQuery({
    queryKey: queryKeys.insightsMarginRange(stationId ?? '', filter),
    queryFn: () => shiftService.getInsightsMarginRange(stationId!, filter),
    ...TIER.semi,
    ...options,
    enabled: !!stationId && !!filter.from && !!filter.to && (options?.enabled ?? true),
  });
}

/**
 * Expenses Insights block (by category over Entry Date + expense ratio vs
 * closed-day sales). Semi tier (10m staleTime, keyed by range/comparison/drafts),
 * cleared by `useInvalidateOperational` via the `'insights-expenses'` prefix.
 * Not persisted (not in PERSIST_PREFIXES).
 */
export function useInsightsExpensesRange(
  stationId: string | null | undefined,
  filter: InsightsRangeFilter,
  options?: Options<InsightsExpenses>,
) {
  return useQuery({
    queryKey: queryKeys.insightsExpensesRange(stationId ?? '', filter),
    queryFn: () => shiftService.getInsightsExpensesRange(stationId!, filter),
    ...TIER.semi,
    ...options,
    enabled: !!stationId && !!filter.from && !!filter.to && (options?.enabled ?? true),
  });
}

/**
 * What customers owe (total, aging split, a row per customer that owes). One
 * statement over every ledger. Plain operational tier (it refetches on window
 * focus, like the statements beside it); a credit sale or collection invalidates
 * it (`useInvalidateOperational`). Not persisted.
 */
export function useReceivables(
  stationId: string | null | undefined,
  options?: Options<ReceivablesSummary>,
) {
  return useQuery({
    queryKey: queryKeys.receivables(stationId ?? ''),
    queryFn: () => shiftService.getReceivables(stationId!),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

/**
 * One customer's receivable and payment behaviour (single indexed statement).
 * Same cache rule as the list: plain operational tier; a write invalidates the key.
 */
export function useCustomerReceivable(
  stationId: string | null | undefined,
  customerId: string | null | undefined,
  options?: Options<CustomerReceivableSummary>,
) {
  return useQuery({
    queryKey: queryKeys.customerReceivable(stationId ?? '', customerId ?? ''),
    queryFn: () => shiftService.getCustomerReceivable(stationId!, customerId!),
    enabled: !!stationId && !!customerId,
    ...TIER.operational,
    ...options,
  });
}

/**
 * What the Station owes its suppliers (total, this month's purchased vs paid,
 * a row per supplier that is owed money), from the Station's own supplier
 * ledger (#575). One statement. Plain operational tier (it refetches on window focus, like the statements
 * beside it); a purchase or supplier payment invalidates it
 * (`useInvalidateOperational`). Not persisted.
 */
export function usePayables(
  stationId: string | null | undefined,
  options?: Options<PayablesSummary>,
) {
  return useQuery({
    queryKey: queryKeys.payables(stationId ?? ''),
    queryFn: () => shiftService.getPayables(stationId!),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

/**
 * One supplier's payable, last payment, this month and purchases by product
 * (single indexed statement). Same cache rule as the list: plain operational tier;
 * a purchase or supplier payment invalidates it (`useInvalidateOperational`).
 */
export function useSupplierPayable(
  stationId: string | null | undefined,
  supplierId: string | null | undefined,
  options?: Options<SupplierPayableSummary>,
) {
  return useQuery({
    queryKey: queryKeys.supplierPayable(stationId ?? '', supplierId ?? ''),
    queryFn: () => shiftService.getSupplierPayable(stationId!, supplierId!),
    enabled: !!stationId && !!supplierId,
    ...TIER.operational,
    ...options,
  });
}

/**
 * Insights part 2 (#402): the blocks beside the sales block. Same range, same
 * range end and the same cache rules as `useInsightsSales` (operational tier,
 * invalidated with it, never persisted). Gated server-side on the
 * `reports.attendant` Role permission.
 */
export function useInsightsAttendantVariance(
  stationId: string | null | undefined,
  days: InsightsRangeDays,
  options?: Options<InsightsAttendantVariance[]>,
) {
  return useQuery({
    queryKey: queryKeys.insightsAttendantVariance(stationId ?? '', days),
    queryFn: () => shiftService.getInsightsAttendantVariance(stationId!, days),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

/**
 * Cash variance by Attendant for an arbitrary Business Date range (#833).
 * Semi tier, cleared by `useInvalidateOperational` via the shared
 * `'insights-attendant-variance'` prefix. Gated server-side on `reports.attendant`;
 * callers must also pass `enabled: false` when the user lacks the permission.
 */
export function useInsightsAttendantVarianceRange(
  stationId: string | null | undefined,
  filter: InsightsRangeFilter,
  options?: Options<InsightsAttendantVariance[]>,
) {
  return useQuery({
    queryKey: queryKeys.insightsAttendantVarianceRange(stationId ?? '', filter),
    queryFn: () => shiftService.getInsightsAttendantVarianceRange(stationId!, filter),
    ...TIER.semi,
    ...options,
    enabled: !!stationId && !!filter.from && !!filter.to && (options?.enabled ?? true),
  });
}

export function useInsightsStockLoss(
  stationId: string | null | undefined,
  days: InsightsRangeDays,
  options?: Options<InsightsStockLoss[]>,
) {
  return useQuery({
    queryKey: queryKeys.insightsStockLoss(stationId ?? '', days),
    queryFn: () => shiftService.getInsightsStockLoss(stationId!, days),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

/**
 * Tank Dip variance per tank for an arbitrary Business Date range (#833).
 * Semi tier, cleared by `useInvalidateOperational` via the shared
 * `'insights-stock-loss'` prefix.
 */
export function useInsightsStockLossRange(
  stationId: string | null | undefined,
  filter: InsightsRangeFilter,
  options?: Options<InsightsStockLoss[]>,
) {
  return useQuery({
    queryKey: queryKeys.insightsStockLossRange(stationId ?? '', filter),
    queryFn: () => shiftService.getInsightsStockLossRange(stationId!, filter),
    ...TIER.semi,
    ...options,
    enabled: !!stationId && !!filter.from && !!filter.to && (options?.enabled ?? true),
  });
}

export function useInsightsCreditHealth(
  stationId: string | null | undefined,
  days: InsightsRangeDays,
  options?: Options<InsightsCreditHealth>,
) {
  return useQuery({
    queryKey: queryKeys.insightsCreditHealth(stationId ?? '', days),
    queryFn: () => shiftService.getInsightsCreditHealth(stationId!, days),
    enabled: !!stationId,
    ...TIER.operational,
    ...options,
  });
}

/**
 * Credit Sales given vs Collections received and receivable aging over time
 * for an arbitrary range (#833). Semi tier, cleared by `useInvalidateOperational`
 * via the shared `'insights-credit-health'` prefix.
 */
export function useInsightsCreditHealthRange(
  stationId: string | null | undefined,
  filter: InsightsRangeFilter,
  options?: Options<InsightsCreditHealth>,
) {
  return useQuery({
    queryKey: queryKeys.insightsCreditHealthRange(stationId ?? '', filter),
    queryFn: () => shiftService.getInsightsCreditHealthRange(stationId!, filter),
    ...TIER.semi,
    ...options,
    enabled: !!stationId && !!filter.from && !!filter.to && (options?.enabled ?? true),
  });
}

/**
 * Returns a callback that invalidates the operational caches for a station after
 * a mutation (open/close shift, record expense/collection/etc.) so screens stay
 * fresh without manual refetch wiring.
 *
 * The returned callback resolves once every refetch it triggered has settled, so
 * a caller that must not report success before the screen agrees can `await` it.
 * Callers that only need the refresh to start may ignore the promise.
 *
 * It does NOT reject. `invalidateQueries` swallows fetch errors internally
 * (query-core attaches `.catch(noop)` unless `throwOnError` is set) and surfaces
 * them through each query's own error state, which the consuming screens render.
 * So the promise is a "caches have settled" signal, not an error channel.
 */
export function useInvalidateOperational() {
  const qc = useQueryClient();
  return (stationId?: string | null, opts?: { throwOnError?: boolean }) => {
    // `throwOnError`: a refetch that fails rejects the returned promise, so a
    // caller that reports refresh failures (useRefreshTask, #606) sees it.
    // Without it (the default), failures stay on each query, as before.
    const inv = (queryKey: readonly unknown[]) =>
      qc.invalidateQueries({ queryKey }, { throwOnError: !!opts?.throwOnError });
    const invalidations = [
      inv(['shift-status']),
      inv(['business-day-status']),
      inv(['shift-summaries']),
      inv(queryKeys.shiftPlansPrefix()),
      inv(queryKeys.upNextShiftPlansPrefix()),
      inv(queryKeys.myUpcomingPlans()),
      inv(['dashboard-summary']),
      inv(['business-day-list']),
      inv(['shift-transactions']),
      inv(['merchandise-handovers']),
      inv(['merchandise-sales']),
      // The Attendant Handover Report reads closed-shift handovers, so closing
      // a shift (or correcting one) changes it within the same session.
      inv(['attendant-handover-report']),
      // Shift Cash Variance reads closed-shift summaries & denomination counts.
      inv(['shift-cash-variance-report']),
      // POS Reconciliation reads closed-shift summaries, terminal entries & settlements.
      inv(['pos-reconciliation-report']),
      // Cash Book reads office money and shift cash from the station ledger.
      inv(['cash-book-report']),
      // Day Book joins forecourt sales and office/stock vouchers for one date.
      inv(['day-book-report']),
      // Expense Report reads Expenses, expense heads, and Funding Accounts.
      inv(queryKeys.expenseReportPrefix()),
      // Income Report reads Income, income heads, and Funding Accounts.
      inv(queryKeys.incomeReportPrefix()),
      // Ledger Report reads money, party, expense and income postings.
      inv(queryKeys.ledgerReportPrefix()),
      // Decantation Report: measurements and invoice settlement move it.
      inv(['decantation-report']),
      // Product-wise Sales: closing shifts and product sales move it.
      inv(['product-sales-report']),
      // Product-wise Purchases: recorded purchases move it; supplier payments are excluded.
      inv(queryKeys.productPurchasesReportPrefix()),
      // GSTR-1: GST product sales, invoices, and GST income move it.
      inv(queryKeys.gstr1ReportPrefix()),
      // GSTR-3B: outward GST + product-purchase ITC move it.
      inv(queryKeys.gstr3bReportPrefix()),
      // Stock Statement: sales, purchases, decantations and stock counts move it.
      inv(['stock-statement-report']),
      // Tank Variation: decantations, sales, and daily tank dips move it.
      inv(['tank-variation-report']),
      // Daily Debtors & Payables: credit sales, collections, purchases and supplier payments move it.
      inv(['daily-debtors-payables-report']),
      // Insights read sealed days; closing a Business Day adds one to the range.
      inv(['insights-sales']),
      // ...and so do the part 2 blocks: closed-day Shift Summaries, Tank Dips and
      // Credit Sales move with a close, Collections (Entry Date) with a collection.
      inv(['insights-attendant-variance']),
      inv(['insights-stock-loss']),
      inv(['insights-credit-health']),
      // ...and the part 3 blocks (#834): margin and expenses by category / ratio.
      inv(['insights-margin']),
      inv(['insights-expenses']),
      // Business Day cockpit + P&L read the live DSSR preview — refresh it too.
      inv(['dssr']),
      inv(['dssr-preview']),
      // Closing a Business Day writes its snapshot: the mobile Home's 7-day trend reads the range.
      inv(['dssr-range']),
      inv(['expenses']),
      inv(['income']),
      inv(['purchases']),
      inv(['supplier-payments']),
      // Decantations and the Fuel Purchases they link to move together (#469).
      inv(['decantations']),
      inv(['linkable-purchases']),
      inv(['collections']),
      inv(['customers']),
      // Receivables are settled FIFO from the same ledger as a customer's balance,
      // and the statement reads it: a credit sale or collection moves both.
      inv(['receivables']),
      inv(['customer-statement']),
      // Payables are settled FIFO from the supplier ledger, like a supplier's
      // balance: a purchase or supplier payment moves them and the statement.
      inv(['payables']),
      inv(['supplier-statement']),
      // The statement drawers read the party ledgers: a record made over an open
      // statement must show in it.
      inv(['supplier-ledger']),
      inv(['customer-ledger']),
      // Money layer: account balances, statements and the Cash & Bank register all
      // move with expenses / income / collections / payments.
      inv(['financial-accounts']),
      inv(['account-ledger']),
      inv(queryKeys.financeMovementsPrefix()),
      inv(queryKeys.dailyCashBookPrefix()),
      inv(queryKeys.profitLossReportPrefix()),
      inv(['money-movements']),
      // Suppliers carry computed payable balances that move with purchases/payments,
      // and new suppliers are created from PurchasesList — keep them fresh too.
      inv(['suppliers']),
      inv(['activity-groups']),
      inv(['density-readings']),
      inv(['density-today']),
      inv(['activity-group']),
      // Tank levels (#520) live in the static stations cache (24h, persisted).
      // An Owner may change them on another device; riding this cadence picks
      // the change up on the next operational write. One GET /setup/stations.
      inv(queryKeys.stations()),
    ];
    if (stationId) {
      invalidations.push(
        inv(['inventory-status', stationId]),
        inv(['inventory-items', stationId]),
        inv(['inventory-movements', stationId]),
        inv(['inventory-variances', stationId]),
        inv(['inventory-daily-dips', stationId]),
        inv(['density-readings', stationId]),
        inv(['density-today', stationId]),
        inv(['decantation-day-close-warnings', stationId]),
      );
    }
    return Promise.all(invalidations).then(() => undefined);
  };
}

/**
 * Decantation writes (ADR 0007, #469). The write response drives the UI; the
 * operational caches refresh in the background (never awaited), so a slow
 * refetch cannot delay closing a drawer or showing success.
 */
export function useRecordDecantation(stationId: string | null | undefined) {
  const invalidate = useInvalidateOperational();
  return useMutation({
    mutationFn: (vars: {
      body: SaveDecantationBody;
      decantationId?: string;
      idempotencyKey?: string;
    }) =>
      txService.saveDecantation(vars.body, {
        decantationId: vars.decantationId,
        idempotencyKey: vars.idempotencyKey,
      }),
    onSuccess: () => {
      void invalidate(stationId);
    },
  });
}

/** Density Reading write; operational caches refresh in the background (never awaited). */
export function useRecordDensityReading(stationId: string | null | undefined) {
  const invalidate = useInvalidateOperational();
  return useMutation({
    mutationFn: (vars: { payload: RecordDensityReadingPayload; idempotencyKey?: string }) =>
      txService.recordDensity(vars.payload, { idempotencyKey: vars.idempotencyKey }),
    onSuccess: () => {
      void invalidate(stationId);
    },
  });
}

export function useLinkDecantationPurchase(stationId: string | null | undefined) {
  const invalidate = useInvalidateOperational();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: {
      decantationId: string;
      productId: string;
      purchaseId: string;
      idempotencyKey?: string;
    }) =>
      txService.linkDecantationPurchase(
        vars.decantationId,
        { productId: vars.productId, purchaseId: vars.purchaseId },
        { idempotencyKey: vars.idempotencyKey },
      ),
    onSuccess: () => {
      void invalidate(stationId);
      // Linking settles the invoice, which can move a product's weighted-average cost.
      void qc.invalidateQueries({ queryKey: ['products'] });
    },
  });
}

/** Discard a DRAFT Decantation; refreshes in the background (never awaited). */
export function useDiscardDecantation(stationId: string | null | undefined) {
  const invalidate = useInvalidateOperational();
  return useMutation({
    mutationFn: (vars: { decantationId: string }) =>
      txService.discardDecantation(vars.decantationId),
    onSuccess: () => {
      void invalidate(stationId);
    },
  });
}

export function useUnlinkDecantationPurchase(stationId: string | null | undefined) {
  const invalidate = useInvalidateOperational();
  return useMutation({
    mutationFn: (vars: { decantationId: string; productId: string }) =>
      txService.unlinkDecantationPurchase(vars.decantationId, vars.productId),
    onSuccess: () => {
      void invalidate(stationId);
    },
  });
}

/**
 * Record (or replace) an employee's Handover Product Sale for a shift (#533).
 * The answer leads the shift's Handover Product Sales list at once (#606); the
 * shift reconciliation, the lists and stock refresh in the background (never
 * awaited).
 */
export function useRecordHandoverProductSale(stationId: string | null | undefined) {
  const invalidate = useInvalidateOperational();
  const qc = useQueryClient();
  return useMutation({
    mutationKey: mutationKeys.handoverProductSale(),
    mutationFn: (vars: {
      shiftId: string;
      payload: {
        attendantId?: string;
        lines: { productId: string; quantity: number }[];
        nonCashAmount?: number;
      };
      idempotencyKey: string;
      /** Names the list shows that the answer does not carry. */
      labels?: SaleLabels;
    }): Promise<SaleAnswer> =>
      txService.recordMerchandiseHandover(vars.shiftId, vars.payload, {
        idempotencyKey: vars.idempotencyKey,
      }),
    onSuccess: (answer, vars) => {
      if (answer?.sale && vars.labels) {
        const row = handoverProductSaleRow(answer, vars.labels);
        patchQueryData<{ id: string; attendantId?: string | null }[]>(
          qc,
          queryKeys.merchandiseHandovers(vars.shiftId),
          (list) => withHandoverProductSale(list, row),
        );
      }
      void invalidate(stationId);
    },
  });
}

/** Remove a Handover Product Sale (restores its stock); leaves the list at once, refreshes in the background. */
export function useDeleteHandoverProductSale(stationId: string | null | undefined) {
  const invalidate = useInvalidateOperational();
  const qc = useQueryClient();
  return useMutation({
    mutationKey: mutationKeys.deleteHandoverProductSale(),
    mutationFn: (vars: {
      saleId: string;
      shiftId?: string;
      /** The employee whose sale it is: the row's identity for its write state. */
      attendantId?: string | null;
      idempotencyKey: string;
    }) => txService.deleteMerchandiseHandover(vars.saleId, { idempotencyKey: vars.idempotencyKey }),
    onSuccess: (_answer, vars) => {
      if (vars.shiftId) {
        patchQueryData<{ id: string }[]>(qc, queryKeys.merchandiseHandovers(vars.shiftId), (list) =>
          withoutSale(list, vars.saleId),
        );
      }
      void invalidate(stationId);
    },
  });
}

/**
 * Record a Billed (quick-entry) Product Sale (#606): keyed, and the answer
 * leads the shift's Billed Sales list at once; everything else it moves
 * (attribution, stock, receivables) refreshes in the background.
 */
export function useRecordProductSale(stationId: string | null | undefined) {
  const invalidate = useInvalidateOperational();
  const qc = useQueryClient();
  return useMutation({
    mutationKey: mutationKeys.productSale(),
    mutationFn: (vars: {
      payload: Parameters<CloudTransactionService['recordSale']>[0];
      idempotencyKey: string;
      labels?: SaleLabels;
    }): Promise<SaleAnswer> =>
      txService.recordSale(vars.payload, { idempotencyKey: vars.idempotencyKey }),
    onSuccess: (answer, vars) => {
      if (answer?.sale && vars.labels) {
        const row = billedSaleRow(answer, vars.labels);
        patchQueryData<{ id: string }[]>(
          qc,
          queryKeys.merchandiseSales(vars.payload.shiftId),
          (list) => withBilledSale(list, row),
        );
      }
      // The seller's Product sales row confirms it (#606).
      flashRows([answer?.sale?.attendantId]);
      void invalidate(stationId);
    },
  });
}

/**
 * Update an OPEN shift's setup (opening floats, attendant assignments, POS
 * terminal links). Patches server-returned figures into the cached shift status
 * synchronously and starts operational invalidation in the background (#841).
 */
export function useUpdateOpenShiftSetupMutation(stationId: string | null | undefined) {
  const invalidate = useInvalidateOperational();
  const qc = useQueryClient();
  return useMutation({
    mutationKey: mutationKeys.updateOpenShiftSetup(),
    mutationFn: (vars: {
      shiftId: string;
      payload: UpdateOpenShiftSetupPayload;
      idempotencyKey?: string;
      labels?: { staffNames?: Map<string, string> };
    }): Promise<UpdateOpenShiftSetupResult> =>
      shiftService.updateShiftSetup(vars.shiftId, vars.payload, {
        idempotencyKey: vars.idempotencyKey,
      }),
    // Synchronous on purpose (pump-data-caching rule 6).
    onSuccess: (answer, vars) => {
      if (stationId) {
        patchQueryData<ShiftStatusSlice>(qc, queryKeys.shiftStatus(stationId, false), (status) =>
          withUpdatedOpenShiftSetup(status, answer, vars.labels),
        );
        patchQueryData<ShiftStatusSlice>(qc, queryKeys.shiftStatus(stationId, true), (status) =>
          withUpdatedShiftSetupResources(status, answer),
        );
        if ((answer.updatedOpeningReadings?.length ?? 0) > 0) {
          void qc.invalidateQueries({ queryKey: queryKeys.nozzles(stationId) });
        }
      }
      void invalidate(stationId);
    },
  });
}

/**
 * Cancel an empty (zero-state) OPEN shift. Invalidates operational queries in
 * the background without gating success feedback on the refetch (#841).
 */
export function useCancelShiftMutation(stationId: string | null | undefined) {
  const invalidate = useInvalidateOperational();
  const qc = useQueryClient();
  return useMutation({
    mutationKey: mutationKeys.cancelShift(),
    mutationFn: (vars: {
      shiftId: string;
      payload: CancelShiftPayload;
      idempotencyKey?: string;
    }): Promise<CancelShiftResult> =>
      shiftService.cancelShift(vars.shiftId, vars.payload, {
        idempotencyKey: vars.idempotencyKey,
      }),
    // Synchronous on purpose (pump-data-caching rule 6).
    onSuccess: (_answer, vars) => {
      if (stationId) {
        patchQueryData<ShiftStatusSlice>(qc, queryKeys.shiftStatus(stationId, false), (status) =>
          withCancelledActiveShift(status, vars.shiftId),
        );
        patchQueryData<ShiftStatusSlice>(qc, queryKeys.shiftStatus(stationId, true), (status) =>
          withCancelledActiveShift(status, vars.shiftId),
        );
      }
      void invalidate(stationId);
    },
  });
}

function invalidateShiftPlanQueries(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: queryKeys.shiftPlansPrefix() });
  void qc.invalidateQueries({ queryKey: queryKeys.upNextShiftPlansPrefix() });
  void qc.invalidateQueries({ queryKey: queryKeys.myUpcomingPlans() });
}

export function useCreateShiftPlanMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: {
      body: CreateShiftPlanBody;
      idempotencyKey?: string;
    }): Promise<ShiftPlanMutationResponse> =>
      shiftService.createShiftPlan(vars.body, { idempotencyKey: vars.idempotencyKey }),
    // Synchronous on purpose (pump-data-caching rule 6).
    onSuccess: () => {
      invalidateShiftPlanQueries(qc);
    },
  });
}

export function useUpdateShiftPlanMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: {
      planId: string;
      body: UpdateShiftPlanBody;
    }): Promise<ShiftPlanMutationResponse> => shiftService.updateShiftPlan(vars.planId, vars.body),
    // Synchronous on purpose (pump-data-caching rule 6).
    onSuccess: () => {
      invalidateShiftPlanQueries(qc);
    },
  });
}

export function useDeleteShiftPlanMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (planId: string): Promise<ArchiveShiftPlanResponse> =>
      shiftService.deleteShiftPlan(planId),
    // Synchronous on purpose (pump-data-caching rule 6).
    onSuccess: () => {
      invalidateShiftPlanQueries(qc);
    },
  });
}

export function useCopyShiftPlansMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: {
      body: CopyShiftPlansBody;
      idempotencyKey?: string;
    }): Promise<CopyShiftPlansResponse> =>
      shiftService.copyShiftPlans(vars.body, { idempotencyKey: vars.idempotencyKey }),
    // Synchronous on purpose (pump-data-caching rule 6).
    onSuccess: () => {
      invalidateShiftPlanQueries(qc);
    },
  });
}

export function useDensityTodaySummary(
  stationId: string | null | undefined,
  businessDate?: string,
  options?: Omit<UseQueryOptions<DensityTodaySummary, Error>, 'queryKey' | 'queryFn'>,
) {
  return useQuery({
    queryKey: queryKeys.densityToday(stationId ?? '', businessDate ?? ''),
    queryFn: () => txService.getDensityTodaySummary({ stationId: stationId!, businessDate }),
    enabled: Boolean(stationId),
    staleTime: 30_000,
    gcTime: 10 * 60_000,
    ...options,
  });
}

export function useDensityReadings(
  stationId: string | null | undefined,
  params: {
    productId?: string;
    from?: string;
    to?: string;
    kind?: string;
    limit?: number;
  } = {},
  options?: Omit<UseQueryOptions<DensityReadingWithContext[], Error>, 'queryKey' | 'queryFn'>,
) {
  return useQuery({
    queryKey: queryKeys.densityReadings(
      stationId ?? '',
      params.productId ?? '',
      params.from ?? '',
      params.to ?? '',
      params.kind ?? '',
      params.limit ?? 500,
    ),
    queryFn: () =>
      txService.getDensityReadings({
        stationId: stationId!,
        productId: params.productId,
        from: params.from,
        to: params.to,
        kind: params.kind,
        limit: params.limit,
      }),
    enabled: Boolean(stationId),
    staleTime: 30_000,
    gcTime: 10 * 60_000,
    ...options,
  });
}
