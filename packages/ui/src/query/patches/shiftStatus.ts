import type { RecordHandoverResult, UpdateOpenShiftSetupResult } from '../../services/cloud.js';
import { shiftDisplayLabel, type BusyShiftResources } from '@pump/shared';

/**
 * Patches for the full shift-status payload (`queryKeys.shiftStatus(stationId,
 * false)`, GET /shifts/status) from a write's own answer (#606).
 *
 * Every figure written here is one the server returned. What the answer does
 * not carry — the shift-level reconciliation totals, a Drawer's cash sales,
 * the customer-sale totals — is left to the background refetch, and a view
 * reading it while the patch awaits confirmation shows "Saving…".
 */

type Row = Record<string, unknown>;

/** The slices of the payload these patches touch; everything else passes through. */
export interface ShiftStatusSlice {
  activeShifts: ActiveShiftSlice[];
  busyResources?: BusyShiftResources;
  [key: string]: unknown;
}

export interface ActiveShiftSlice {
  id: string;
  businessDate?: string | null;
  shiftSequence?: number | null;
  nozzleReadings?: Row[];
  staffAssignments?: Row[];
  handovers?: Row[];
  reconciliation?: { drawers?: Row[] | null; [key: string]: unknown } | null;
  [key: string]: unknown;
}

/** Whether ISO timestamp `a` is strictly later than `b` (missing reads as oldest). */
export const isNewer = (a: unknown, b: unknown): boolean => {
  const ta = typeof a === 'string' ? Date.parse(a) : NaN;
  const tb = typeof b === 'string' ? Date.parse(b) : NaN;
  return Number.isFinite(ta) && (!Number.isFinite(tb) || ta > tb);
};

const isDrawer = (row: Row, userKey: string, attendantId: string, duId: string) =>
  row[userKey] === attendantId && row.duId === duId;

/** The open shift, if the write landed on it; otherwise null (nothing to patch). */
function openShift(status: ShiftStatusSlice, shiftId: string): ActiveShiftSlice | null {
  return status.activeShifts.find((shift) => shift.id === shiftId) ?? null;
}

function withOpenShift<T extends ShiftStatusSlice>(status: T, shift: ActiveShiftSlice): T {
  const activeShifts = status.activeShifts.map((current) =>
    current.id === shift.id ? shift : current,
  );
  return { ...status, activeShifts };
}

/**
 * An accepted Handover (POST /shifts/handovers) on the shift board: the
 * Drawer's handover row (recorded, its declared cash and variance), its
 * nozzles' closing readings, and its row in the server reconciliation.
 */
