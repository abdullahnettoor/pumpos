import { DAYS_OF_COVER_WINDOW, deriveTankLevel, resolveFuelColorKey } from '@pump/shared';
import type { DecantationView, TankLevel, TankLevelSettings } from '@pump/shared';
import { FUEL_BG_CLASS, type DensityState } from '../../../../pump-ds/index.js';

/**
 * One tank in a fuel block: the shared tank-level model (#520) — tone from the
 * station's tank levels, the same ones the alerts bell and mobile use.
 */
export interface FuelTank extends TankLevel {
  id: string;
  name: string;
}

/** One row of `GET /transactions/inventory/status` (fields this card reads). */
export interface InventoryTankRow {
  id: string;
  name?: string | null;
  productId: string;
  capacity: number | string;
  currentVolume: number | string;
  daysOfCover?: number | null;
  waitingOnDecantation?: boolean;
}

export function deriveFuelTanks(
  rows: readonly InventoryTankRow[],
  productId: string,
  tankLevels: TankLevelSettings,
): FuelTank[] {
  return rows
    .filter((t) => t.productId === productId)
    .map((t) => ({
      id: String(t.id),
      name: String(t.name ?? ''),
      ...deriveTankLevel(t, tankLevels),
    }));
}

export const coverFallback = `cover after ${DAYS_OF_COVER_WINDOW} days of sales`;

/** A fuel card gets the red outline for a critical tank or a density jump. */
export const needsAttention = (tanks: FuelTank[], density: DensityState | null) =>
  tanks.some((t) => t.tone === 'critical') || density?.kind === 'jump';

/** The tanker waiting to be measured for one fuel (quantity/time may be unknown). */
export interface PendingDecant {
  /** Litres per the linked purchase invoice; null when not linked yet. */
  qtyL: number | null;
  /** ISO instant the unload started (else the record was created). */
  since: string | null;
}

/**
 * Pending Decantation for a fuel, from the Decantation list (PENDING_MEASUREMENT).
 * The tank status endpoint only carries a boolean; quantity comes from the
 * linked invoice and time from the unload start.
 */
export function derivePendingDecant(
  decants: readonly DecantationView[],
  productId: string,
): PendingDecant | null {
  const mine = decants
    .filter(
      (d) => d.status === 'PENDING_MEASUREMENT' && d.lines.some((l) => l.productId === productId),
    )
    .sort((a, b) =>
      (a.unloadStartedAt ?? a.createdAt).localeCompare(b.unloadStartedAt ?? b.createdAt),
    );
  if (mine.length === 0) return null;
  let qty = 0;
  let known = false;
  for (const d of mine) {
    const q = d.links?.find((l) => l.productId === productId)?.invoiceQty;
    if (q != null) {
      qty += q;
      known = true;
    }
  }
  return { qtyL: known ? qty : null, since: mine[0].unloadStartedAt ?? mine[0].createdAt };
}

/** Plan purchase is offered only for a critical tank with nothing waiting to decant. */
export const shouldPlanPurchase = (tanks: FuelTank[]) =>
  tanks.some((t) => t.tone === 'critical') && !tanks.some((t) => t.waitingOnDecantation);

/**
 * Header swatch colour for a fuel (#815): resolves via the shared PumpOS-tuned
 * Nozzle palette (`--fuel-*`), keyed on product code/name so a fuel keeps its
 * colour whatever order the API returns.
 */
export function fuelSwatch(code: string, name: string, index: number): string {
  return FUEL_BG_CLASS[resolveFuelColorKey(code, name, index)];
}
