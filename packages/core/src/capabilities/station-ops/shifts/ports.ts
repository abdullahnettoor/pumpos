import type { HandoverExpense, HandoverExpenseInput } from '@pump/shared';
import type { Repository } from '../../../kernel/index.js';

export type ShiftStatus = 'OPEN' | 'CLOSED' | 'LOCKED' | 'CANCELLED';

export interface Shift {
  id: string;
  organizationId: string;
  stationId: string;
  businessDayId: string;
  shiftTemplateId: string;
  status: ShiftStatus;
  openedBy: string;
  openedAt: string;
  closedBy: string | null;
  closedAt: string | null;
  lockedAt: string | null;
  cancelledAt?: string | null;
  cancelledBy?: string | null;
  cancelReason?: string | null;
  /**
   * Read-only: the sum of the Shift's Opening Floats (ADR 0005, #278). Not
   * stored on the shift; adapters derive it from the staff assignments.
   */
  openingCash: string;
  closingCash: string | null;
  denominationCount?: Record<string, number> | null;
  createdAt: string;
  updatedAt: string;
}

export interface StaffAssignmentInput {
  userId: string;
  duId: string;
  /** Change money issued to this Attendant's Drawer at open; 0 allowed. */
  openingFloat?: number;
}

export interface TerminalLinkInput {
  terminalId: string;
  duId?: string | null;
}

export interface ShiftAssignmentReader {
  listByShift(organizationId: string, shiftId: string): Promise<{ duId: string; userId: string }[]>;
  /** Office/counter users who are not assigned to a Drawer on any open Shift at this Station. */
  isCounterSeller(organizationId: string, stationId: string, userId: string): Promise<boolean>;
}

export interface ShiftRepository extends Repository<Shift> {
  /** Discovery read before Station -> Business Day -> Shift locks are acquired. */
  findByIdWithoutLock(id: string): Promise<Shift | null>;
  findOpenByStation(organizationId: string, stationId: string): Promise<Shift | null>;
  /** All open shifts, ordered by openedAt then id, ascending. */
  listOpenByStation(organizationId: string, stationId: string): Promise<Shift[]>;
  addStaffAssignments(shiftId: string, assignments: StaffAssignmentInput[]): Promise<void>;
  addTerminalLinks(shiftId: string, links: TerminalLinkInput[]): Promise<void>;
}

export interface LockResource {
  resourceType: 'DU' | 'ATTENDANT' | 'TERMINAL';
  resourceId: string;
}

export interface OpenShiftLock extends LockResource {
  shiftId: string;
  shiftLabel: string;
  resourceName: string;
}

export interface OpenShiftLockRepository {
  listByStation(organizationId: string, stationId: string): Promise<OpenShiftLock[]>;
  acquire(
    shiftId: string,
    organizationId: string,
    stationId: string,
    resources: LockResource[],
  ): Promise<void>;
  replaceForShift(
    shiftId: string,
    organizationId: string,
    stationId: string,
    resources: LockResource[],
  ): Promise<void>;
  releaseForShift(shiftId: string): Promise<void>;
}

export interface NozzleReading {
  id: string;
  shiftId: string;
  nozzleId: string;
  openingReading: string;
  closingReading: string;
  volumeSold: string;
  /** Calibration/testing volume dispensed and returned to the tank (not a sale). */
  testingVolume: string;
  unitPrice: string | null;
  createdAt: string;
}

export interface NozzleClosingUpdate {
  id: string;
  closingReading: string;
  volumeSold: string;
}

export interface NozzleReadingRepository {
  /** Latest closing reading per nozzle across closed and locked shifts. */
  lastClosingByNozzleIds(
    nozzleIds: string[],
    organizationId?: string,
  ): Promise<Map<string, number>>;
  saveMany(readings: NozzleReading[]): Promise<void>;
  listByShift(shiftId: string): Promise<NozzleReading[]>;
  /** Apply closing readings in ONE statement — never a per-nozzle loop (#229). */
  updateClosingMany(updates: NozzleClosingUpdate[]): Promise<void>;
}

export interface HandoverNozzleReading extends NozzleReading {
  productId?: string;
  organizationId: string;
  stationId: string;
  duId: string;
  nozzleName: string;
}

export interface HandoverTerminal {
  id: string;
  organizationId: string;
  stationId: string;
  label: string;
  supportsCard: boolean;
  supportsUpi: boolean;
  isActive: boolean;
  linkedDuId: string | null;
}