export function withAcceptedHandover<T extends ShiftStatusSlice>(
  status: T,
  result: RecordHandoverResult,
): T {
  const accepted = result.handover;
  const shift = openShift(status, accepted.shiftId);
  if (!shift) return status;
  const { attendantId, duId } = accepted;

  // The status row names the Drawer holder `userId`; the answer, `attendantId`.
  // A first handover takes its labels and customer sales from the assignment,
  // which is where the server reads them from too.
  const handovers = shift.handovers ?? [];
  const previous = handovers.find((h) => isDrawer(h, 'userId', attendantId, duId));
  // Out of order: the board already holds a newer save of this Drawer (a later
  // save's answer, or a refetch). The server stamps each save under the
  // Drawer's lock, so the older answer is dropped, never written over it.
  if (previous && isNewer(previous.createdAt, accepted.createdAt)) return status;
  const assignment = (shift.staffAssignments ?? []).find((a) =>
    isDrawer(a, 'userId', attendantId, duId),
  );
  const carried: Row = previous ?? {
    attendantName: assignment?.userName ?? 'Attendant',
    duName: assignment?.duName ?? null,
    attributed: assignment?.attributed,
    creditSales: assignment?.creditSales ?? [],
    creditTotal: assignment?.creditTotal,
    omcSales: assignment?.omcSales ?? [],
    omcTotal: assignment?.omcTotal,
  };
  const { attendantId: _attendantId, ...columns } = accepted;
  const handover: Row = {
    ...carried,
    ...columns,
    userId: attendantId,
    expenses: result.expenses,
    drawerExpenseTotal: String(result.drawerExpenseTotal),
    ownUseTotal: String(result.ownUseTotal),
    terminalEntries: result.terminalEntries,
  };
  const nextHandovers = previous
    ? handovers.map((h) => (h === previous ? handover : h))
    : [...handovers, handover];

  const readings = new Map(result.nozzleReadings.map((r) => [r.nozzleId, r]));
  const nozzleReadings = (shift.nozzleReadings ?? []).map((row) => {
    const reading = readings.get(row.nozzleId as string);
    if (!reading || (row.id !== undefined && row.id !== reading.id)) return row;
    return {
      ...row,
      closingReading: String(reading.closingReading),
      volumeSold: String(reading.grossVolume),
      testingVolume: String(reading.testingVolume),
    };
  });

  const recon = shift.reconciliation;
  const reconciliation =
    recon && Array.isArray(recon.drawers)
      ? {
          ...recon,
          drawers: recon.drawers.map((d) =>
            isDrawer(d, 'attendantId', attendantId, duId)
              ? {
                  ...d,
                  openingFloat: result.openingFloat,
                  cashDrops: result.cashDrops,
                  drawerExpenseTotal: result.drawerExpenseTotal,
                  ownUseTotal: result.ownUseTotal,
                  expectedCash: result.expectedCash,
                  cashHandedOver: Number(accepted.cashHandedOver),
                  variance: result.varianceAmount,
                  // Derived on the server from the stored row; the refetch brings it.
                  cashSales: null,
                }
              : d,
          ),
        }
      : recon;

  return withOpenShift(status, {
    ...shift,
    handovers: nextHandovers,
    nozzleReadings,
    reconciliation,
  });
}

/** A fuel-on-credit or OMC card sale line as the status payload lists it. */
export interface CustomerSaleLine {
  id: string;
  customerId: string | null;
  customerName: string | null;
  customerType: string | null;
  vehicleId: string | null;
  productId: string | null;
  productName: string | null;
  productCode: string | null;
  quantity: number | null;
  unitPrice: number | null;
  amount: number;
  notes: string | null;
}

/** What POST /transactions/collections answers for a Credit or OMC sale. */
export interface CustomerSaleEntry {
  id: string;
  shiftId: string;
  attendantId: string | null;
  duId: string | null;
  customerId: string | null;
  vehicleId: string | null;
  productId: string | null;
  transactionType: 'Credit Sale' | 'OMC Sale';
  amount: string | number;
  quantity: string | number | null;
  unitPrice: string | number | null;
  notes: string | null;
}

/** Labels the answer does not carry, from the records the operator picked. */
export interface CustomerSaleLabels {
  customerName: string | null;
  customerType: string | null;
  productName: string | null;
  productCode: string | null;
}

const numOrNull = (v: string | number | null | undefined) =>
  v == null || v === '' ? null : Number(v);

/** The status line for a recorded customer sale: figures from the answer, labels from the pick. */
export function customerSaleLine(
  entry: CustomerSaleEntry,
  labels: CustomerSaleLabels,
): CustomerSaleLine {
  return {
    id: entry.id,
    customerId: entry.customerId,
    customerName: labels.customerName,
    customerType: labels.customerType,
    vehicleId: entry.vehicleId,
    productId: entry.productId,
    productName: labels.productName,
    productCode: labels.productCode,
    quantity: numOrNull(entry.quantity),
    unitPrice: numOrNull(entry.unitPrice),
    amount: Number(entry.amount),
    notes: entry.notes,
  };
}

const listFor = (entry: CustomerSaleEntry) =>
  entry.transactionType === 'OMC Sale' ? 'omcSales' : 'creditSales';

/**
 * A recorded Credit / OMC card sale under its Drawer (assignment and, once it
 * has handed over, the handover). The Drawer totals are the server's and
 * arrive with the refetch.
 */
