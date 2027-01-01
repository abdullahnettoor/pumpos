import {
  Role,
  ShiftState,
  SyncStatus,
  DocumentType,
  ProductType,
  InventoryType,
  TaxCategory,
  ProductTaxConfig,
  CustomerType,
  TransactionType,
  MovementType,
  ExpenseStatus,
  Weekday,
} from './core.js';
import type { DashboardOpenShift } from './shift-status.js';
import type {
  DecantationSettings,
  DecantationSettingsInput,
} from '../utils/decantation-settings.js';
import type { HeadNature } from '../utils/head-nature.js';

export interface BaseMetadata {
  id: string;
  organizationId: string;
  stationId?: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy?: string | null;
  updatedBy?: string | null;
  version: number;
}

export interface Organization {
  id: string;
  name: string;
  /** Typed Product Plan key; see `ProductPlanKey` in `types/access.ts`. */
  subscriptionPlan: string;
  /** Typed Subscription Status; see `SubscriptionStatus` in `types/access.ts`. */
  subscriptionStatus: string;
  /** Instant access is paid through, or null. */
  accessUntil?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Owner-editable legal and contact details, stored in `organizations.metadata`. */
export interface OrganizationProfileMetadata {
  legalName?: string | null;
  gstin?: string | null;
  pan?: string | null;
  stateCode?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
}

/**
 * Plan and billing columns of an Organization. `GET /organization` sends them
 * only to Owners and Managers (#616); every other Role gets the profile alone.
 */
export interface OrganizationCommercialDetail {
  subscriptionPlan: string;
  subscriptionStatus: string;
  accessUntil: string | null;
  isDemo: boolean;
  demoExpiresAt: string | null;
  suspendedAt: string | null;
}

/** The role-shaped `GET /organization` payload (#616). */
export type OrganizationPayload = {
  id: string;
  name: string;
  metadata: OrganizationProfileMetadata;
  createdAt: string;
  updatedAt: string;
} & Partial<OrganizationCommercialDetail>;

export interface OperatingDaySchedule {
  day: Weekday;
  isOpen: boolean;
  openTime: string;
  closeTime: string;
}

export interface WeeklyOperatingSchedule {
  isTwentyFourSeven: boolean;
  days: OperatingDaySchedule[];
}

export interface PendingOpeningStockSeed {
  tankId: string;
  productId: string;
  quantity: number;
}

/** Letterhead / legal identity for branded reports & GST invoices. */
export interface StationLegalInfo {
  legalName?: string;
  gstin?: string;
  stateCode?: string;
  addressLine?: string;
  pincode?: string;
  roCode?: string; // retail-outlet / dealer code
  contact?: string;
}

export interface StationSettings extends Omit<Partial<DecantationSettings>, 'densitySpecBands'> {
  shift_grace_minutes: number;
  shift_lock_grace_days: number;
  offline_warning_days: number;
  offline_critical_days: number;
  business_day_starts_at?: string;
  timezone?: string;
  operating_schedule?: WeeklyOperatingSchedule | null;
  pending_opening_stock_seed?: PendingOpeningStockSeed[] | null;
  legal?: StationLegalInfo | null;
  /** Oil marketing company brand the outlet operates under (display only). */
  fuel_brand?: string | null;
  /** Optional uploaded logo as a data URL (base64). Shown on report letterhead. */
  logo_data_url?: string | null;
  /** Per-document enabled report sections (ordered). Falls back to defaults. */
  report_config?: {
    shiftSummary?: string[];
    dssr?: string[];
    attendantReport?: string[];
    paper?: 'A4' | 'LETTER';
    showLogo?: boolean;
    showStationLogo?: boolean;
  } | null;
  densitySpecBands?: DecantationSettingsInput['densitySpecBands'];
}

export interface Station {
  id: string;
  organizationId: string;
  name: string;
  code: string;
  address?: string | null;
  phone?: string | null;
  settings: StationSettings;
  onboardingStatus: 'NOT_STARTED' | 'IN_PROGRESS' | 'READY_FOR_OPERATIONS';
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OnboardingStationDraft {
  name: string;
  code: string;
  address?: string | null;
  phone?: string | null;
  shiftGraceMinutes: number;
  timezone: string;
}

export interface OnboardingBusinessRulesDraft {
  businessDayStartsAt: string;
  operatingSchedule: WeeklyOperatingSchedule;
}

export interface OnboardingProductDraft {
  draftId: string;
  name: string;
  code: string;
  productType: 'FUEL';
  stockTracked: boolean;
  isTaxable: boolean;
  /**
   * Tax treatment persisted for the provisioned product. Fuel is priced outside
   * GST and settled under state VAT, so onboarding fuels carry `FUEL_VAT` — not
   * a 0% GST product (#133).
   */
  taxCategory: TaxCategory;
  unit: string;
  /**
   * Shaped to match {@link taxCategory}: `FUEL_VAT` uses `vat_rate`, GST uses
   * `gst_rate`/`cess`. Mixing a `gst_rate` into a `FUEL_VAT` draft is a
   * misclassification that provisioning normalizes away.
   */
  taxConfig: ProductTaxConfig;
  isActive: boolean;
  currentPrice: number;
}

export interface OnboardingTankDraft {
  draftId: string;
  name: string;
  productDraftId: string;
  capacity: number;
  openingQuantity: number;
  /** Landed purchase rate per unit for the opening stock; seeds cost_basis. */
  openingCostRate?: number;
}

export interface OnboardingDispenserDraft {
  draftId: string;
  name: string;
  code: string;
  status: 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE';
}

export interface OnboardingNozzleDraft {
  draftId: string;
  dispenserDraftId: string;
  tankDraftId: string;
  productDraftId: string;
  name: string;
  openingReading: number;
}

export interface OnboardingShiftTemplateDraft {
  draftId: string;
  name: string;
  startTime: string;
  endTime: string;
  isActive: boolean;
}

export interface OnboardingPaymentTerminalDraft {
  draftId: string;
  label: string;
  provider: string;
  terminalCode: string;
  supportsCard: boolean;
  supportsUpi: boolean;
}

export interface OnboardingDraft {
  station: OnboardingStationDraft;
  businessRules: OnboardingBusinessRulesDraft;
  products: OnboardingProductDraft[];
  tanks: OnboardingTankDraft[];
  dispensers: OnboardingDispenserDraft[];
  nozzles: OnboardingNozzleDraft[];
  shiftTemplates: OnboardingShiftTemplateDraft[];
  paymentTerminals: OnboardingPaymentTerminalDraft[];
}

export interface FinalizeOnboardingPayload {
  draft: OnboardingDraft;
}

export interface FinalizeOnboardingResult {
  station: Station;
  summary: {
    productCount: number;
    tankCount: number;
    dispenserCount: number;
    nozzleCount: number;
    shiftTemplateCount: number;
    paymentTerminalCount: number;
  };
}

export interface DocumentSequence {
  id: string;
  organizationId: string;
  documentType: DocumentType;
  currentNumber: number;
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: string;
  organizationId: string;
  authUserId?: string | null; // Supabase auth user reference
  fullName: string;
  email: string;
  phone?: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt: string;
  updatedAt: string;
}

export interface UserRole {
  id: string;
  userId: string;
  role: Role;
  createdAt: string;
}

export interface UserStationAssignment {
  id: string;
  userId: string;
  stationId: string;
  createdAt: string;
}

export interface Tank {
  id: string;
  organizationId: string;
  stationId: string;
  name: string;
  productId: string;
  capacity: number; // in Liters
  status: 'ACTIVE' | 'INACTIVE';
  createdAt: string;
  updatedAt: string;
}

export interface DispenserUnit {
  id: string;
  organizationId: string;
  stationId: string;
  name: string;
  code: string;
  status: 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE';
  createdAt: string;
  updatedAt: string;
}

export interface Nozzle {
  id: string;
  organizationId: string;
  stationId: string;
  duId: string;
  tankId: string;
  productId: string;
  name: string;
  currentReading: number;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentTerminal {
  id: string;
  organizationId: string;
  stationId: string;
  label: string;
  provider: string | null;
  terminalCode: string | null;
  supportsCard: boolean;
  supportsUpi: boolean;
  clearingAccountId?: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Product {
  id: string;
  organizationId: string;
  name: string;
  code: string;
  productType: ProductType;
  inventoryType: InventoryType;
  stockTracked: boolean;
  isTaxable: boolean;
  taxCategory: TaxCategory;
  unit: string;
  brand?: string | null;
  category?: string | null;
  sellingPrice?: string | number | null;
  /** Stock level that flags the product Below reorder (#727). */
  reorderLevel?: string | number | null;
  /** Per-product stock variance tolerance as a % of sales (default 0.5, #728). */
  varianceTolerancePct?: string | number;
  /** Rolling weighted-average landed cost per unit; drives COGS / margin. */
  costBasis?: string | number | null;
  taxConfig: ProductTaxConfig;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ShiftTemplate {
  id: string;
  organizationId: string;
  name: string;
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  isActive: boolean;
}

export interface Shift {
  id: string;
  organizationId: string;
  stationId: string;
  shiftTemplateId: string;
  status: ShiftState;
  openedBy: string;
  openedAt: string;
  closedBy?: string | null;
  closedAt?: string | null;
  lockedAt?: string | null;
  openingCash: number;
  closingCash?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShiftOpenPayload {
  stationId: string;
  shiftTemplateId: string;
  openingCash: number;
  /** Business day this shift anchors to (YYYY-MM-DD). Defaults to today. */
  businessDate?: string;
  /** Originating Shift Plan id when opening via the 1-click Planning bridge (#902/#903). */
  planId?: string;
  staffAssignments?: { userId: string; duId: string }[];
  initialReadings?: { nozzleId: string; openingReading: number }[];
}

export interface ShiftClosePayload {
  closingCash: number;
  /** Note and coin counts behind the office safe count. */
  denominationCount?: Record<string, number>;
  nozzleReadings: { nozzleId: string; closingReading: number }[];
  /** Cash Drops recorded at close (#287). Name a Drawer (attendantId + duId)
   *  to reduce that Drawer's expected cash; omit both to reduce office cash. */
  closeCashDrops?: { attendantId?: string | null; duId?: string | null; amount: number }[];
}

export interface ShiftDashboardSummary {
  activeShifts: DashboardOpenShift[];
  lastShift: (Shift & { templateName: string; closedByName: string }) | null;
  /** Shift-close snapshot for `lastShift` (was misnamed `lastDssr`). */
  lastShiftSummary: ShiftSummarySnapshot | null;
  canReopenLastShift: boolean;
  gracePeriodExpiresAt?: string | null;
}

export interface ShiftStaffAssignment {
  id: string;
  shiftId: string;
  userId: string;
  duId: string;
  /** Opening Float issued at shift open (decimal string from the API). */
  openingFloat?: number | string | null;
  assignedAt: string;
}

export interface NozzleReading {
  id: string;
  shiftId: string;
  nozzleId: string;
  openingReading: number;
  closingReading: number;
  volumeSold: number;
  createdAt: string;
}

/** How a customer settles: a running account, or by the end of the Business Day. */
export type SettlementCycle = 'OPEN' | 'EOD';

export interface Customer {
  id: string;
  organizationId: string;
  stationId?: string | null;
  customerType: CustomerType;
  name: string;
  phone?: string | null;
  creditLimit?: number | null;
  creditDays?: number | null;
  fleetCode?: string | null;
  settlementCycle?: SettlementCycle;
  metadata?: Record<string, any> | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerTransaction {
  id: string;
  shiftId: string;
  customerId: string;
  transactionType: TransactionType;
  amount: number;
  referenceType?: string | null;
  referenceId?: string | null;
  notes?: string | null;
  createdAt: string;
}

export interface Supplier {
  id: string;
  organizationId: string;
  stationId?: string | null;
  name: string;
  phone?: string | null;
  creditDays?: number | null;
  metadata?: {
    gst_number?: string;
    vendor_code?: string;
  } | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierTransaction {
  id: string;
  shiftId: string;
  supplierId: string;
  transactionType: TransactionType;
  amount: number;
  referenceType?: string | null;
  referenceId?: string | null;
  notes?: string | null;
  createdAt: string;
}

export interface Sale {
  id: string;
  documentNumber: string;
  shiftId: string;
  saleType: 'Fuel' | 'Product' | 'Mixed' | 'Credit';
  customerId?: string | null;
  subtotalAmount: number;
  taxAmount: number;
  totalAmount: number;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SaleItem {
  id: string;
  saleId: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  taxAmount: number;
  lineTotal: number;
  createdAt: string;
}

export interface StockMovement {
  id: string;
  shiftId: string;
  productId: string;
  movementType: MovementType;
  quantity: number; // Positive for additions, negative for reductions
  referenceType?: string | null;
  referenceId?: string | null;
  notes?: string | null;
  createdAt: string;
}

export interface StockVariance {
  id: string;
  shiftId: string;
  productId: string;
  expectedQuantity: number;
  actualQuantity: number;
  varianceQuantity: number;
  reason?: string | null;
  note?: string | null;
  approvedBy?: string | null;
  createdAt: string;
}

export interface ExpenseCategory {
  id: string;
  organizationId: string;
  name: string;
  /** Legacy alias; kind is canonical for category classification. */
  nature: HeadNature;
  kind: HeadNature;
  isSystem: boolean;
}

export interface IncomeCategory {
  id: string;
  organizationId: string;
  name: string;
  /** Legacy alias; kind is canonical for category classification. */
  nature: HeadNature;
  kind: HeadNature;
  taxConfig: Record<string, unknown> | null;
  isSystem: boolean;
  isActive: boolean;
}

export interface Expense {
  id: string;
  shiftId: string;
  categoryId: string;
  amount: number;
  description?: string | null;
  parentExpenseId?: string | null;
  adjustmentReason?: string | null;
  status: ExpenseStatus;
  createdAt: string;
  updatedAt: string;
}

export interface Collection {
  id: string;
  documentNumber: string;
  shiftId: string;
  customerId: string;
  amount: number;
  paymentMethod: string;
  notes?: string | null;
  createdAt: string;
}

export interface Purchase {
  id: string;
  documentNumber: string;
  supplierId: string;
  invoiceNumber?: string | null;
  amount: number;
  notes?: string | null;
  createdAt: string;
}

/**
 * The snapshot written when a **shift** is closed. Not a DSSR: a DSSR
 * (`dssr_snapshots`) is the business-day-close snapshot and is keyed by
 * station + business date, not by shift.
 */
export interface ShiftSummarySnapshot {
  id: string;
  shiftId: string;
  snapshotData: Record<string, any>;
  generatedAt: string;
}

export interface AuditLog {
  id: string;
  organizationId: string;
  stationId?: string | null;
  entityType: string;
  entityId: string;
  action: string;
  beforeData?: Record<string, any> | null;
  afterData?: Record<string, any> | null;
  performedBy: string;
  performedAt: string;
}

export interface BusinessEvent {
  id: string;
  eventId: string;
  eventType: string;
  organizationId: string;
  stationId?: string | null;
  entityType: string;
  entityId: string;
  payload: Record<string, any>;
  occurredAt: string;
}

export interface SyncEvent {
  eventId: string;
  eventType: string;
  entityType: string;
  entityId: string;
  payload: Record<string, any>;
  status: SyncStatus;
  retryCount: number;
  createdAt: string;
  syncedAt?: string | null;
}

export interface ExpensePayload {
  shiftId: string;
  categoryId: string;
  amount: number;
  description?: string;
}

export interface PurchasePayload {
  supplierId: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  invoiceNumber?: string;
  notes?: string;
}

export interface CollectionPayload {
  shiftId: string;
  customerId?: string; // Optional if walk-in, required for credit customer
  amount: number;
  paymentMethod: 'Cash' | 'Card' | 'UPI' | 'Credit';
  notes?: string;
}