export interface HandoverContext {
  expenseCategoryIds?: string[];
  merchandisePrices?: Record<string, number>;
  expenses?: HandoverExpense[];
  attendant: {
    id: string;
    organizationId: string;
    fullName: string;
    role: string;
    status: string;
  } | null;
  dispenser: {
    id: string;
    organizationId: string;
    stationId: string;
    name: string;
    code: string;
    status: string;
  } | null;
  assigned: boolean;
  /** This Attendant/DU Drawer's Opening Float (0 when unassigned). */
  openingFloat: number;
  nozzleReadings: HandoverNozzleReading[];
  missingReadingNozzleIds: string[];
  terminals: HandoverTerminal[];
  creditSales: number;
  omcCardSales: number;
  /** The Attendant's whole cash product sales this Shift (no DU on a sale). */
  merchandiseCash: number;
  /**
   * Every DU the Attendant is assigned to on this Shift: `productCashDrawer`
   * picks the one whose Drawer counts `merchandiseCash` (#419).
   */
  attendantDus: HandoverAttendantDu[];
}

export interface HandoverAttendantDu {
  duId: string;
  duCode: string | null;
  duName: string | null;
}

export interface HandoverContextReader {
  load(
    organizationId: string,
    stationId: string,
    shiftId: string,
    attendantId: string,
    duId: string,
    expenses?: HandoverExpenseInput[],
  ): Promise<HandoverContext>;
}

export interface AttendantHandover {
  id: string;
  organizationId: string;
  stationId: string;
  shiftId: string;
  attendantId: string;
  duId: string;
  cashHandedOver: string;
  cardHandedOver: string;
  upiHandedOver: string;
  creditHandedOver: string;
  testingVolume: string;
  expectedSales: string;
  /** Drawer Reconciliation inputs (ADR 0005, #278). */
  openingFloat: string;
  cashDrops: string;
  expenses?: HandoverExpense[];
  drawerExpenseTotal?: number;
  ownUseTotal?: number;
  /** openingFloat + DU cash sales − cashDrops − drawerExpenseTotal. */
  expectedCash: string;
  /** cashHandedOver − expectedCash. */
  varianceAmount: string;
  /** Note and coin counts behind cashHandedOver. */
  denominationCount?: Record<string, number> | null;
  createdAt: string;
}

export interface HandoverTerminalEntry {
  id: string;
  handoverId: string;
  terminalId: string;
  duId: string;
  cardAmount: string;
  upiAmount: string;
  batchRef: string | null;
  createdAt: string;
}

export interface AcceptedHandoverReading {
  id: string;
  nozzleId: string;
  openingReading: number;
  closingReading: number;
  grossVolume: number;
  testingVolume: number;
  netVolume: number;
  unitPrice: number;
  expectedSales: number;
}

export interface HandoverRepository {
  replaceCurrent(
    handover: AttendantHandover,
    terminalEntries: HandoverTerminalEntry[],
    /** Omit to preserve staged rows when editing only the drawer declaration. */
    expenseActorId?: string,
  ): Promise<{
    handover: AttendantHandover;
    terminalEntries: HandoverTerminalEntry[];
    replaced: boolean;
  }>;
  updateReadings(readings: AcceptedHandoverReading[]): Promise<void>;
}

/**
 * Drawer-relevant money totals for a shift. Only cash sales touch a Drawer:
 * Office Records (collections, expenses, income, supplier payments) carry no
 * Shift and never enter the reconciliation (ADR 0005).
 */
export interface ShiftReconciliationTotals {
  drawerExpenseTotal?: number;
  /** Declared sales after drawer spending (floats excluded; safe drops added back). */
  cashSales: number;
  /** Σ Opening Floats: the Shift's opening cash. */
  openingFloat: number;
  /** Σ Cash Drops recorded on the Shift's Handovers. */
  handoverCashDrops: number;
  /** One Drawer per Attendant/DU assignment. */
  drawers: DrawerReconciliation[];
  /** Breakdown of cashSales (optional; for the closing cash summary). */
  handoverCash?: number;
  /** Merchandise cash from sellers with no handover (office/counter staff). */
  merchCashOutsideHandover?: number;
  /** Per-seller split of merchCashOutsideHandover (sums exactly to it). */
  merchCashOutsideHandoverBreakdown?: { sellerName: string; amount: number }[];
}

