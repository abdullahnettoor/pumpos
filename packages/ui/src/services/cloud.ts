import {
  IStationService,
  IProductService,
  ITankService,
  IDispenserService,
  INozzleService,
  IShiftTemplateService,
  IUserAssignmentService,
  IPaymentTerminalService,
  Station,
  Product,
  Tank,
  DispenserUnit,
  Nozzle,
  PaymentTerminal,
  ShiftTemplate,
  User,
  type Role,
  type DashboardOpenShift,
  ShiftOpenPayload,
  ShiftClosePayload,
  AttendantHandoverInput,
  type HandoverExpense,
  UpdateOpenShiftSetupBody,
  CancelShiftBody,
  FinalizeOnboardingPayload,
  FinalizeOnboardingResult,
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
  VehicleImportResult,
  VehicleImportRow,
  ExpenseReport,
  ExpenseReportQuery,
  Gstr1Report,
  Gstr1ReportQuery,
  Gstr3bReport,
  Gstr3bReportQuery,
  ProductPurchasesReport,
  ProductPurchasesReportQuery,
  IncomeReport,
  IncomeReportQuery,
  ProfitLossStatementReport,
  ProductSalesQuery,
  ProductSalesReport,
  StockStatementQuery,
  StockStatementReport,
  TankVariationQuery,
  TankVariationReport,
  DebtorsAgeingReport,
  CreditorsAgeingReport,
  DailyDebtorsPayablesReport,
  CashBookReport,
  CashBookReportFilters,
  DayBookReport,
  DayBookReportFilters,
  LedgerReportData,
  LedgerType,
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
  LinkablePurchase,
  SaveDecantationBody,
  SaveDecantationResult,
  DensityReading,
  DensityReadingWithContext,
  DensityTodaySummary,
  RecordDensityReadingPayload,
  OrganizationPayload,
  type RoleChangePreview,
  type UserPermissionsView,
  type HeadNature,
  type TankRulesSettings,
  type ShiftPlanStatus,
  type ShiftPlanConflictWarning,
  type CreateShiftPlanBody,
  type UpdateShiftPlanBody,
  type CopyShiftPlansBody,
} from '@pump/shared';
import { getAccessToken, refreshAccessToken } from './auth/tokenStore.js';

// Base API configuration. App shells should call setApiBaseUrl() at startup.
let apiBase = 'http://localhost:8787/api';

export function setApiBaseUrl(url?: string) {
  if (!url) {
    return;
  }

  let normalized = url.endsWith('/') ? url.slice(0, -1) : url;
  if (!normalized.startsWith('http://') && !normalized.startsWith('https://')) {
    normalized = `https://${normalized}`;
  }
  apiBase = `${normalized}/api`;
}

export { setAuthToken } from './auth/tokenStore.js';

export type RecordHandoverPayload = AttendantHandoverInput;

export type UpdateOpenShiftSetupPayload = UpdateOpenShiftSetupBody;

export interface UpdateOpenShiftSetupResult {
  shiftId: string;
  isZeroState: boolean;
  reason: string | null;
  staffAssignments: Array<{ duId: string; userId: string; openingFloat: number }>;
  terminalLinks: Array<{ terminalId: string; duId: string | null }>;
  recalculatedHandovers: Array<{
    id: string;
    openingFloat: string;
    expectedSales?: string;
    expectedCash: string;
    varianceAmount: string;
  }>;
  reattributedCounts: {
    handovers: number;
    sales: number;
    customerTransactions: number;
  };
  updatedOpeningReadings: Array<{
    id: string;
    nozzleId: string;
    openingReading: string;
    closingReading: string;
    volumeSold: string;
  }>;
}

export type CancelShiftPayload = CancelShiftBody;

export interface ShiftPlanAssignment {
  duId: string;
  duCode: string;
  duName: string;
  userId: string;
  userName: string;
}

export interface ShiftPlanTerminalLink {
  terminalId: string;
  terminalLabel: string;
  terminalCode: string | null;
  duId: string | null;
}

export interface ShiftPlanWithAssignments {
  id: string;
  organizationId: string;
  stationId: string;
  businessDate: string; // YYYY-MM-DD
  shiftTemplateId: string;
  templateName: string;
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  status: ShiftPlanStatus;
  openedShiftId: string | null;
  notes: string | null;
  createdBy: string;
  updatedBy: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  assignments: ShiftPlanAssignment[];
  terminalLinks: ShiftPlanTerminalLink[];
}

export interface ShiftPlansListResponse {
  plans: ShiftPlanWithAssignments[];
  warnings: ShiftPlanConflictWarning[];
}

export interface UpNextShiftPlansResponse {
  plans: ShiftPlanWithAssignments[];
}

export interface ShiftPlanMutationResponse {
  plan: ShiftPlanWithAssignments;
  warnings: ShiftPlanConflictWarning[];
}

export interface ArchiveShiftPlanResponse {
  planId: string;
  archivedAt: string;
}

export interface CopyShiftPlanNotice {
  sourcePlanId: string;
  targetDate: string;
  templateName: string;
  reason: 'SLOT_EXISTS' | 'TEMPLATE_INACTIVE' | 'NO_ACTIVE_ASSIGNMENTS';
}

export interface CopyShiftPlansResponse {
  copiedCount: number;
  skippedCount: number;
  createdPlans: ShiftPlanWithAssignments[];
  warnings: ShiftPlanConflictWarning[];
  notices: CopyShiftPlanNotice[];
}

export interface CancelledShiftSetupSnapshot {
  shiftTemplateId: string;
  businessDate: string;
  staffAssignments: Array<{ duId: string; userId: string; openingFloat: number }>;
  terminalLinks: Array<{ terminalId: string; duId: string | null }>;
}

export interface CancelShiftResult {
  shift: {
    id: string;
    status: 'CANCELLED';
    cancelledAt: string | null;
    cancelledBy: string | null;
    cancelReason: string | null;
    [key: string]: unknown;
  };
  setupSnapshot: CancelledShiftSetupSnapshot;
}

export interface RecordHandoverResult {
  handover: {
    id: string;
    shiftId: string;
    attendantId: string;
    duId: string;
    cashHandedOver: string;
    cardHandedOver: string;
    upiHandedOver: string;
    creditHandedOver: string;
    testingVolume: string;
    expectedSales: string;
    openingFloat: string;
    cashDrops: string;
    expectedCash: string;
    varianceAmount: string;
    denominationCount?: Record<string, number> | null;
    createdAt: string;
  };
  terminalEntries: Array<{
    id: string;
    handoverId: string;
    terminalId: string;
    duId: string;
    cardAmount: string;
    upiAmount: string;
    batchRef: string | null;
    createdAt: string;
  }>;
  nozzleReadings: Array<{
    id: string;
    nozzleId: string;
    openingReading: number;
    closingReading: number;
    grossVolume: number;
    testingVolume: number;
    netVolume: number;
    unitPrice: number;
    expectedSales: number;
  }>;
  expectedFuelSales: number;
  merchandiseCash: number;
  expectedSales: number;
  expectedTotal: number;
  creditSales: number;
  omcCardSales: number;
  declaredTotal: number;
  expenses: HandoverExpense[];
  drawerExpenseTotal: number;
  ownUseTotal: number;
  /** Drawer Reconciliation (ADR 0005): float + DU cash sales − drops − expenses. */
  openingFloat: number;
  cashDrops: number;
  expectedCash: number;
  /** cashHandedOver − expectedCash. */
  varianceAmount: number;
  replaced: boolean;
}

export interface DecantationDayCloseWarnings {
  pendingMeasurement: string[];
  purchaseNotLinked: { documentNumber: string; products: string[] }[];
  flagged: string[];
  /** Tanker still unloading (DRAFT Decantation): finish or discard. */
  unloading: string[];
}

export function formatDecantationWarningSummary(warnings: DecantationDayCloseWarnings): string {
  const entries: string[] = [];
  const describe = (label: string, documents: string[]) => {
    if (documents.length > 0) entries.push(`${label}: ${documents.join(', ')}`);
  };
  describe('Tanker still unloading — finish or discard', warnings.unloading ?? []);
  describe('Pending measurement', warnings.pendingMeasurement);
  if (warnings.purchaseNotLinked.length > 0) {
    entries.push(
      `Purchase not linked: ${warnings.purchaseNotLinked
        .map(({ documentNumber, products }) => `${documentNumber} (${products.join(', ')})`)
        .join(', ')}`,
    );
  }
  describe('Flagged', warnings.flagged);
  return entries.join('; ');
}

/** `GET /transactions/supplier-payments`: one Supplier Payment (an Office Record). */
export interface SupplierPaymentRow {
  id: string;
  documentNumber: string;
  stationId: string;
  supplierId: string;
  supplierName: string;
  /** Station-calendar Entry Date, `YYYY-MM-DD`. */
  entryDate: string;
  amount: string | number;
  notes: string | null;
  createdAt: string;
  /** The Funding Account the money left; null if it is unknown. */
  accountName: string | null;
  accountType: string | null;
}

export interface RecordStockCountPayload {
  stationId: string;
  actualQuantity: number;
  productId?: string;
  tankId?: string | null;
  shiftId?: string | null;
  businessDate?: string | null;
  reason?: string;
  note?: string;
}

export interface RecordStockCountResult {
  variance: {
    id: string;
    shiftId: string | null;
    businessDayId: string;
    productId: string;
    tankId: string | null;
    expectedQuantity: string;
    actualQuantity: string;
    varianceQuantity: string;
    reason: string | null;
  };
  expectedQuantity: number;
  actualQuantity: number;
  varianceQuantity: number;
  /** Advisory (e.g. DECANTATION_PENDING_OPEN_SHIFT); never blocks the dip. */
  warnings?: Array<{ code: string; message: string; documentNumbers?: string[] }>;
}

export interface DailyTankDipLatest {
  id: string;
  actualQuantity: number;
  expectedQuantity: number;
  varianceQuantity: number;
  reason: string | null;
  note: string | null;
  createdAt: string;
}

export interface DailyTankDipRow {
  tankId: string;
  tankName: string;
  productId: string;
  productName: string;
  productCode: string | null;
  productUnit: string;
  varianceTolerancePct: number;
  openingQuantity: number;
  receivedQuantity: number;
  soldQuantity: number;
  adjustedQuantity: number;
  expectedQuantity: number;
  latestDip: DailyTankDipLatest | null;
}

export interface DailyTankDipsResponse {
  businessDate: string;
  currentBusinessDate: string;
  isToday: boolean;
  businessDayStatus: 'OPEN' | 'CLOSED' | 'NOT_OPENED';
  openShiftAtStation: boolean;
  tanks: DailyTankDipRow[];
}

