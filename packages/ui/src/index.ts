export * from './components/SyncIndicator.js';
export * from './components/AppShell.js';
export { ApplicationShell } from './boot/ApplicationShell.js';
export { QuickEntryHost } from './quick-entry/QuickEntryHost.js';
export { openQuickEntry, closeQuickEntry, useQuickEntry } from './quick-entry/store.js';
export type { QuickEntryType, QuickEntryState } from './quick-entry/store.js';
export { publishNavIntent, clearNavIntent, useNavIntent } from './nav-intent/store.js';
export type { NavIntent } from './nav-intent/store.js';
export { useRoutePath } from './nav-intent/useRoutePath.js';
export {
  ROUTES,
  LEGACY_ROUTES,
  resolveRoute,
  pageRoute,
  accountRoute,
  parseAccountRoute,
  PRODUCT_SALES_ROUTE,
  productSalesRoute,
  parseProductSalesRoute,
  STOCK_STATEMENT_ROUTE,
  stockStatementRoute,
  parseStockStatementRoute,
  TANK_VARIATION_ROUTE,
  tankVariationRoute,
  parseTankVariationRoute,
  navTarget,
  NAV_PAGES,
  NAV_GROUPS,
} from './nav-intent/routes.js';
export type { RoutePath, NavPage, RouteRange } from './nav-intent/routes.js';
export type { RouteNavigate } from './nav-intent/useRoutePath.js';
export * from './components/Drawer.js';
export { ErrorBoundary } from './components/ErrorBoundary.js';
export { Login } from './components/Auth/Login.js';
export { AcceptInvite } from './components/Auth/AcceptInvite.js';
export { OnboardingWizard } from './components/StationSetup/OnboardingWizard.js';
export { WebOnboardingNotice } from './components/StationSetup/WebOnboardingNotice.js';
export type { WebOnboardingNoticeProps } from './components/StationSetup/WebOnboardingNotice.js';
export { isDesktopApp, openExternal, setExternalOpener } from './utils/platform.js';
export { setDesktopTitleBar } from './utils/desktopTitleBar.js';
export type {
  DesktopTitleBar,
  DesktopWindowControls,
  DesktopWindowState,
} from './utils/desktopTitleBar.js';
export { clearStoredOnboardingDraft } from './components/StationSetup/onboardingDraft.js';
export { StationOverview } from './components/StationSetup/StationOverview.js';
export { OrganizationOverview } from './components/Organization/OrganizationOverview.js';
export { FuelPricingPanel } from './components/StationSetup/FuelPricingPanel.js';
export { DashboardOverview } from './components/Dashboard/DashboardOverview.js';
export { ShiftsManagement } from './components/Shifts/ShiftsManagement.js';
export { ShiftSummaryView } from './components/Shifts/ShiftSummaryView.js';
export { ShiftTransactionsPanel } from './components/Shifts/ShiftTransactionsPanel.js';
export { ExpensesList } from './components/ExpensesList.js';
export { IncomeList } from './components/IncomeList.js';
export { PurchasesList } from './components/PurchasesList.js';
export { CustomersList } from './components/CustomersList.js';
export { InventoryList } from './components/InventoryList.js';
export { AccountsPanel } from './components/finance/AccountsPanel.js';
export { AccountStatement } from './components/finance/AccountStatement.js';
export type { AccountStatementProps } from './components/finance/AccountStatement.js';
export { AccountTypeChip } from './components/finance/AccountTypeChip.js';
export { InsightsPage } from './components/Insights/InsightsPage.js';
export { ReportsOverview } from './components/ReportsOverview.js';
export { supabase } from './services/supabase.js';
export {
  startSession,
  bootstrapSession,
  subscribeToSessionChanges,
} from './services/auth/sessionBootstrap.js';
export type { SessionReader, StoredSession } from './services/auth/sessionBootstrap.js';
export {
  setTokenSource,
  getAccessToken,
  refreshAccessToken,
  resetAuthTokenState,
} from './services/auth/tokenStore.js';
export type { TokenSource } from './services/auth/tokenStore.js';
export {
  createSupabaseTokenSource,
  installSupabaseTokenSource,
  keepSessionFresh,
} from './services/auth/supabaseTokenSource.js';
export type { SessionTokenClient } from './services/auth/supabaseTokenSource.js';