export function withCustomerSale<T extends ShiftStatusSlice>(
  status: T,
  entry: CustomerSaleEntry,
  labels: CustomerSaleLabels,
): T {
  const shift = openShift(status, entry.shiftId);
  if (!shift || !entry.attendantId || !entry.duId) return status;
  const list = listFor(entry);
  const line = customerSaleLine(entry, labels);
  let changed = false;
  const add = (row: Row) => {
    if (!isDrawer(row, 'userId', entry.attendantId!, entry.duId!)) return row;
    const lines = (row[list] as CustomerSaleLine[] | undefined) ?? [];
    if (lines.some((l) => l.id === line.id)) return row;
    changed = true;
    return { ...row, [list]: [...lines, line] };
  };
  const staffAssignments = (shift.staffAssignments ?? []).map(add);
  const handovers = (shift.handovers ?? []).map(add);
  return changed ? withOpenShift(status, { ...shift, staffAssignments, handovers }) : status;
}

/** A voided Credit / OMC card sale leaves every Drawer's list (the void answers only its id). */
export function withoutCustomerSale<T extends ShiftStatusSlice>(
  status: T,
  shiftId: string,
  saleId: string,
): T {
  const shift = openShift(status, shiftId);
  if (!shift) return status;
  let changed = false;
  const drop = (row: Row) => {
    let next = row;
    for (const list of ['creditSales', 'omcSales'] as const) {
      const lines = row[list] as CustomerSaleLine[] | undefined;
      if (lines?.some((l) => l.id === saleId)) {
        next = { ...next, [list]: lines.filter((l) => l.id !== saleId) };
        changed = true;
      }
    }
    return next;
  };
  const staffAssignments = (shift.staffAssignments ?? []).map(drop);
  const handovers = (shift.handovers ?? []).map(drop);
  return changed ? withOpenShift(status, { ...shift, staffAssignments, handovers }) : status;
}

/**
 * Patch the full shift-status payload from an accepted PATCH /shifts/:id/setup
 * response (#841). Updates only server-returned values: each DU's opening float
 * and attendant id, terminal link DU assignments, and any recalculated
 * handovers' openingFloat / expectedCash / varianceAmount. Labels and derived
 * shift totals stay for the background revalidation.
 */
export function withUpdatedOpenShiftSetup<T extends ShiftStatusSlice>(
  status: T,
  result: UpdateOpenShiftSetupResult,
  labels?: { staffNames?: Map<string, string> },
): T {
  const shift = openShift(status, result.shiftId);
  if (!shift) return status;

  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const existingByDu = new Map((shift.staffAssignments ?? []).map((row) => [str(row.duId), row]));
  const nextAssignByDu = new Map(result.staffAssignments.map((a) => [a.duId, a]));
  const staffAssignments = result.staffAssignments.map((next) => {
    const row = existingByDu.get(next.duId);
    const sameUser = row?.userId === next.userId;
    const nextName = sameUser ? row?.userName : labels?.staffNames?.get(next.userId);
    return {
      ...(row ?? { duId: next.duId }),
      duId: next.duId,
      userId: next.userId,
      openingFloat: String(next.openingFloat),
      ...(nextName !== undefined ? { userName: nextName } : {}),
    };
  });

  const readingUpdates = new Map((result.updatedOpeningReadings ?? []).map((r) => [r.nozzleId, r]));
  const nozzleReadings =
    readingUpdates.size > 0 && Array.isArray(shift.nozzleReadings)
      ? shift.nozzleReadings.map((row) => {
          const updated = readingUpdates.get(str(row.nozzleId));
          if (!updated || (row.id !== undefined && row.id !== updated.id)) return row;
          return {
            ...row,
            openingReading: updated.openingReading,
            closingReading: updated.closingReading,
            volumeSold: updated.volumeSold,
          };
        })
      : shift.nozzleReadings;

  const recalcById = new Map(result.recalculatedHandovers.map((h) => [h.id, h]));
  const handovers = (shift.handovers ?? []).map((h) => {
    const updated = recalcById.get(str(h.id));
    if (!updated) return h;
    return {
      ...h,
      openingFloat: updated.openingFloat,
      ...(updated.expectedSales !== undefined ? { expectedSales: updated.expectedSales } : {}),
      expectedCash: updated.expectedCash,
      varianceAmount: updated.varianceAmount,
    };
  });

  const existingLinks = Array.isArray(shift.terminalLinks) ? (shift.terminalLinks as Row[]) : [];
  const existingLinkByTerminal = new Map(existingLinks.map((l) => [str(l.terminalId), l]));
  const terminalLinks = result.terminalLinks.map((l) => {
    const prev = existingLinkByTerminal.get(l.terminalId);
    return {
      ...(prev ?? { id: l.terminalId, label: 'Terminal' }),
      terminalId: l.terminalId,
      duId: l.duId,
    };
  });

  const recon = shift.reconciliation;
  const reconciliation =
    recon && Array.isArray(recon.drawers)
      ? {
          ...recon,
          drawers: recon.drawers.map((d) => {
            const duId = str(d.duId);
            const nextAssign = nextAssignByDu.get(duId);
            const matchingHandover = handovers.find(
              (h) => str(h.duId) === duId && recalcById.has(str(h.id)),
            );
            const updatedHandover = matchingHandover
              ? recalcById.get(str(matchingHandover.id))
              : undefined;
            if (!nextAssign && !updatedHandover) return d;
            return {
              ...d,
              ...(nextAssign ? { openingFloat: nextAssign.openingFloat } : {}),
              ...(updatedHandover
                ? {
                    expectedCash: Number(updatedHandover.expectedCash),
                    variance: Number(updatedHandover.varianceAmount),
                  }
                : {}),
            };
          }),
        }
      : recon;

  return withUpdatedShiftSetupResources(
    withOpenShift(status, {
      ...shift,
      staffAssignments,
      handovers,
      terminalLinks,
      reconciliation,
      ...(nozzleReadings !== undefined ? { nozzleReadings } : {}),
    }),
    result,
  );
}