function getHeaders(token: string) {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

type ApiError = Error & { code?: string; details?: Record<string, any>; status?: number };

/**
 * Cloudflare terminates a Worker that exceeds its CPU budget with an HTML
 * error page (error 1102, "Worker exceeded resource limits") instead of our
 * JSON envelope. Those failures are NOT transient — retrying immediately
 * re-runs the same over-budget work and amplifies load — so they get their own
 * error code, which the query client treats as non-retryable (#148 / #113).
 */
export const RESOURCE_LIMIT = 'RESOURCE_LIMIT';

const CF_RESOURCE_LIMIT_RE = /\b1102\b|worker exceeded resource limits|exceeded\s+cpu/i;

/** True when an error is a Cloudflare resource-limit termination. */
export function isResourceLimitError(error: unknown): boolean {
  return (
    !!error && typeof error === 'object' && (error as { code?: string }).code === RESOURCE_LIMIT
  );
}

/**
 * Classify a non-JSON response body (exported for tests). A 5xx whose body
 * carries the Cloudflare resource-limit signature maps to RESOURCE_LIMIT;
 * everything else stays a generic BAD_RESPONSE.
 */
export function classifyNonJsonFailure(
  status: number,
  ok: boolean,
  bodyText: string,
): { message: string; code: string } {
  if (!ok && status >= 500 && CF_RESOURCE_LIMIT_RE.test(bodyText)) {
    return {
      message:
        'The server hit its compute limit handling this request. This is not a connectivity problem — please try again shortly.',
      code: RESOURCE_LIMIT,
    };
  }
  return {
    message: ok ? 'Unexpected empty response from the server.' : `Request failed (${status}).`,
    code: 'BAD_RESPONSE',
  };
}

/** A 401 that names a dead token — worth one refresh-and-replay. */
function isExpiredTokenError(error: ApiError) {
  return error.status === 401 && error.code === 'UNAUTHORIZED';
}

/**
 * One round trip. Returns the failure instead of throwing it so `request` can
 * decide whether it is worth a refresh-and-replay.
 */
async function attempt<T>(
  url: string,
  options: RequestInit,
  headers: Record<string, string>,
): Promise<{ ok: true; data: T } | { ok: false; error: ApiError }> {
  const fail = (message: string, code: string, status?: number) => {
    const error = new Error(message) as ApiError;
    error.code = code;
    if (status !== undefined) error.status = status;
    return { ok: false as const, error };
  };

  let response: Response;
  try {
    response = await fetch(url, { ...options, headers });
  } catch {
    return fail('Network error — please check your connection and try again.', 'NETWORK');
  }

  let res: any;
  // Clone before consuming so a non-JSON body (e.g. a Cloudflare error page)
  // can still be read as text for classification.
  const textCopy = typeof response.clone === 'function' ? response.clone() : null;
  try {
    res = await response.json();
  } catch {
    let bodyText = '';
    try {
      bodyText = (await textCopy?.text()) ?? '';
    } catch {
      /* body unavailable — classify on status alone */
    }
    const { message, code } = classifyNonJsonFailure(response.status, response.ok, bodyText);
    return fail(message, code, response.status);
  }

  if (!res.success) {
    const error = new Error(res.error?.message || 'API request failed') as ApiError;
    error.code = res.error?.code;
    error.details = res.error?.details;
    error.status = response.status;
    return { ok: false, error };
  }
  return { ok: true, data: res.data as T };
}

/**
 * Shared typed API client. Unwraps the `{ success, data }` envelope and throws a
 * typed `ApiError` (with `code`/`details`/`status`) on failures, mapping network
 * and non-JSON failures to friendly messages. Pass an `idempotencyKey` on a
 * mutation to have the server de-duplicate retries / offline replays of the same
 * logical action (its idempotency middleware caches the first response). Keys are
 * opt-in — reuse the SAME key across explicit retries of one action, or the
 * server will treat each call as distinct.
 *
 * The access token is resolved per call, and a 401 naming an expired/invalid
 * token buys exactly one session refresh and one replay — with the SAME
 * `Idempotency-Key`, so a replayed mutation cannot double-apply. Only the second
 * failure reaches the caller.
 */
async function request<T>(
  path: string,
  options: RequestInit = {},
  extras: { idempotencyKey?: string } = {},
): Promise<T> {
  const url = `${apiBase}${path}`;
  const overrides = (options.headers as Record<string, string> | undefined) ?? {};

  const buildHeaders = (token: string): Record<string, string> => {
    const headers: Record<string, string> = { ...getHeaders(token), ...overrides };
    if (extras.idempotencyKey && !headers['Idempotency-Key'] && !headers['idempotency-key']) {
      headers['Idempotency-Key'] = extras.idempotencyKey;
    }
    return headers;
  };

  const token = await getAccessToken();
  const first = await attempt<T>(url, options, buildHeaders(token));
  if (first.ok) return first.data;
  if (!isExpiredTokenError(first.error)) throw first.error;

  // Concurrent requests that hit the same expired token share this one refresh.
  const refreshed = await refreshAccessToken();
  if (!refreshed) throw first.error;

  const second = await attempt<T>(url, options, buildHeaders(refreshed));
  if (second.ok) return second.data;
  throw second.error;
}

export class CloudStationService implements IStationService {
  async getStation(id: string): Promise<Station | null> {
    const list = await request<Station[]>('/setup/stations');
    return list.find((s) => s.id === id) || null;
  }

  async getStations(): Promise<Station[]> {
    return request<Station[]>('/setup/stations');
  }

  async createStation(data: any, opts?: { idempotencyKey?: string }): Promise<Station> {
    return request<Station>(
      '/setup/stations',
      { method: 'POST', body: JSON.stringify(data) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async updateStation(id: string, data: any, opts?: { idempotencyKey?: string }): Promise<Station> {
    return request<Station>(
      `/setup/stations/${id}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  /**
   * Tank-level thresholds and tank variance limit (#690): authorized by
   * `station.tankLevels`, writes only these settings keys.
   */
  async updateStationTankRules(
    id: string,
    settings: TankRulesSettings,
    opts?: { idempotencyKey?: string },
  ): Promise<Station> {
    return request<Station>(
      `/setup/stations/${id}/tank-levels`,
      { method: 'PUT', body: JSON.stringify(settings) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async getOnboardingStatus(stationId: string): Promise<any> {
    return request<any>(`/setup/onboarding/status?stationId=${stationId}`);
  }

  async completeOnboarding(stationId: string, opts?: { idempotencyKey?: string }): Promise<any> {
    return request<any>(
      '/setup/onboarding/complete',
      { method: 'POST', body: JSON.stringify({ stationId }) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async finalizeOnboarding(
    payload: FinalizeOnboardingPayload,
    opts?: { idempotencyKey?: string },
  ): Promise<FinalizeOnboardingResult> {
    return request<FinalizeOnboardingResult>(
      '/setup/onboarding/finalize',
      { method: 'POST', body: JSON.stringify(payload) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async getCurrentSession(): Promise<any> {
    return request<any>('/session');
  }
}

export class CloudProductService implements IProductService {
  async listProducts(): Promise<Product[]> {
    return request<Product[]>('/setup/products');
  }

  async createProduct(data: any, opts?: { idempotencyKey?: string }): Promise<Product> {
    return request<Product>(
      '/setup/products',
      { method: 'POST', body: JSON.stringify(data) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async updateProduct(id: string, data: any, opts?: { idempotencyKey?: string }): Promise<Product> {
    return request<Product>(
      `/setup/products/${id}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async archiveProduct(id: string, opts?: { idempotencyKey?: string }): Promise<void> {
    await request<void>(
      `/setup/products/${id}`,
      { method: 'PUT', body: JSON.stringify({ isActive: false }) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async importProducts(
    products: any[],
    stationId?: string,
    opts?: { idempotencyKey?: string },
  ): Promise<{
    total: number;
    createdCount: number;
    created: { id: string; code: string }[];
    failed: { code?: string; name?: string; error: string }[];
  }> {
    return request(
      '/setup/products/import',
      { method: 'POST', body: JSON.stringify({ products, stationId }) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }
}

export class CloudPaymentTerminalService implements IPaymentTerminalService {
  async listTerminals(stationId: string): Promise<PaymentTerminal[]> {
    return request<PaymentTerminal[]>(`/setup/payment-terminals?stationId=${stationId}`);
  }

  async createTerminal(
    data: {
      stationId: string;
      label: string;
      provider?: string | null;
      terminalCode?: string | null;
      supportsCard?: boolean;
      supportsUpi?: boolean;
      clearingAccountId?: string | null;
    },
    opts?: { idempotencyKey?: string },
  ): Promise<PaymentTerminal> {
    return request<PaymentTerminal>(
      '/setup/payment-terminals',
      { method: 'POST', body: JSON.stringify(data) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async updateTerminal(
    id: string,
    data: Partial<{
      label: string;
      provider: string | null;
      terminalCode: string | null;
      supportsCard: boolean;
      supportsUpi: boolean;
      isActive: boolean;
      clearingAccountId: string | null;
    }>,
    opts?: { idempotencyKey?: string },
  ): Promise<PaymentTerminal> {
    return request<PaymentTerminal>(
      `/setup/payment-terminals/${id}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async deleteTerminal(id: string, opts?: { idempotencyKey?: string }): Promise<void> {
    await request<void>(
      `/setup/payment-terminals/${id}`,
      { method: 'DELETE' },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }
}

export class CloudTankService implements ITankService {
  async listTanks(stationId: string): Promise<Tank[]> {
    return request<Tank[]>(`/setup/tanks?stationId=${stationId}`);
  }

  async createTank(data: any, opts?: { idempotencyKey?: string }): Promise<Tank> {
    return request<Tank>(
      '/setup/tanks',
      { method: 'POST', body: JSON.stringify(data) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async updateTank(id: string, data: any, opts?: { idempotencyKey?: string }): Promise<Tank> {
    return request<Tank>(
      `/setup/tanks/${id}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async deleteTank(id: string, opts?: { idempotencyKey?: string }): Promise<void> {
    await request<void>(
      `/setup/tanks/${id}`,
      { method: 'DELETE' },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }
}

/** A nozzle created with its dispenser: station and dispenser come from the dispenser. */
export interface DispenserNozzleBody {
  name: string;
  tankId: string;
  productId: string;
  currentReading: number;
}

/** `POST /setup/dispensers/with-nozzles` (#591). */
export interface DispenserWithNozzlesBody {
  stationId: string;
  name: string;
  code: string;
  status: 'ACTIVE';
  nozzles: DispenserNozzleBody[];
}

export interface DispenserWithNozzles {
  dispenser: DispenserUnit;
  nozzles: Nozzle[];
}

/** One template in `POST /setup/shift-templates/batch` (#591). */
export interface ShiftTemplateBody {
  name: string;
  startTime: string;
  endTime: string;
  isActive: boolean;
}

export class CloudDispenserService implements IDispenserService {
  async listDispensers(stationId: string): Promise<DispenserUnit[]> {
    return request<DispenserUnit[]>(`/setup/dispensers?stationId=${stationId}`);
  }

  async createDispenser(data: any, opts?: { idempotencyKey?: string }): Promise<DispenserUnit> {
    return request<DispenserUnit>(
      '/setup/dispensers',
      { method: 'POST', body: JSON.stringify(data) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  /**
   * Create a dispenser and its nozzles in one request (#591), so a retry under
   * the same key cannot leave a dispenser without nozzles or add a second one.
   */
  async createDispenserWithNozzles(
    data: DispenserWithNozzlesBody,
    opts?: { idempotencyKey?: string },
  ): Promise<DispenserWithNozzles> {
    return request<DispenserWithNozzles>(
      '/setup/dispensers/with-nozzles',
      { method: 'POST', body: JSON.stringify(data) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async updateDispenser(
    id: string,
    data: any,
    opts?: { idempotencyKey?: string },
  ): Promise<DispenserUnit> {
    return request<DispenserUnit>(
      `/setup/dispensers/${id}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async deleteDispenser(id: string, opts?: { idempotencyKey?: string }): Promise<void> {
    await request<void>(
      `/setup/dispensers/${id}`,
      { method: 'DELETE' },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }
}

export class CloudNozzleService implements INozzleService {
  async listNozzles(stationId: string): Promise<Nozzle[]> {
    return request<Nozzle[]>(`/setup/nozzles?stationId=${stationId}`);
  }

  async createNozzle(data: any, opts?: { idempotencyKey?: string }): Promise<Nozzle> {
    return request<Nozzle>(
      '/setup/nozzles',
      { method: 'POST', body: JSON.stringify(data) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async updateNozzle(id: string, data: any, opts?: { idempotencyKey?: string }): Promise<Nozzle> {
    return request<Nozzle>(
      `/setup/nozzles/${id}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async deleteNozzle(id: string, opts?: { idempotencyKey?: string }): Promise<void> {
    await request<void>(
      `/setup/nozzles/${id}`,
      { method: 'DELETE' },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }
}

export class CloudShiftTemplateService implements IShiftTemplateService {
  async listTemplates(): Promise<ShiftTemplate[]> {
    return request<ShiftTemplate[]>('/setup/shift-templates');
  }

  async createTemplate(data: any, opts?: { idempotencyKey?: string }): Promise<ShiftTemplate> {
    return request<ShiftTemplate>(
      '/setup/shift-templates',
      { method: 'POST', body: JSON.stringify(data) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  /** Create several templates in one all-or-nothing request (#591). */
  async createTemplates(
    templates: ShiftTemplateBody[],
    opts?: { idempotencyKey?: string },
  ): Promise<ShiftTemplate[]> {
    return request<ShiftTemplate[]>(
      '/setup/shift-templates/batch',
      { method: 'POST', body: JSON.stringify({ templates }) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async updateTemplate(
    id: string,
    data: any,
    opts?: { idempotencyKey?: string },
  ): Promise<ShiftTemplate> {
    return request<ShiftTemplate>(
      `/setup/shift-templates/${id}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async deleteTemplate(id: string, opts?: { idempotencyKey?: string }): Promise<void> {
    await request<void>(
      `/setup/shift-templates/${id}`,
      { method: 'DELETE' },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }
}

export class CloudUserAssignmentService implements IUserAssignmentService {
  async listUsers(): Promise<(User & { role: Role })[]> {
    return request<(User & { role: Role })[]>('/setup/users');
  }

  async assignUserToStation(_userId: string, _stationId: string): Promise<void> {
    // In MVP represented as updating users station assignments
  }

  async setUserRole(_userId: string, _role: string): Promise<void> {
    // Role change
  }

  async createUser(data: any, opts?: { idempotencyKey?: string }): Promise<User> {
    return request<User>(
      '/setup/users',
      { method: 'POST', body: JSON.stringify(data) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async updateUser(
    id: string,
    data: any,
    opts?: { idempotencyKey?: string },
  ): Promise<
    User & { droppedPermissionChanges?: { granted: string[]; revoked: string[] } | null }
  > {
    return request<
      User & { droppedPermissionChanges?: { granted: string[]; revoked: string[] } | null }
    >(
      `/setup/users/${id}`,
      { method: 'PUT', body: JSON.stringify(data) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  /** Owner only. Default Permissions, stored changes and effective set for a member. */
  async getUserPermissions(id: string): Promise<UserPermissionsView> {
    return request<UserPermissionsView>(`/setup/users/${id}/permissions`);
  }

  /**
   * Owner only; needs "Custom permissions". Replaces the member's changes with
   * what is asked for (granted/revoked relative to Role defaults); the server
   * adds prerequisites, drops dependants and returns the resulting view.
   */
  async setUserPermissions(
    id: string,
    changes: { granted?: string[]; revoked?: string[] },
    opts?: { idempotencyKey?: string },
  ): Promise<UserPermissionsView> {
    return request<UserPermissionsView>(
      `/setup/users/${id}/permissions`,
      { method: 'PUT', body: JSON.stringify(changes) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  /** The Permission changes a Role change would drop; writes nothing. */
  async previewUserRoleChange(id: string, role: string): Promise<RoleChangePreview> {
    return request<RoleChangePreview>(
      `/setup/users/${id}/role-change-preview?role=${encodeURIComponent(role)}`,
    );
  }

  async resetUserPassword(
    id: string,
    password: string,
    opts?: { idempotencyKey?: string },
  ): Promise<User> {
    return request<User>(
      `/setup/users/${id}/reset-password`,
      { method: 'POST', body: JSON.stringify({ password }) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  /**
   * Give a member without a login an app login (`POST /setup/users/:id/app-access`).
   * Send exactly one of `email` or `phone`, plus the password. Resolves to the
   * member row as `GET /setup/users` returns it, now with `hasLogin: true`.
   */
  async grantAppAccess(
    id: string,
    body: { email?: string; phone?: string; password: string },
    opts?: { idempotencyKey?: string },
  ): Promise<User & { role: string; stationIds: string[]; hasLogin: boolean }> {
    return request<User & { role: string; stationIds: string[]; hasLogin: boolean }>(
      `/setup/users/${id}/app-access`,
      { method: 'POST', body: JSON.stringify(body) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async deactivateUser(id: string, opts?: { idempotencyKey?: string }): Promise<User> {
    return request<User>(
      `/setup/users/${id}/deactivate`,
      { method: 'POST' },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async reactivateUser(id: string, opts?: { idempotencyKey?: string }): Promise<User> {
    return request<User>(
      `/setup/users/${id}/reactivate`,
      { method: 'POST' },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }
}

export type BusinessDayLifecycleState = 'OPEN' | 'CLOSED' | 'NOT_CREATED';

export interface BusinessDayStatusItem {
  id: string;
  businessDate: string;
  status: 'OPEN' | 'CLOSED';
  openedAt: string;
  closedAt: string | null;
  openShiftCount: number;
  closedShiftCount: number;
  lastActivityAt: string;
}

export interface BusinessDayStatusResponse {
  currentBusinessDate: string;
  requestedBusinessDate: string;
  requestedState: BusinessDayLifecycleState;
  requestedBusinessDay: BusinessDayStatusItem | null;
  openBusinessDays: BusinessDayStatusItem[];
  pastOpenBusinessDays: BusinessDayStatusItem[];
  /**
   * The last 14 days, open and closed, newest first — plus any open day older
   * than that, which still needs closing. Closed days appear here and nowhere
   * else in this payload (#226).
   */
  recentBusinessDays: BusinessDayStatusItem[];
  /** Inclusive start of that window, so the UI can label it without guessing. */
  recentFromBusinessDate: string;
}

/** One shift of `today.shifts[]` in the dashboard summary. */
export interface DaySummaryShift {
  id: string;
  shiftTemplateId: string;
  openedAt: string;
  closedAt?: string | null;
  businessDate?: string | null;
  shiftSequence?: number | null;
  totalFuelSalesValue?: number | null;
  cashVariance?: number | null;
}

/** `GET /shifts/dashboard-summary` (fields the dashboard reads). */
export interface DashboardSummary {
  today?: { businessDate?: string; shifts?: DaySummaryShift[] };
  lastShift?: {
    id: string;
    templateName?: string | null;
    openedAt?: string | null;
    closedAt?: string | null;
    businessDate?: string | null;
    shiftSequence?: number | null;
  } | null;
  lastShiftSummary?: {
    totalFuelSalesValue?: number | null;
    totalVolumeSold?: number | null;
    cashVariance?: number | null;
  } | null;
  activeShifts: DashboardOpenShift[];
  [key: string]: unknown;
}

/** One row of `GET /setup/pricing`. */
export interface FuelPrice {
  productId: string;
  productName: string;
  productCode: string;
  price: number;
  effectiveFrom: string | null;
}

/** Append shared Insights date-range filter parameters to a URL query. */
function appendInsightsRangeParams(
  query: URLSearchParams,
  filter: InsightsRangeFilter,
  opts: { includeComparison?: boolean; includeProductFilters?: boolean } = {},
): URLSearchParams {
  if (filter.from) query.set('from', filter.from);
  if (filter.to) query.set('to', filter.to);
  if (opts.includeComparison) {
    if (filter.compareFrom) query.set('compareFrom', filter.compareFrom);
    if (filter.compareTo) query.set('compareTo', filter.compareTo);
  }
  if (opts.includeProductFilters) {
    if (filter.productId) query.set('productId', filter.productId);
    if (filter.category) query.set('category', filter.category);
  }
  if (filter.includeDrafts) query.set('includeDrafts', 'true');
  return query;
}

export class CloudShiftService {
  async getShiftStatus(stationId: string, lite: boolean = false): Promise<any> {
    return request<any>(`/shifts/status?stationId=${stationId}${lite ? '&lite=true' : ''}`);
  }

  async getBusinessDayStatus(
    stationId: string,
    businessDate?: string,
  ): Promise<BusinessDayStatusResponse> {
    const date = businessDate ? `&date=${encodeURIComponent(businessDate)}` : '';
    return request<BusinessDayStatusResponse>(
      `/shifts/business-days/status?stationId=${stationId}${date}`,
    );
  }

  /**
   * The signed-in attendant's own active shift assignment: assigned DU(s), their
   * nozzles (opening readings) + linked terminals, and any draft handover.
   * Returns null when the attendant has no open assigned shift.
   */
  async getMyAssignment(): Promise<any | null> {
    return request<any | null>('/shifts/my-assignment');
  }

  async openShift(payload: ShiftOpenPayload, opts?: { idempotencyKey?: string }): Promise<any> {
    return request<any>(
      '/shifts/open',
      { method: 'POST', body: JSON.stringify(payload) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async updateNozzleReadings(
    shiftId: string,
    readings: { nozzleId: string; closingReading: number }[],
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      '/shifts/readings',
      { method: 'PUT', body: JSON.stringify({ shiftId, readings }) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  /** Close a shift. Pass an `idempotencyKey` so a retry after a lost answer cannot close twice. */
  async closeShift(
    shiftId: string,
    payload: ShiftClosePayload,
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      '/shifts/close',
      { method: 'POST', body: JSON.stringify({ shiftId, payload }) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async reopenShift(shiftId: string, opts?: { idempotencyKey?: string }): Promise<any> {
    return request<any>(
      '/shifts/reopen',
      { method: 'POST', body: JSON.stringify({ shiftId }) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async updateShiftSetup(
    shiftId: string,
    payload: UpdateOpenShiftSetupPayload,
    opts?: { idempotencyKey?: string },
  ): Promise<UpdateOpenShiftSetupResult> {
    return request<UpdateOpenShiftSetupResult>(
      `/shifts/${encodeURIComponent(shiftId)}/setup`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async cancelShift(
    shiftId: string,
    payload: CancelShiftPayload,
    opts?: { idempotencyKey?: string },
  ): Promise<CancelShiftResult> {
    return request<CancelShiftResult>(
      `/shifts/${encodeURIComponent(shiftId)}/cancel`,
      { method: 'POST', body: JSON.stringify(payload) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async getShiftPlans(
    stationId: string,
    from: string,
    to: string,
  ): Promise<ShiftPlansListResponse> {
    const query = new URLSearchParams({ stationId, from, to });
    return request<ShiftPlansListResponse>(`/shifts/plans?${query.toString()}`);
  }

  async getUpNextShiftPlans(stationId: string): Promise<UpNextShiftPlansResponse> {
    const query = new URLSearchParams({ stationId });
    return request<UpNextShiftPlansResponse>(`/shifts/plans/up-next?${query.toString()}`);
  }

  async createShiftPlan(
    body: CreateShiftPlanBody,
    opts?: { idempotencyKey?: string },
  ): Promise<ShiftPlanMutationResponse> {
    return request<ShiftPlanMutationResponse>(
      '/shifts/plans',
      { method: 'POST', body: JSON.stringify(body) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async updateShiftPlan(
    planId: string,
    body: UpdateShiftPlanBody,
  ): Promise<ShiftPlanMutationResponse> {
    return request<ShiftPlanMutationResponse>(`/shifts/plans/${encodeURIComponent(planId)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  }

  async deleteShiftPlan(planId: string): Promise<ArchiveShiftPlanResponse> {
    return request<ArchiveShiftPlanResponse>(`/shifts/plans/${encodeURIComponent(planId)}`, {
      method: 'DELETE',
    });
  }

  async copyShiftPlans(
    body: CopyShiftPlansBody,
    opts?: { idempotencyKey?: string },
  ): Promise<CopyShiftPlansResponse> {
    return request<CopyShiftPlansResponse>(
      '/shifts/plans/copy',
      { method: 'POST', body: JSON.stringify(body) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async recordHandover(
    payload: RecordHandoverPayload,
    opts?: { idempotencyKey?: string },
  ): Promise<RecordHandoverResult> {
    return request<RecordHandoverResult>(
      '/shifts/handovers',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async getHandovers(shiftId: string): Promise<any[]> {
    return request<any[]>(`/shifts/handovers?shiftId=${shiftId}`);
  }

  async getDashboardSummary(stationId: string): Promise<DashboardSummary> {
    return request<DashboardSummary>(`/shifts/dashboard-summary?stationId=${stationId}`);
  }

  async getShiftSummaries(stationId: string, limit = 200): Promise<any[]> {
    // The route is cursor-paginated (newest first, default 50). Ask for the
    // maximum page so existing history views keep their depth; deeper history
    // can pass `before` when a paginated UI lands.
    const data = await request<any[]>(
      `/shifts/shift-summaries?stationId=${stationId}&limit=${limit}`,
    );
    return data || [];
  }

  /** One page of summaries, newest first; `before` is the previous page's oldest `generatedAt`. */
  async getShiftSummaryPage(stationId: string, limit: number, before?: string): Promise<any[]> {
    const query = new URLSearchParams({ stationId, limit: String(limit) });
    if (before) query.set('before', before);
    const data = await request<any[]>(`/shifts/shift-summaries?${query}`);
    return data || [];
  }

  /** One Shift's stored summary by id (404 when it is not the caller's to read). */
  async getShiftSummary(shiftId: string): Promise<any> {
    return request<any>(`/shifts/shift-summaries/${encodeURIComponent(shiftId)}`);
  }

  /**
   * Generate (or regenerate) a day's DSR. Pass an `idempotencyKey` so a retry
   * after a dropped response is answered with the first result (#532).
   */
  async generateDailyDssr(
    stationId: string,
    businessDate: string,
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      '/dssr/daily/generate',
      { method: 'POST', body: JSON.stringify({ stationId, businessDate }) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async closeBusinessDay(
    businessDayId: string,
    stationId: string,
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      '/shifts/business-day/close',
      { method: 'POST', body: JSON.stringify({ businessDayId, stationId }) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async getDailyDssr(stationId: string, date: string): Promise<any> {
    return request<any>(`/dssr/daily?stationId=${stationId}&date=${date}`);
  }

  async getDailyDssrPreview(stationId: string, date: string): Promise<any> {
    return request<any>(`/dssr/daily/preview?stationId=${stationId}&date=${date}`);
  }

  /**
   * One month page of the Reports tab's Business Day list (Live / Draft /
   * Sealed) plus the week tiles. `month` is `YYYY-MM`; omit it for the month of
   * the Current Business Date. Aggregated in SQL; never builds a DSSR preview.
   */
  async getBusinessDayList(stationId: string, month?: string): Promise<BusinessDayList> {
    const query = new URLSearchParams({ stationId });
    if (month) query.set('month', month);
    return request<BusinessDayList>(`/dssr/days?${query.toString()}`);
  }

  async getDailyDssrRange(stationId: string, from: string, to: string): Promise<any[]> {
    const data = await request<any[]>(
      `/dssr/daily/range?stationId=${stationId}&from=${from}&to=${to}`,
    );
    return data || [];
  }

  async getDecantationReport(filters: DecantationReportFilters): Promise<DecantationReport> {
    const query = new URLSearchParams({
      stationId: filters.stationId,
      from: filters.from,
      to: filters.to,
    });
    return request<DecantationReport>(`/reports/decantations?${query.toString()}`);
  }

  /** Attendant Handover Report for a Business-Date range (requires `reports.attendant`). */
  async getAttendantHandoverReport(
    filters: AttendantReportFilters,
  ): Promise<AttendantHandoverReport> {
    const query = new URLSearchParams({
      stationId: filters.stationId,
      from: filters.from,
      to: filters.to,
    });
    if (filters.attendantId) query.set('attendantId', filters.attendantId);
    if (filters.duId) query.set('duId', filters.duId);
    if (filters.nonZeroOnly) query.set('nonZeroOnly', 'true');
    return request<AttendantHandoverReport>(`/reports/attendant-handovers?${query.toString()}`);
  }

  /** Shift Cash Variance Report (R06). */
  async getShiftCashVarianceReport(
    filters: ShiftCashVarianceFilters & {
      stationId: string;
      from: string;
      to: string;
    },
  ): Promise<ShiftCashVarianceReport> {
    const query = new URLSearchParams({
      stationId: filters.stationId,
      from: filters.from,
      to: filters.to,
    });
    if (filters.shiftId) query.set('shiftId', filters.shiftId);
    if (filters.attendantId) query.set('attendantId', filters.attendantId);
    if (filters.duId) query.set('duId', filters.duId);
    if (filters.varianceOnly) query.set('varianceOnly', 'true');
    return request<ShiftCashVarianceReport>(`/reports/shift-cash-variance?${query.toString()}`);
  }

  /** POS Collection & Reconciliation Report (R08). */
  async getPosReconciliationReport(
    filters: PosReconciliationFilters & {
      stationId: string;
      from: string;
      to: string;
    },
  ): Promise<PosReconciliationReport> {
    const query = new URLSearchParams({
      stationId: filters.stationId,
      from: filters.from,
      to: filters.to,
    });
    if (filters.settledTo) query.set('settledTo', filters.settledTo);
    if (filters.mode) query.set('mode', filters.mode);
    if (filters.terminalId) query.set('terminalId', filters.terminalId);
    return request<PosReconciliationReport>(`/reports/pos-reconciliation?${query.toString()}`);
  }

  /** GSTR-1 first version (R14). */
  async getGstr1Report(filters: Gstr1ReportQuery): Promise<Gstr1Report> {
    const query = new URLSearchParams({
      stationId: filters.stationId,
      from: filters.from,
      to: filters.to,
    });
    return request<Gstr1Report>(`/reports/gstr-1?${query.toString()}`);
  }

  /** GSTR-3B first version (R15). */
  async getGstr3bReport(filters: Gstr3bReportQuery): Promise<Gstr3bReport> {
    const query = new URLSearchParams({
      stationId: filters.stationId,
      from: filters.from,
      to: filters.to,
    });
    return request<Gstr3bReport>(`/reports/gstr-3b?${query.toString()}`);
  }

  /** Product-wise Purchases Report (R02). */
  async getProductPurchasesReport(
    filters: ProductPurchasesReportQuery,
  ): Promise<ProductPurchasesReport> {
    const query = new URLSearchParams({
      stationId: filters.stationId,
      from: filters.from,
      to: filters.to,
    });
    if (filters.supplierId) query.set('supplierId', filters.supplierId);
    if (filters.productId) query.set('productId', filters.productId);
    if (filters.category) query.set('category', filters.category);
    return request<ProductPurchasesReport>(`/reports/product-purchases?${query.toString()}`);
  }

  /** Expense Report (R12). */
  async getExpenseReport(filters: ExpenseReportQuery): Promise<ExpenseReport> {
    const query = new URLSearchParams({
      stationId: filters.stationId,
      from: filters.from,
      to: filters.to,
    });
    if (filters.headId) query.set('headId', filters.headId);
    if (filters.type) query.set('type', filters.type);
    if (filters.fundingAccountId) query.set('fundingAccountId', filters.fundingAccountId);
    return request<ExpenseReport>(`/reports/expense?${query.toString()}`);
  }

  /** Income Report (R13). */
  async getIncomeReport(filters: IncomeReportQuery): Promise<IncomeReport> {
    const query = new URLSearchParams({
      stationId: filters.stationId,
      from: filters.from,
      to: filters.to,
    });
    if (filters.headId) query.set('headId', filters.headId);
    if (filters.type) query.set('type', filters.type);
    if (filters.fundingAccountId) query.set('fundingAccountId', filters.fundingAccountId);
    return request<IncomeReport>(`/reports/income?${query.toString()}`);
  }

  /** Profit & Loss statement report (R16, Owner-only). */
  async getProfitLossReport(
    stationId: string,
    from: string,
    to: string,
  ): Promise<ProfitLossStatementReport> {
    const query = new URLSearchParams({ stationId, from, to });
    return request<ProfitLossStatementReport>(`/reports/profit-loss?${query.toString()}`);
  }

  /** Product-wise Sales report (R01). */
  async getProductSalesReport(filters: ProductSalesQuery): Promise<ProductSalesReport> {
    const query = new URLSearchParams({
      stationId: filters.stationId,
      from: filters.from,
      to: filters.to,
    });
    if (filters.category) query.set('category', filters.category);
    if (filters.productId) query.set('productId', filters.productId);
    if (filters.shiftId) query.set('shiftId', filters.shiftId);
    if (filters.nozzleId) query.set('nozzleId', filters.nozzleId);
    if (filters.attendantId) query.set('attendantId', filters.attendantId);
    return request<ProductSalesReport>(`/reports/product-sales?${query.toString()}`);
  }

  /** Stock Statement (period) report (R03). */
  async getStockStatementReport(filters: StockStatementQuery): Promise<StockStatementReport> {
    const query = new URLSearchParams({
      stationId: filters.stationId,
      from: filters.from,
      to: filters.to,
    });
    if (filters.category) query.set('category', filters.category);
    if (filters.productId) query.set('productId', filters.productId);
    if (filters.lowStockOnly) query.set('lowStockOnly', 'true');
    return request<StockStatementReport>(`/reports/stock-statement?${query.toString()}`);
  }

  /** Fuel Tank Stock & Variation Register (R04). */
  async getTankVariationReport(filters: TankVariationQuery): Promise<TankVariationReport> {
    const query = new URLSearchParams({
      stationId: filters.stationId,
      from: filters.from,
      to: filters.to,
    });
    if (filters.tankId) query.set('tankId', filters.tankId);
    if (filters.productId) query.set('productId', filters.productId);
    return request<TankVariationReport>(`/reports/tank-variation?${query.toString()}`);
  }

  async getDebtorsAgeing(filters: {
    stationId: string;
    asOf?: string;
    customerId?: string;
    customerType?: string;
    bucket?: string;
    overLimit?: boolean;
  }): Promise<DebtorsAgeingReport> {
    const query = new URLSearchParams({ stationId: filters.stationId });
    if (filters.asOf) query.set('asOf', filters.asOf);
    if (filters.customerId) query.set('customerId', filters.customerId);
    if (filters.customerType) query.set('customerType', filters.customerType);
    if (filters.bucket) query.set('bucket', filters.bucket);
    if (filters.overLimit) query.set('overLimit', 'true');
    return request<DebtorsAgeingReport>(`/reports/debtors-ageing?${query.toString()}`);
  }

  async getCreditorsAgeing(filters: {
    stationId: string;
    asOf?: string;
    supplierId?: string;
    bucket?: string;
  }): Promise<CreditorsAgeingReport> {
    const query = new URLSearchParams({ stationId: filters.stationId });
    if (filters.asOf) query.set('asOf', filters.asOf);
    if (filters.supplierId) query.set('supplierId', filters.supplierId);
    if (filters.bucket) query.set('bucket', filters.bucket);
    return request<CreditorsAgeingReport>(`/reports/creditors-ageing?${query.toString()}`);
  }

  async getDailyDebtorsPayables(filters: {
    stationId: string;
    from?: string;
    to?: string;
    customerId?: string;
    supplierId?: string;
  }): Promise<DailyDebtorsPayablesReport> {
    const query = new URLSearchParams({ stationId: filters.stationId });
    if (filters.from) query.set('from', filters.from);
    if (filters.to) query.set('to', filters.to);
    if (filters.customerId) query.set('customerId', filters.customerId);
    if (filters.supplierId) query.set('supplierId', filters.supplierId);
    return request<DailyDebtorsPayablesReport>(
      `/reports/daily-debtors-payables?${query.toString()}`,
    );
  }

  /**
   * Insights sales block (trend, product mix, Shift performance) over the last
   * `days` closed Business Days. Sealed data only: a given range end never changes.
   */
  async getInsightsSales(stationId: string, days: SalesInsightsDays): Promise<InsightsSales> {
    const query = new URLSearchParams({ stationId, days: String(days) });
    return request<InsightsSales>(`/reports/insights/sales?${query.toString()}`);
  }

  /**
   * Insights sales block for an arbitrary Business Date range with comparison
   * period, optional product/category filter, and optional open (draft) days.
   */
  async getInsightsSalesRange(
    stationId: string,
    filter: InsightsRangeFilter,
  ): Promise<InsightsSales> {
    const query = appendInsightsRangeParams(new URLSearchParams({ stationId }), filter, {
      includeComparison: true,
      includeProductFilters: true,
    });
    return request<InsightsSales>(`/reports/insights/sales?${query.toString()}`);
  }

  /**
   * Owner-only gross margin Insights block (`finance.viewMargin`) for an
   * arbitrary Business Date range with comparison period and optional drafts.
   */
  async getInsightsMarginRange(
    stationId: string,
    filter: InsightsRangeFilter,
  ): Promise<InsightsMargin> {
    const query = appendInsightsRangeParams(new URLSearchParams({ stationId }), filter, {
      includeComparison: true,
    });
    return request<InsightsMargin>(`/reports/insights/margin?${query.toString()}`);
  }

  /**
   * Expenses Insights block (by category over Entry Date + expense ratio vs
   * closed-day sales) for an arbitrary date range with comparison period.
   */
  async getInsightsExpensesRange(
    stationId: string,
    filter: InsightsRangeFilter,
  ): Promise<InsightsExpenses> {
    const query = appendInsightsRangeParams(new URLSearchParams({ stationId }), filter, {
      includeComparison: true,
    });
    return request<InsightsExpenses>(`/reports/insights/expenses?${query.toString()}`);
  }

  /** What customers owe: total, aging split and a row per customer that owes. */
  async getReceivables(stationId: string): Promise<ReceivablesSummary> {
    const query = new URLSearchParams({ stationId });
    return request<ReceivablesSummary>(`/reports/receivables?${query.toString()}`);
  }

  /** One customer's receivable plus last payment, usually-pays-in, this month and vehicle spend. */
  async getCustomerReceivable(
    stationId: string,
    customerId: string,
  ): Promise<CustomerReceivableSummary> {
    const query = new URLSearchParams({ stationId });
    return request<CustomerReceivableSummary>(
      `/reports/receivables/${encodeURIComponent(customerId)}?${query.toString()}`,
    );
  }

  /** What the Organization owes its suppliers: total, this month and a row per supplier owed. */
  async getPayables(stationId: string): Promise<PayablesSummary> {
    const query = new URLSearchParams({ stationId });
    return request<PayablesSummary>(`/reports/payables?${query.toString()}`);
  }

  /** One supplier's payable plus last payment, this month and purchases by product. */
  async getSupplierPayable(stationId: string, supplierId: string): Promise<SupplierPayableSummary> {
    const query = new URLSearchParams({ stationId });
    return request<SupplierPayableSummary>(
      `/reports/payables/${encodeURIComponent(supplierId)}?${query.toString()}`,
    );
  }

  /** Cash variance by Attendant over the same range (#402, requires `reports.attendant`). */
  async getInsightsAttendantVariance(
    stationId: string,
    days: InsightsRangeDays,
  ): Promise<InsightsAttendantVariance[]> {
    const query = new URLSearchParams({ stationId, days: String(days) });
    return request<InsightsAttendantVariance[]>(
      `/reports/insights/attendant-variance?${query.toString()}`,
    );
  }

  /** Cash variance by Attendant for an arbitrary Business Date range (#833, requires `reports.attendant`). */
  async getInsightsAttendantVarianceRange(
    stationId: string,
    filter: InsightsRangeFilter,
  ): Promise<InsightsAttendantVariance[]> {
    const query = appendInsightsRangeParams(new URLSearchParams({ stationId }), filter);
    return request<InsightsAttendantVariance[]>(
      `/reports/insights/attendant-variance?${query.toString()}`,
    );
  }

  /** Tank Dip variance per tank over the same range (#402). */
  async getInsightsStockLoss(
    stationId: string,
    days: InsightsRangeDays,
  ): Promise<InsightsStockLoss[]> {
    const query = new URLSearchParams({ stationId, days: String(days) });
    return request<InsightsStockLoss[]>(`/reports/insights/stock-loss?${query.toString()}`);
  }

  /** Tank Dip variance per tank for an arbitrary Business Date range (#833). */
  async getInsightsStockLossRange(
    stationId: string,
    filter: InsightsRangeFilter,
  ): Promise<InsightsStockLoss[]> {
    const query = appendInsightsRangeParams(new URLSearchParams({ stationId }), filter);
    return request<InsightsStockLoss[]>(`/reports/insights/stock-loss?${query.toString()}`);
  }

  /** Credit Sales given vs Collections received over the same range (#402). */
  async getInsightsCreditHealth(
    stationId: string,
    days: InsightsRangeDays,
  ): Promise<InsightsCreditHealth> {
    const query = new URLSearchParams({ stationId, days: String(days) });
    return request<InsightsCreditHealth>(`/reports/insights/credit-health?${query.toString()}`);
  }

  /** Credit Sales given vs Collections received and aging over time for an arbitrary range (#833). */
  async getInsightsCreditHealthRange(
    stationId: string,
    filter: InsightsRangeFilter,
  ): Promise<InsightsCreditHealth> {
    const query = appendInsightsRangeParams(new URLSearchParams({ stationId }), filter, {
      includeComparison: true,
    });
    return request<InsightsCreditHealth>(`/reports/insights/credit-health?${query.toString()}`);
  }
}

export class CloudTransactionService {
  async getDensityReadings(params: {
    stationId: string;
    productId?: string;
    from?: string;
    to?: string;
    kind?: string;
    limit?: number;
  }): Promise<DensityReadingWithContext[]> {
    const qs = new URLSearchParams({ stationId: params.stationId });
    if (params.productId) qs.set('productId', params.productId);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    if (params.kind) qs.set('kind', params.kind);
    if (params.limit) qs.set('limit', String(params.limit));
    return request<DensityReadingWithContext[]>(`/transactions/density/readings?${qs.toString()}`);
  }

  async getDensityTodaySummary(params: {
    stationId: string;
    businessDate?: string;
  }): Promise<DensityTodaySummary> {
    const qs = new URLSearchParams({ stationId: params.stationId });
    if (params.businessDate) qs.set('businessDate', params.businessDate);
    return request<DensityTodaySummary>(`/transactions/density/today?${qs.toString()}`);
  }

  async recordDensity(
    payload: RecordDensityReadingPayload,
    options?: { idempotencyKey?: string },
  ): Promise<DensityReading> {
    return request<DensityReading>(
      '/transactions/density/readings',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      options,
    );
  }

  async getShiftTransactions(shiftId: string): Promise<any> {
    return request<any>(`/transactions/shifts/${shiftId}/transactions`);
  }

  async getExpenseCategories(): Promise<any> {
    return request<any>('/transactions/expense-categories');
  }

  async createExpenseCategory(payload: {
    name: string;
    nature?: HeadNature;
    kind?: HeadNature;
  }): Promise<any> {
    return request<any>('/transactions/expense-categories', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async updateExpenseCategory(
    id: string,
    payload: { name?: string; nature?: HeadNature; kind?: HeadNature },
  ): Promise<any> {
    return request<any>(`/transactions/expense-categories/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  async getIncomeCategories(): Promise<any> {
    return request<any>('/transactions/income-categories');
  }

  async createIncomeCategory(payload: {
    name: string;
    taxConfig?: Record<string, unknown> | null;
    nature?: HeadNature;
    kind?: HeadNature;
  }): Promise<any> {
    return request<any>('/transactions/income-categories', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async updateIncomeCategory(
    id: string,
    payload: {
      name?: string;
      taxConfig?: Record<string, unknown> | null;
      isActive?: boolean;
      nature?: HeadNature;
      kind?: HeadNature;
    },
  ): Promise<any> {
    return request<any>(`/transactions/income-categories/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  /**
   * The supplier list with each `currentBalance`. With a `stationId`, that
   * Station's list balanced on its own ledger (#575); without, the
   * Organization's (pickers).
   */
  async getSuppliers(activeOnly: boolean = true, stationId?: string): Promise<any> {
    const query = new URLSearchParams({ activeOnly: String(activeOnly) });
    if (stationId) query.set('stationId', stationId);
    return request<any>(`/transactions/suppliers?${query.toString()}`);
  }

  async createSupplier(payload: {
    name: string;
    phone?: string | null;
    creditDays?: number | null;
    isActive?: boolean;
    metadata?: {
      gstin?: string | null;
      pan?: string | null;
      tradeName?: string | null;
      billingAddress?: string | null;
    } | null;
    openingDue?: number;
    openingAsOf?: string;
    openingStationId?: string | null;
  }): Promise<any> {
    return request<any>('/transactions/suppliers', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async updateSupplier(
    id: string,
    payload: {
      name: string;
      phone?: string | null;
      creditDays?: number | null;
      isActive?: boolean;
      metadata?: {
        gstin?: string | null;
        pan?: string | null;
        tradeName?: string | null;
        billingAddress?: string | null;
      } | null;
    },
  ): Promise<any> {
    return request<any>(`/transactions/suppliers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  async deleteSupplier(id: string): Promise<any> {
    return request<any>(`/transactions/suppliers/${id}`, {
      method: 'DELETE',
    });
  }

  async getCustomers(activeOnly: boolean = true): Promise<any> {
    return request<any>(`/transactions/customers?activeOnly=${activeOnly}`);
  }

  async createCustomer(payload: {
    name: string;
    phone?: string | null;
    customerType: 'Regular' | 'Credit' | 'Fleet';
    creditLimit?: number | null;
    creditDays?: number | null;
    fleetCode?: string | null;
    isPrepaid?: boolean;
    settlementCycle?: 'OPEN' | 'EOD';
    isActive?: boolean;
    metadata?: {
      gstin?: string | null;
      stateCode?: string | null;
      pan?: string | null;
      tradeName?: string | null;
      billingAddress?: string | null;
    } | null;
    openingDue?: number;
    openingAsOf?: string;
    openingStationId?: string | null;
  }): Promise<any> {
    return request<any>('/transactions/customers', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  /**
   * The API updates only the fields sent, so a caller changing one thing (the
   * mobile credit-limit sheet) sends just that. Pass an `idempotencyKey` so a
   * retried save cannot apply twice.
   */
  async updateCustomer(
    id: string,
    payload: {
      name?: string;
      phone?: string | null;
      customerType?: 'Regular' | 'Credit' | 'Fleet';
      creditLimit?: number | null;
      creditDays?: number | null;
      fleetCode?: string | null;
      isPrepaid?: boolean;
      settlementCycle?: 'OPEN' | 'EOD';
      isActive?: boolean;
      /** Why the edit was made; recorded on the audit event, not on the customer. */
      note?: string;
      metadata?: {
        gstin?: string | null;
        stateCode?: string | null;
        pan?: string | null;
        tradeName?: string | null;
        billingAddress?: string | null;
      } | null;
    },
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      `/transactions/customers/${id}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async topupCustomer(
    customerId: string,
    payload: {
      amount: number;
      paymentMethod: 'Cash' | 'Card' | 'UPI' | 'BankTransfer';
      notes?: string;
    },
  ): Promise<any> {
    return request<any>(`/transactions/customers/${customerId}/topup`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async deleteCustomer(id: string): Promise<any> {
    return request<any>(`/transactions/customers/${id}`, {
      method: 'DELETE',
    });
  }

  async getCustomerVehicles(customerId: string, activeOnly: boolean = false): Promise<any[]> {
    return request<any[]>(
      `/transactions/customers/${customerId}/vehicles?activeOnly=${activeOnly}`,
    );
  }

  async createCustomerVehicle(
    customerId: string,
    payload: {
      registrationNumber: string;
      vehicleType: string;
      defaultProductId?: string | null;
      isActive?: boolean;
    },
  ): Promise<any> {
    return request<any>(`/transactions/customers/${customerId}/vehicles`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async importVehicles(
    vehicles: VehicleImportRow[],
    opts?: { idempotencyKey?: string },
  ): Promise<VehicleImportResult> {
    return request<VehicleImportResult>(
      '/transactions/vehicles/import',
      { method: 'POST', body: JSON.stringify({ vehicles }) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async updateCustomerVehicle(
    vehicleId: string,
    payload: {
      registrationNumber: string;
      vehicleType: string;
      defaultProductId?: string | null;
      isActive?: boolean;
    },
  ): Promise<any> {
    return request<any>(`/transactions/vehicles/${vehicleId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  async deleteCustomerVehicle(vehicleId: string): Promise<any> {
    return request<any>(`/transactions/vehicles/${vehicleId}`, {
      method: 'DELETE',
    });
  }

  async searchVehicles(q: string, limit: number = 20): Promise<any[]> {
    if (!q || !q.trim()) return [];
    const params = new URLSearchParams({ q: q.trim(), limit: String(limit) });
    return request<any[]>(`/transactions/vehicles/search?${params.toString()}`);
  }

  async getExpenses(): Promise<any[]> {
    return request<any[]>('/transactions/expenses');
  }

  async getPurchases(stationId?: string): Promise<any[]> {
    const qs = new URLSearchParams();
    if (stationId) qs.set('stationId', stationId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<any[]>(`/transactions/purchases${suffix}`);
  }

  /** Supplier Payments, newest Entry Date first; `from`/`to` bound the Entry Date (#528). */
  async getSupplierPayments(params: {
    stationId: string;
    from?: string;
    to?: string;
  }): Promise<SupplierPaymentRow[]> {
    const qs = new URLSearchParams({ stationId: params.stationId });
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    return request<SupplierPaymentRow[]>(`/transactions/supplier-payments?${qs.toString()}`);
  }

  async getPurchaseItems(purchaseId: string): Promise<any[]> {
    return request<any[]>(`/transactions/purchases/${purchaseId}/items`);
  }

  async getCollections(): Promise<any[]> {
    return request<any[]>('/transactions/collections');
  }

  async getCreditSales(): Promise<any[]> {
    return request<any[]>('/transactions/credit-sales');
  }

  async getAllVehicles(activeOnly = false): Promise<any[]> {
    return request<any[]>(`/transactions/vehicles${activeOnly ? '?activeOnly=true' : ''}`);
  }

  async getMoneyMovements(params: {
    stationId: string;
    from?: string;
    to?: string;
  }): Promise<{ movements: any[]; openings: { account: string; opening: number }[] }> {
    const qs = new URLSearchParams({ stationId: params.stationId });
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    return request<{ movements: any[]; openings: { account: string; opening: number }[] }>(
      `/transactions/money-movements?${qs.toString()}`,
    );
  }

  /** Office Record (ADR 0005): entry date + funding account, no shift. */
  async recordExpense(
    payload: {
      stationId: string;
      entryDate?: string;
      fundingAccountId: string;
      categoryId: string;
      amount: number;
      description?: string;
    },
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      '/transactions/expenses',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async voidExpense(id: string, reason?: string, opts?: { idempotencyKey?: string }): Promise<any> {
    return request<any>(
      `/transactions/expenses/${id}/void`,
      { method: 'POST', body: JSON.stringify({ reason: reason || undefined }) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async getIncome(params?: { stationId?: string; from?: string; to?: string }): Promise<any[]> {
    const qs = new URLSearchParams();
    if (params?.stationId) qs.set('stationId', params.stationId);
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<any[]>(`/transactions/income${suffix}`);
  }

  /** Office Record: `fundingAccountId` is required unless `terminalId` is given. */
  async recordIncome(
    payload: {
      stationId: string;
      entryDate?: string;
      fundingAccountId?: string;
      terminalId?: string;
      categoryId: string;
      amount: number;
      payer?: string;
      description?: string;
    },
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      '/transactions/income',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async voidIncome(id: string, reason?: string, opts?: { idempotencyKey?: string }): Promise<any> {
    return request<any>(
      `/transactions/income/${id}/void`,
      { method: 'POST', body: JSON.stringify({ reason: reason || undefined }) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async recordPurchase(
    payload: {
      stationId?: string;
      transactionDate?: string;
      supplierId: string;
      invoiceNumber?: string;
      notes?: string;
      lines: {
        productId: string;
        quantity: number;
        unitPrice: number;
        invoiceDensity?: number | string | null;
        tankAllocations?: { tankId: string; quantity: number }[];
      }[];
      /** Optional immediate payment recorded atomically with the purchase. */
      payment?: { amount: number; fundingAccountId?: string; entryDate?: string; notes?: string };
    },
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      '/transactions/purchases',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  /**
   * Cash/Card/UPI/BankTransfer are Office Records (entry date + funding account
   * or terminal). Credit/OMC are shift-anchored sales (shiftId, product lines).
   */
  async recordCollection(
    payload: {
      shiftId?: string;
      stationId?: string;
      entryDate?: string;
      fundingAccountId?: string;
      terminalId?: string;
      customerId?: string;
      vehicleId?: string | null;
      productId?: string | null;
      quantity?: number | null;
      unitPrice?: number | null;
      amount: number;
      paymentMethod: 'Cash' | 'Card' | 'UPI' | 'BankTransfer' | 'Credit' | 'OMC';
      attendantId?: string | null;
      duId?: string | null;
      notes?: string;
    },
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      '/transactions/collections',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  /** Void a credit sale. Pass an `idempotencyKey` so a retry cannot void twice. */
  async voidCreditSale(id: string, opts?: { idempotencyKey?: string }): Promise<any> {
    return request<any>(
      `/transactions/credit-sales/${id}`,
      { method: 'DELETE' },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  /** Void an OMC card sale. Pass an `idempotencyKey` so a retry cannot void twice. */
  async voidOmcCardSale(id: string, opts?: { idempotencyKey?: string }): Promise<any> {
    return request<any>(
      `/transactions/omc-card-sales/${id}`,
      { method: 'DELETE' },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async getInventoryStatus(stationId: string): Promise<any[]> {
    return request<any[]>(`/transactions/inventory/status?stationId=${stationId}`);
  }

  async getDecantationDayCloseWarnings(
    stationId: string,
    businessDayId: string,
  ): Promise<DecantationDayCloseWarnings> {
    return request<DecantationDayCloseWarnings>(
      `/transactions/decantations/day-close-warnings?stationId=${encodeURIComponent(stationId)}&businessDayId=${encodeURIComponent(businessDayId)}`,
    );
  }

  /** Decantations of a station (one per tanker visit, tank lines grouped), newest first. */
  async getDecantations(
    stationId: string,
    opts: { from?: string; to?: string; status?: string } = {},
  ): Promise<DecantationView[]> {
    const q = new URLSearchParams({ stationId });
    for (const [k, v] of Object.entries(opts)) if (v) q.set(k, v);
    return request<DecantationView[]>(`/transactions/decantations?${q.toString()}`);
  }

  /** Fuel Purchases of one product that a Decantation can be linked to (#469). */
  async getLinkablePurchases(stationId: string, productId: string): Promise<LinkablePurchase[]> {
    return request<LinkablePurchase[]>(
      `/transactions/decantations/linkable-purchases?stationId=${encodeURIComponent(stationId)}&productId=${encodeURIComponent(productId)}`,
    );
  }

  /** Create (no `decantationId`) or update a Decantation. Never blocks on flags. */
  async saveDecantation(
    payload: SaveDecantationBody,
    opts: { decantationId?: string; idempotencyKey?: string } = {},
  ): Promise<SaveDecantationResult> {
    return request<SaveDecantationResult>(
      opts.decantationId
        ? `/transactions/decantations/${encodeURIComponent(opts.decantationId)}`
        : '/transactions/decantations',
      { method: opts.decantationId ? 'PUT' : 'POST', body: JSON.stringify(payload) },
      { idempotencyKey: opts.idempotencyKey },
    );
  }

  /** Link (or replace the link of) the Fuel Purchase of one product (#469). */
  async linkDecantationPurchase(
    decantationId: string,
    body: { productId: string; purchaseId: string },
    opts?: { idempotencyKey?: string },
  ): Promise<DecantationView> {
    return request<DecantationView>(
      `/transactions/decantations/${encodeURIComponent(decantationId)}/purchases`,
      { method: 'PUT', body: JSON.stringify(body) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async discardDecantation(decantationId: string): Promise<unknown> {
    return request<unknown>(
      `/transactions/decantations/${encodeURIComponent(decantationId)}/discard`,
      { method: 'POST' },
    );
  }

  async unlinkDecantationPurchase(decantationId: string, productId: string): Promise<unknown> {
    return request<unknown>(
      `/transactions/decantations/${encodeURIComponent(decantationId)}/purchases/${encodeURIComponent(productId)}`,
      { method: 'DELETE' },
    );
  }

  async getInventoryItems(stationId: string): Promise<any[]> {
    return request<any[]>(`/transactions/inventory/items?stationId=${stationId}`);
  }

  async recordStockCount(
    payload: RecordStockCountPayload,
    opts?: { idempotencyKey?: string },
  ): Promise<RecordStockCountResult> {
    return request<RecordStockCountResult>(
      '/transactions/inventory/count',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async getInventoryMovements(stationId: string): Promise<any[]> {
    return request<any[]>(`/transactions/inventory/movements?stationId=${stationId}`);
  }

  async getInventoryVariances(stationId: string): Promise<any[]> {
    return request<any[]>(`/transactions/inventory/variances?stationId=${stationId}`);
  }

  async getDailyTankDips(stationId: string, date?: string): Promise<DailyTankDipsResponse> {
    const qs = new URLSearchParams({ stationId });
    if (date) qs.set('date', date);
    return request<DailyTankDipsResponse>(`/transactions/inventory/daily-dips?${qs.toString()}`);
  }

  async getCustomerLedger(customerId: string): Promise<any[]> {
    return request<any[]>(`/transactions/customers/${customerId}/ledger`);
  }

  /** The customer's statement for a date range: opening balance, enriched rows, closing balance. */
  async getCustomerLedgerRange(
    customerId: string,
    range: { from: string; to: string },
  ): Promise<RangedPartyLedger> {
    const query = new URLSearchParams(range);
    return request<RangedPartyLedger>(
      `/transactions/customers/${encodeURIComponent(customerId)}/ledger?${query.toString()}`,
    );
  }

  /**
   * The supplier's statement at one Station for a date range: opening balance,
   * enriched rows, closing balance (#575: each pump has its own account).
   */
  async getSupplierLedgerRange(
    supplierId: string,
    range: { from: string; to: string },
    stationId: string,
  ): Promise<RangedPartyLedger> {
    const query = new URLSearchParams({ ...range, stationId });
    return request<RangedPartyLedger>(
      `/transactions/suppliers/${encodeURIComponent(supplierId)}/ledger?${query.toString()}`,
    );
  }

  /** The supplier's all-time ledger rows at one Station (#575). */
  async getSupplierLedger(supplierId: string, stationId: string): Promise<any[]> {
    const query = new URLSearchParams({ stationId });
    return request<any[]>(
      `/transactions/suppliers/${encodeURIComponent(supplierId)}/ledger?${query.toString()}`,
    );
  }

  /** Issue (or fetch existing) GST tax invoice for a sale. Idempotent. */
  async issueInvoice(saleId: string): Promise<any> {
    return request<any>(`/transactions/sales/${saleId}/invoice`, { method: 'POST', body: '{}' });
  }

  /** The invoice already issued for a sale, or null if none. */
  async getInvoiceForSale(saleId: string): Promise<any | null> {
    try {
      return await request<any>(`/transactions/sales/${saleId}/invoice`);
    } catch {
      return null;
    }
  }

  async getInvoices(
    params: { stationId?: string; from?: string; to?: string } = {},
  ): Promise<any[]> {
    const qs = new URLSearchParams();
    if (params.stationId) qs.set('stationId', params.stationId);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    const q = qs.toString();
    return request<any[]>(`/transactions/invoices${q ? `?${q}` : ''}`);
  }

  async getInvoice(id: string): Promise<any> {
    return request<any>(`/transactions/invoices/${id}`);
  }

  /** Non-fuel (merchandise) sales with invoice status, for the Invoices workspace. */
  async getSales(params: { stationId: string; from?: string; to?: string }): Promise<any[]> {
    const qs = new URLSearchParams({ stationId: params.stationId });
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    return request<any[]>(`/transactions/sales?${qs.toString()}`);
  }

  /** Record/replace an employee's itemized walk-in merchandise handover for a shift. */
  async recordMerchandiseHandover(
    shiftId: string,
    payload: {
      attendantId?: string;
      lines: { productId: string; quantity: number }[];
      nonCashAmount?: number;
    },
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      `/transactions/shifts/${shiftId}/merchandise-handover`,
      { method: 'POST', body: JSON.stringify(payload) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async getMerchandiseHandovers(shiftId: string): Promise<any[]> {
    return request<any[]>(`/transactions/shifts/${shiftId}/merchandise-handovers`);
  }

  /** Individual (quick-entry) non-fuel "billed" sales for a shift — view-only in the handover drawer. */
  async getMerchandiseSales(shiftId: string): Promise<any[]> {
    return request<any[]>(`/transactions/shifts/${shiftId}/merchandise-sales`);
  }

  async deleteMerchandiseHandover(
    saleId: string,
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      `/transactions/merchandise-handovers/${saleId}`,
      { method: 'DELETE' },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  /** Office Record (ADR 0005): entry date + funding account, no shift. */
  async recordSupplierPayment(
    payload: {
      stationId: string;
      entryDate?: string;
      fundingAccountId: string;
      supplierId: string;
      amount: number;
      notes?: string;
    },
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      '/transactions/supplier-payments',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async recordSale(
    payload: {
      shiftId: string;
      paymentMethod: 'Cash' | 'Card' | 'UPI' | 'Credit';
      lines: {
        productId: string;
        quantity: number;
        unitPrice: number;
        discountAmount?: number;
        taxAmount?: number;
        tankId?: string | null;
      }[];
      customerId?: string | null;
      vehicleId?: string | null;
      attendantId?: string | null;
      notes?: string;
      /** Ad-hoc walk-in buyer bill-to (used only when no saved customerId is set). */
      buyer?: {
        name: string;
        phone?: string | null;
        gstin?: string | null;
        stateCode?: string | null;
      } | null;
      /** When true (with a buyer), save/dedup the buyer into the customer registry. */
      saveAsCustomer?: boolean;
    },
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      '/transactions/sales',
      { method: 'POST', body: JSON.stringify(payload) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }
}

export class CloudPricingService {
  async getPricing(stationId: string): Promise<FuelPrice[]> {
    return request<FuelPrice[]>(`/setup/pricing?stationId=${stationId}`);
  }

  async getPricingHistory(stationId: string): Promise<any[]> {
    return request<any[]>(`/setup/pricing/history?stationId=${stationId}`);
  }

  async recordPricing(
    payload: {
      stationId: string;
      productId: string;
      price: number;
      effectiveFrom?: string | null;
    },
    opts?: { idempotencyKey?: string; signal?: AbortSignal },
  ): Promise<any> {
    // `signal` bounds the wait (#606): an aborted request reads as a network
    // failure, an unknown outcome, so the caller keeps its Idempotency-Key.
    return request<any>(
      '/setup/pricing',
      { method: 'POST', body: JSON.stringify(payload), signal: opts?.signal },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }
}

export class CloudAccessService {
  /** The caller's role-filtered Access Document. Presentation data only. */
  async getAccess(): Promise<AccessDocument> {
    return request<AccessDocument>('/access');
  }
}

export class CloudDesktopDownloadsService {
  /** Per-platform desktop installers resolved from GitHub Releases (cached server-side). */
  async getDesktopDownloads(): Promise<DesktopDownloads> {
    return request<DesktopDownloads>('/desktop-downloads');
  }
}

export class CloudOrganizationService {
  /** Role-shaped: plan and billing fields reach Owners and Managers only (#616). */
  async getOrganization(): Promise<OrganizationPayload> {
    return request<OrganizationPayload>('/organization');
  }

  async updateOrganization(
    payload: {
      name: string;
      metadata?: Record<string, unknown> | null;
    },
    opts?: { idempotencyKey?: string },
  ): Promise<OrganizationPayload> {
    return request<OrganizationPayload>(
      '/organization',
      { method: 'PUT', body: JSON.stringify(payload) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }
}

export type ActivityTone = 'info' | 'success' | 'warning' | 'danger' | 'default';

export interface ActivityActor {
  kind: 'tenant_user' | 'platform_admin' | 'system' | 'unknown';
  id: string | null;
  displayName: string;
  role: string | null;
}

export interface ActivityEventItem {
  eventId: string;
  eventType: string;
  title: string;
  description: string;
  tone: ActivityTone;
  actor: ActivityActor;
  stationId: string | null;
  stationName: string | null;
  aggregateType: string;
  aggregateId: string;
  occurredAt: string;
  recordedAt: string;
  causationId: string | null;
  groupingRole: 'primary' | 'related';
  renderStatus: 'rendered' | 'fallback';
}

export interface ActivityGroupSummary {
  groupId: string;
  primary: ActivityEventItem;
  relatedCount: number;
  primaryRecordedAt: string;
}

export interface ActivityGroupDetail extends ActivityGroupSummary {
  related: ActivityEventItem[];
}

export interface ActivityPage {
  items: ActivityGroupSummary[];
  nextCursor: string | null;
}

export interface ActivityDayFeed {
  date: string;
  items: ActivityGroupSummary[];
  nextCursor: string | null;
}

export class CloudEventsService {
  async getActivityGroups(params?: {
    stationId?: string;
    type?: string;
    limit?: number;
    cursor?: string;
  }): Promise<ActivityPage> {
    const qs = new URLSearchParams();
    if (params?.stationId) qs.set('stationId', params.stationId);
    if (params?.type) qs.set('type', params.type);
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.cursor) qs.set('cursor', params.cursor);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<ActivityPage>(`/activity${suffix}`);
  }

  /** GET /activity?stationId&date — one Business Day's events for the dashboard timeline (#508). */
  async getDayActivity(
    stationId: string,
    date: string,
    entryDate: string = date,
  ): Promise<ActivityDayFeed> {
    const qs = new URLSearchParams({ stationId, date, entryDate });
    return request<ActivityDayFeed>(`/activity?${qs.toString()}`);
  }

  async getActivityGroup(groupId: string): Promise<ActivityGroupDetail> {
    return request<ActivityGroupDetail>(`/activity/${encodeURIComponent(groupId)}`);
  }
}

export type FundingAccountType =
  | 'CASH_IN_HAND'
  | 'PETTY_CASH'
  | 'BANK'
  | 'MERCHANT_CLEARING'
  | 'CMS'
  | 'OWNER';

export interface FundingAccount {
  id: string;
  name: string;
  accountType: FundingAccountType;
  stationId: string | null;
}

/** GET /finance/movements — one ledger entry of the station in the range. */
export interface StationMovement {
  id: string;
  entryDate: string;
  accountId: string;
  accountType: string;
  accountName: string;
  direction: 'in' | 'out' | string;
  amount: string | number;
  sourceType: string;
  /** Shared by the two legs of a transfer or deposit. */
  transferId: string | null;
  notes: string | null;
  createdAt: string;
}

/** GET /finance/movements — one account's opening (Σ before `from`). */
export interface FinancialAccountRow {
  id: string;
  name: string;
  accountType: string;
  balance: string | number;
  openingBalance?: string | number | null;
  openingDate?: string | null;
  isActive?: boolean;
}

export interface StationAccountOpening {
  accountId: string;
  accountType: string;
  accountName: string;
  /** Organization-shared (no station). */
  shared: boolean;
  isActive: boolean;
  opening: string | number;
}

export interface StationMovements {
  movements: StationMovement[];
  openings: StationAccountOpening[];
}

/** GET /finance/cash-book — one ledger entry on the requested date. */
export interface DailyCashBookEntry {
  id: string;
  direction: 'in' | 'out';
  amount: number;
  sourceType: string;
  sourceId: string | null;
  notes: string | null;
  /** Customer / supplier the entry settles, when the API supplies it. */
  partyName?: string | null;
  createdAt: string;
}

export interface DailyCashBookAccount {
  id: string;
  name: string;
  accountType: FundingAccountType;
  opening: number;
  moneyIn: number;
  moneyOut: number;
  closing: number;
  entries: DailyCashBookEntry[];
}

/** Daily Cash Book (ADR 0005): every Financial Account of the station for one calendar date. */
export interface DailyCashBook {
  date: string;
  accounts: DailyCashBookAccount[];
}

export class CloudFinanceService {
  async getCashBookReport(params: {
    stationId: string;
    from: string;
    to: string;
    filters?: CashBookReportFilters;
  }): Promise<CashBookReport> {
    const qs = new URLSearchParams({
      stationId: params.stationId,
      from: params.from,
      to: params.to,
    });
    if (params.filters?.accountId) qs.set('accountId', params.filters.accountId);
    if (params.filters?.entryType) qs.set('entryType', params.filters.entryType);
    if (params.filters?.voucherType) qs.set('voucherType', params.filters.voucherType);
    return request<CashBookReport>(`/reports/cash-book?${qs.toString()}`);
  }

  async getDayBookReport(params: {
    stationId: string;
    date: string;
    filters?: DayBookReportFilters;
  }): Promise<DayBookReport> {
    const qs = new URLSearchParams({ stationId: params.stationId, date: params.date });
    if (params.filters?.voucherType) qs.set('voucherType', params.filters.voucherType);
    if (params.filters?.party) qs.set('party', params.filters.party);
    if (params.filters?.accountId) qs.set('accountId', params.filters.accountId);
    if (params.filters?.accountName) qs.set('accountName', params.filters.accountName);
    return request<DayBookReport>(`/reports/day-book?${qs.toString()}`);
  }

  async getLedgerReport(params: {
    stationId: string;
    ledgerType: LedgerType;
    ledgerId: string;
    from: string;
    to: string;
  }): Promise<LedgerReportData> {
    const qs = new URLSearchParams({
      stationId: params.stationId,
      ledgerType: params.ledgerType,
      ledgerId: params.ledgerId,
      from: params.from,
      to: params.to,
    });
    return request<LedgerReportData>(`/reports/ledger?${qs.toString()}`);
  }

  /** Daily Cash Book: per-account opening / in / out / closing for a station calendar date. */
  async getDailyCashBook(stationId: string, date: string): Promise<DailyCashBook> {
    const qs = new URLSearchParams({ stationId, date });
    return request<DailyCashBook>(`/finance/cash-book?${qs.toString()}`);
  }

  /** Money accounts with current balances (cash / petty / bank / clearing / owner). */
  async listAccounts(stationId?: string | null): Promise<FinancialAccountRow[]> {
    return request<FinancialAccountRow[]>(
      `/finance/accounts${stationId ? `?stationId=${stationId}` : ''}`,
    );
  }

  /** Active accounts an Office Record can be paid from / received into (no balances). */
  async getFundingAccounts(stationId: string): Promise<FundingAccount[]> {
    return request<FundingAccount[]>(
      `/finance/funding-accounts?stationId=${encodeURIComponent(stationId)}`,
    );
  }

  /** Per-account statement: period-opening balance + entries in [from, to]. */
  async getAccountLedger(accountId: string, from?: string, to?: string): Promise<any> {
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<any>(`/finance/accounts/${accountId}/ledger${suffix}`);
  }

  async createAccount(
    payload: {
      stationId?: string | null;
      accountType: 'CASH_IN_HAND' | 'PETTY_CASH' | 'BANK' | 'MERCHANT_CLEARING' | 'CMS' | 'OWNER';
      name: string;
      openingBalance?: number;
      openingDate?: string | null;
      metadata?: Record<string, unknown> | null;
    },
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      '/finance/accounts',
      { method: 'POST', body: JSON.stringify(payload) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  async updateAccount(
    id: string,
    payload: { name?: string; metadata?: Record<string, unknown> | null; isActive?: boolean },
  ): Promise<any> {
    return request<any>(`/finance/accounts/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  /** Set / correct an account's opening balance at any time (rewrites the OPENING entry). */
  async setOpeningBalance(
    id: string,
    payload: { openingBalance: number; openingDate?: string | null },
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      `/finance/accounts/${id}/opening`,
      { method: 'PUT', body: JSON.stringify(payload) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  /** Move money between two accounts (deposit / petty-cash float / bank↔bank). */
  async recordTransfer(
    payload: {
      fromAccountId: string;
      toAccountId: string;
      amount: number;
      date?: string | null;
      notes?: string | null;
    },
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      '/finance/transfers',
      { method: 'POST', body: JSON.stringify(payload) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  /** Settle a card/UPI clearing batch to a bank account, net of MDR fee. */
  async recordSettlement(
    payload: {
      clearingAccountId: string;
      bankAccountId: string;
      grossAmount: number;
      feeAmount?: number;
      date?: string | null;
      notes?: string | null;
    },
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      '/finance/settlements',
      { method: 'POST', body: JSON.stringify(payload) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  /** Manual entry against one account: bank charge / interest / adjustment. */
  async recordAdjustment(
    accountId: string,
    payload: {
      direction: 'in' | 'out';
      amount: number;
      sourceType?: 'BANK_CHARGE' | 'INTEREST' | 'ADJUSTMENT';
      date?: string | null;
      notes?: string | null;
    },
    opts?: { idempotencyKey?: string },
  ): Promise<any> {
    return request<any>(
      `/finance/accounts/${accountId}/entry`,
      { method: 'POST', body: JSON.stringify(payload) },
      { idempotencyKey: opts?.idempotencyKey },
    );
  }

  /**
   * Station-wide ledger movements in a range, with one opening per account
   * (Σ before `from`; 0 with no `from`). Backs Reports › Cash & bank and
   * Accounts › Transfers.
   */
  async getMovements(params: {
    stationId: string;
    from?: string;
    to?: string;
  }): Promise<StationMovements> {
    const qs = new URLSearchParams({ stationId: params.stationId });
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    return request<StationMovements>(`/finance/movements?${qs.toString()}`);
  }
}