export * from './services/cloud.js';
export {
  exportReactPdf,
  printReactPdf,
  outputReactPdf,
  setPdfSaver,
  setPdfPrinter,
} from './services/exportPdf.js';
export type { PdfSaver, PdfPrinter, PdfOutput } from './services/exportPdf.js';
export { exportCsv, setFileSaver, toCsv } from './services/exportCsv.js';
export type { CsvCell, CsvColumn, FileSaver } from './services/exportCsv.js';
export {
  DEFAULT_SHIFT_SUMMARY_CONFIG,
  DEFAULT_DSSR_CONFIG,
  SHIFT_SUMMARY_SECTION_LABELS,
  DSSR_SECTION_LABELS,
  paperFromStation,
} from './services/reports/reportConfig.js';
export { letterheadFromStation } from './services/reports/letterhead.js';
export {
  generateDssrPdf,
  generateShiftSummaryPdf,
  generateStatementPdf,
} from './services/reports/generate.js';
export {
  ADVANCE_NOTE,
  PARTY_STATEMENT_WORDING,
  customerStatementParty,
  dateOf,
  dayLabel,
  deltaOf,
  describeLedgerRow,
  fullDayLabel,
  monthLabel,
  legacyPartyStatementDoc,
  partyLedgerStatement,
  partyStatementDoc,
  statementFilePrefix,
  supplierStatementParty,
} from './services/reports/partyStatement.js';
export type {
  LedgerRow,
  PartyKind,
  PartyStatementDoc,
  PartyStatementInput,
  StatementCustomer,
  StatementSupplier,
} from './services/reports/partyStatement.js';
export { fileSlug, ledgerFileName } from './services/reports/ledgerFileName.js';
export { ledgerQuantityLabel, unitLabel } from './utils/ledgerQuantity.js';
export type { LedgerQuantity } from './utils/ledgerQuantity.js';
export * from './statement/index.js';
export { DesignSystem } from './components/DesignSystem.js';

// Data layer (TanStack Query) + shared primitives
export * from './access/CapabilityGate.js';
export * from './access/SubscriptionNotice.js';
export * from './query/queryClient.js';
export * from './query/hooks.js';
export * from './query/handoverMutation.js';
export * from './components/Shifts/handoverExpenses.js';
export { HandoverExpensesEditor } from './components/Shifts/HandoverExpensesEditor.js';
export * from './query/stockCountMutation.js';
export { patchUsersWithAppAccess } from './query/teamMemberPatches.js';
export { useStationAlerts } from './query/useStationAlerts.js';
export type { StationAlert, AlertSeverity } from './query/useStationAlerts.js';
export { PageFrame } from './components/page-frame/index.js';
export type { PageFrameProps } from './components/page-frame/index.js';
export { DataTable } from './components/primitives/DataTable.js';
export type { DataTableProps } from './components/primitives/DataTable.js';
export { Tabs, tabPanelProps } from './pump-ds/tabs/index.js';
export type { TabsProps, TabItem, TabTone } from './pump-ds/tabs/index.js';
export { ConfirmProvider, useConfirm } from './components/primitives/ConfirmDialog.js';
export type { ConfirmOptions } from './components/primitives/ConfirmDialog.js';
export { ToastProvider, useToast, withNextStep } from './components/primitives/ToastProvider.js';
export type {
  ToastApi,
  ToastVariant,
  ToastOptions,
  ToastAction,
} from './components/primitives/ToastProvider.js';
export { Skeleton, SkeletonGrid } from './pump-ds/skeleton/index.js';
export type { SkeletonProps, SkeletonGridProps } from './pump-ds/skeleton/index.js';
export {
  Field,
  TextInput,
  NumberInput,
  MoneyInput,
  Textarea,
  Select,
  DateField,
} from './components/primitives/Field.js';
export type {
  FieldProps,
  TextInputProps,
  NumberInputProps,
  TextareaProps,
  SelectProps,
} from './components/primitives/Field.js';
export { computeRange } from './pump-ds/date-range/index.js';
export type { DateRange, RangePreset, RangeClock } from './pump-ds/date-range/index.js';
export { Checkbox, Switch } from './components/primitives/Toggle.js';
export type { CheckboxProps, SwitchProps } from './components/primitives/Toggle.js';
export { Tooltip, TooltipProvider } from './components/primitives/Tooltip.js';
export type { TooltipProps } from './components/primitives/Tooltip.js';
export { InfoTip } from './components/primitives/InfoTip.js';
export type { InfoTipProps } from './components/primitives/InfoTip.js';
export { Combobox } from './components/primitives/Combobox.js';
export type {
  ComboboxProps,
  ComboboxOption,
  ComboboxCreateAction,
} from './components/primitives/Combobox.js';
export { CashCountPopover } from './components/primitives/CashCountPopover.js';
export type {
  CashCountPopoverProps,
  CashBreakdown,
} from './components/primitives/CashCountPopover.js';
export {
  DensityCalculatorPopover,
  DensityCalculatorPopup,
} from './components/primitives/DensityCalculatorPopover.js';
export type { DensityCalculatorPopoverProps } from './components/primitives/DensityCalculatorPopover.js';
export { Banner } from './components/primitives/Banner.js';
export type { BannerProps, BannerSeverity } from './components/primitives/Banner.js';
export { useZodForm } from './forms/useZodForm.js';
export {
  formatMoney,
  inr,
  formatQty,
  MINUS,
  formatSignedMoney,
  signedMoneyParts,
  formatNumber,
  formatPercent,
  formatPeriodDelta,
  formatQuantity,
  formatDensity,
  formatTemperature,
  formatCompactMoney,
  formatDateSpan,
} from './utils/format.js';
export { isFeatureEnabled } from './utils/featureFlags.js';
// signedMoneyParts / FigureSign / SignedFigure: the variance vocabulary (utils/variance.ts, #518) builds on them.
export type { FigureSign, SignedFigure } from './utils/format.js';
export { MONEY_TERMS } from './utils/moneyTerms.js';
export type { MoneyTerm } from './utils/moneyTerms.js';
export { initialsOf } from './utils/initials.js';
export {
  collectionAccountTypes,
  filterFundingAccounts,
  reconcileFundingSelection,
  SUPPLIER_PAYMENT_ACCOUNT_TYPES,
  type CollectionMethod,
} from './utils/fundingAccounts.js';
export { collectionPayload, supplierPaymentPayload } from './utils/officeRecordPayloads.js';
export { accountTypeLabel } from './utils/ledgerLabels.js';
export { runTask, useRunTask } from './utils/runTask.js';
export * from './pump-ds/icon/index.js';
export * from './pump-ds/brand/index.js';
export * from './pump-ds/boot/index.js';
export * from './pump-ds/spinner/index.js';
// Used by the desktop update surface: a design-system meter instead of a
// native <progress>, and the design-system button inside its drawer.
export * from './pump-ds/meter/index.js';
// Tank stock as every tank card reads it (#603, #815): `13,000 L` over `of 20,000 L · 65%`;
// mobile's tank cards and decantation step use the same primitive and strings (#609).
export {
  TankGauge,
  stockOfCapacity,
  tankQuantity,
  type StockOfCapacity,
  type TankGaugeProps,
  type TankGaugeSize,
  type TankGaugeVariant,
} from './pump-ds/tank-gauge/index.js';
export { bookStock } from './components/inventory/decantation/bookStock.js';
export { STATUS_BAR_HEIGHT_PX } from './pump-ds/shell/index.js';
export * from './pump-ds/button/index.js';
export { EmptyState } from './pump-ds/empty-state/index.js';
// Shared with the mobile Control Room primitives (apps/mobile/src/ui).
export { Chip, StatusChip, VarianceChip } from './pump-ds/chip/index.js';
export type {
  ChipProps,
  ChipTone,
  StatusChipProps,
  VarianceChipProps,
} from './pump-ds/chip/index.js';
export { formatVariance } from './utils/variance.js';
export type { VarianceDisplay } from './utils/variance.js';
export { SegmentedControl } from './pump-ds/segmented/index.js';
export type { SegmentedControlProps, SegmentedControlOption } from './pump-ds/segmented/index.js';
export { PageHeader } from './pump-ds/page-header/index.js';
export type { PageHeaderProps } from './pump-ds/page-header/index.js';
export { SectionHeader } from './pump-ds/section-header/index.js';
export type { SectionHeaderProps } from './pump-ds/section-header/index.js';
export { DateRangeMenu } from './pump-ds/date-range/index.js';
export type { DateRangeMenuProps } from './pump-ds/date-range/index.js';
export { FilterChips } from './pump-ds/filter-chips/index.js';
export type { FilterChipsProps, FilterChipOption } from './pump-ds/filter-chips/index.js';
export { ExportMenu } from './pump-ds/export/index.js';
export type { ExportMenuProps } from './pump-ds/export/index.js';
export { ControlBar } from './pump-ds/control-bar/index.js';
export type { ControlBarProps, ControlBarSlots } from './pump-ds/control-bar/index.js';
export { DataSection, isAccessRefusal } from './pump-ds/data-section/index.js';
export type {
  DataSectionProps,
  DataSectionState,
  SectionQuery,
} from './pump-ds/data-section/index.js';