const withoutShiftOwner = (owners: BusyShiftResources['duIds'], shiftId: string) =>
  Object.fromEntries(Object.entries(owners).filter(([, owner]) => owner.shiftId !== shiftId));

/** Replace the edited Shift's claims from the accepted setup, including in lite status. */
export function withUpdatedShiftSetupResources<T extends ShiftStatusSlice>(
  status: T,
  result: UpdateOpenShiftSetupResult,
): T {
  const { busyResources } = status;
  const shift = openShift(status, result.shiftId);
  if (!busyResources || !shift) return status;
  const owner = {
    shiftId: shift.id,
    shiftLabel: shiftDisplayLabel({ ...shift, shiftId: shift.id }),
  };
  const replace = (owners: BusyShiftResources['duIds'], resourceIds: string[]) => ({
    ...withoutShiftOwner(owners, shift.id),
    ...Object.fromEntries(resourceIds.map((id) => [id, owner])),
  });
  return {
    ...status,
    busyResources: {
      duIds: replace(
        busyResources.duIds,
        result.staffAssignments.map((a) => a.duId),
      ),
      attendantIds: replace(
        busyResources.attendantIds,
        result.staffAssignments.map((a) => a.userId),
      ),
      terminalIds: replace(
        busyResources.terminalIds,
        result.terminalLinks.map((l) => l.terminalId),
      ),
    },
  };
}

/**
 * Patch the cached shift-status payload immediately when an OPEN shift is
 * cancelled (#841), so Cancel & Re-open transitions straight to OpenShiftForm
 * without waiting for the background refetch.
 */
export function withCancelledActiveShift<T extends ShiftStatusSlice>(
  status: T,
  shiftId: string,
): T {
  const shift = openShift(status, shiftId);
  if (!shift) return status;
  const activeShifts = status.activeShifts.filter((current) => current.id !== shiftId);
  return {
    ...status,
    activeShifts,
    ...(status.busyResources && {
      busyResources: {
        duIds: withoutShiftOwner(status.busyResources.duIds, shiftId),
        attendantIds: withoutShiftOwner(status.busyResources.attendantIds, shiftId),
        terminalIds: withoutShiftOwner(status.busyResources.terminalIds, shiftId),
      },
    }),
  };
}
