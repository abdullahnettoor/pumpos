import { roundQty } from './money.js';

/**
 * Drawer reconciliation at Handover (ADR 0005): one formula shared by the API
 * use-case (`record-handover`) and the mobile handover form's live preview, so
 * the figure an attendant sees before saving is the one the server records.
 *
 * The pouch holds the Opening Float plus the Drawer's cash sales, less what was
 * dropped or spent. Cash sales exclude discounts and internal consumption and are
 * the portion of metered fuel + merchandise cash
 * not settled by card, UPI, credit or OMC card.
 */

/**
 * Metered fuel volume and value for one nozzle reading, shared by
 * `RecordHandover` and first-shift opening reading recalculation in
 * `UpdateOpenShiftSetup`.
 */
export function nozzleFuelSales(input: {
  openingReading: number;
  closingReading: number;
  testingVolume: number;
  unitPrice: number;
}): { grossVolume: number; netVolume: number; sales: number } {
  const grossVolume = roundQty(input.closingReading - input.openingReading);
  const netVolume = grossVolume - input.testingVolume;
  return { grossVolume, netVolume, sales: netVolume * input.unitPrice };
}

export interface DrawerReconciliationInput {
  openingFloat: number;
  /** Σ net litres × unit price over the Drawer's nozzles. */
  expectedFuelSales: number;
  /**
   * Product cash this Drawer counts: the Attendant's whole product cash on the
   * Drawer `productCashDrawer` names, 0 on their other Drawers (#419).
   */
  merchandiseCash: number;
  cardHandedOver: number;
  upiHandedOver: number;
  /** Fleet fuel-on-credit recorded against this Drawer (a receivable). */
  creditSales: number;
  /** OMC fuel-card sales recorded against this Drawer. */
  omcCardSales: number;
  cashHandedOver: number;
  cashDrops: number;
  drawerExpenses?: number;
  /** Rupee value of metered fuel own use only. Shelf stock never enters merchandiseCash. */
  ownUse?: number;
  /** Only discounts not already netted from the sale amount. */
  discounts?: number;
}

export interface DrawerReconciliation {
  /** Metered fuel + merchandise cash, unrounded. */
  expectedTotal: number;
  /** Card + UPI + credit + OMC card, unrounded. */
  nonCash: number;
  /** Cash + non-cash, unrounded. */
  declaredTotal: number;
  /** Expected total not settled by non-cash, to the paisa. */
  cashSales: number;
  /** What the pouch should hold, to the paisa. */
  expectedCash: number;
  /** Declared cash − expected cash, to the paisa. Negative is short. */
  varianceAmount: number;
}

/** To the paisa; `|| 0` normalises -0. */
const roundPaise = (value: number) => Math.round(value * 100) / 100 || 0;

export function reconcileDrawer(input: DrawerReconciliationInput): DrawerReconciliation {
  const expectedTotal = input.expectedFuelSales + input.merchandiseCash;
  const nonCash =
    input.cardHandedOver + input.upiHandedOver + input.creditSales + input.omcCardSales;
  const declaredTotal = input.cashHandedOver + nonCash;
  const cashSales = expectedTotal - nonCash - (input.discounts ?? 0) - (input.ownUse ?? 0);
  const rawExpectedCash =
    input.openingFloat + cashSales - input.cashDrops - (input.drawerExpenses ?? 0);
  return {
    expectedTotal,
    nonCash,
    declaredTotal,
    cashSales: roundPaise(cashSales),
    expectedCash: roundPaise(rawExpectedCash),
    varianceAmount: roundPaise(input.cashHandedOver - rawExpectedCash),
  };
}

/**
 * Recover a Drawer's cash sales from its stored reconciliation figures:
 * `expectedCash = openingFloat + cashSales - cashDrops - drawerExpenses`,
 * so `cashSales = expectedCash - openingFloat + cashDrops + drawerExpenses`.
 */
export function deriveDrawerCashSales(input: {
  expectedCash: number;
  openingFloat: number;
  cashDrops: number;
  drawerExpenseTotal?: number;
}): number {
  return roundPaise(
    input.expectedCash - input.openingFloat + input.cashDrops + (input.drawerExpenseTotal ?? 0),
  );
}