/** One Attendant's Drawer at Handover (ADR 0005, #278). */
export interface DrawerReconciliation {
  attendantId: string;
  attendantName: string | null;
  duId: string;
  duCode?: string | null;
  duName: string | null;
  openingFloat: number;
  /** Null until the Attendant hands over. */
  cashSales: number | null;
  cashDrops: number;
  drawerExpenseTotal?: number;
  ownUseTotal?: number;
  expectedCash: number | null;
  cashHandedOver: number | null;
  /** Attendant variance: declared + drops − expected. Null until handed over. */
  variance: number | null;
  /** Drops at close naming this Drawer (#287); set on the close snapshot only. */
  closeCashDrops?: number;
}

export interface ShiftReconciliationReader {
  totalsForShift(shiftId: string): Promise<ShiftReconciliationTotals>;
}

export interface CreditSaleRecord {
  id: string;
  amount: number;
  quantity: number | null;
  unitPrice: number | null;
  notes: string | null;
  duId: string | null;
  attendantId: string | null;
  customerId: string;
  vehicleId: string | null;
  productId: string | null;
  customerName: string;
  productName: string | null;
  productCode: string | null;
  vehicleNumber: string | null;
}

export interface CreditSalesReader {
  listByShift(shiftId: string): Promise<CreditSaleRecord[]>;
}

/**
 * Everything CloseShift needs to READ, in one round-trip (#229): the shift row
 * (locked FOR UPDATE), its nozzle readings, the station's nozzles, the drawer
 * reconciliation totals, and the shift's credit sales. The previous five
 * port reads each cost a round-trip while the station advisory lock was held.
 */
export interface CloseShiftContext {
  timeZone?: string;
  expenses?: HandoverExpense[];
  shift: Shift | null;
  readings: NozzleReading[];
  nozzles: { id: string; productId: string; tankId: string | null }[];
  totals: ShiftReconciliationTotals;
  creditSales: CreditSaleRecord[];
}

export interface CloseShiftContextReader {
  load(organizationId: string, shiftId: string): Promise<CloseShiftContext>;
}

export interface StockMovementInput {
  shiftId: string | null;
  businessDayId: string;
  productId: string;
  tankId: string | null;
  movementType: string;
  quantity: string;
  referenceType?: string | null;
  referenceId?: string | null;
  notes?: string | null;
}

export interface StockMovementWriter {
  saveMany(movements: StockMovementInput[]): Promise<void>;
}

export interface ShiftSummaryWriter {
  save(shiftId: string, snapshot: Record<string, unknown>): Promise<void>;
  deleteForShift(shiftId: string): Promise<void>;
}

/** Read+write access to the stored immutable shift-summary snapshot. */
export interface ShiftSummaryStore extends ShiftSummaryWriter {
  findByShift(shiftId: string): Promise<Record<string, unknown> | null>;
}

/**
 * Enriches a core snapshot into the full presentation shape (nozzle/handover
 * names, transaction lists, per-terminal rollups). Implemented by the API's
 * read-model projection; core stays SQL-free. Must be idempotent: projecting
 * an already-projected snapshot yields the same result.
 */
export interface ShiftSummaryProjector {
  project(shift: Shift, baseSnapshot: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export interface ShiftActivityCounts {
  handovers: number;
  sales: number;
  customerTransactions: number;
  ledgerEntries: number;
  stockMovements: number;
}

/**
 * Zero-state definition (#840, #843, #844): an OPEN shift with zero operational
 * activity across all five operational tables. Seeded opening nozzle_readings
 * do not count.
 */
export function isShiftInZeroState(counts: ShiftActivityCounts): boolean {
  return (
    counts.handovers === 0 &&
    counts.sales === 0 &&
    counts.customerTransactions === 0 &&
    counts.ledgerEntries === 0 &&
    counts.stockMovements === 0
  );
}

export interface CancelledShiftSetupSnapshot {
  shiftTemplateId: string;
  businessDate: string;
  staffAssignments: {
    userId: string;
    duId: string;
    openingFloat: number;
  }[];
  terminalLinks: {
    terminalId: string;
    duId: string | null;
  }[];
}

export interface ShiftSetupReader {
  loadSetupSnapshot(
    organizationId: string,
    shiftId: string,
  ): Promise<{
    staffAssignments: CancelledShiftSetupSnapshot['staffAssignments'];
    terminalLinks: CancelledShiftSetupSnapshot['terminalLinks'];
  }>;
}

/** Reads zero-state activity counts and setup snapshot for cancelling an empty Shift. */
export interface CancelShiftStateReader extends ShiftSetupReader {
  countActivity(
    organizationId: string,
    stationId: string,
    shiftId: string,
  ): Promise<ShiftActivityCounts>;
}