// Post-sign-in boot: the branded wait screen and the parallel resolve behind it.
export * from './boot/sessionBoot.js';
export * from './boot/bootGate.js';
export * from './boot/useSelectedStation.js';
export { StationOnboardingLockout } from './components/StationSetup/StationOnboardingLockout.js';
export type { StationOnboardingLockoutProps } from './components/StationSetup/StationOnboardingLockout.js';
export { STATION_SETUP_IN_PROGRESS } from './components/StationSetup/StationOnboardingLockout.js';

export * from './components/inventory/decantation/decantationForm.js';
export * from './components/inventory/decantation/decantationReview.js';
export { toDecantationRow } from './components/inventory/decantation/decantationRows.js';
export type { DecantationRow } from './components/inventory/decantation/decantationRows.js';
export { keepsIdempotencyKey } from './utils/idempotency.js';
export { keyForBody, newSaveKey, resetSaveKey, type SaveKey } from './utils/saveKey.js';
export { useKeyedSave, type KeyedSave } from './office-records/useKeyedSave.js';
export { DecantationReportPanel } from './components/reports/DecantationReportPanel.js';
export { ProductSalesPanel } from './components/reports/ProductSalesPanel.js';
export { StockStatementPanel } from './components/reports/StockStatementPanel.js';
export { TankVariationPanel } from './components/reports/TankVariationPanel.js';
export * from './components/inventory/density/index.js';

export * from './theme/index.js';
export {
  UnsavedChangesBar,
  UnsavedSectionsProvider,
  UnsavedSectionsBar,
  useUnsavedChangesGuard,
  useHasUnsavedChanges,
  hasUnsavedChanges,
  confirmDiscardUnsaved,
  guardLeave,
} from './pump-ds/form/index.js';
export * from './access/effectivePrincipal.js';
