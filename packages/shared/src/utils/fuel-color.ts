/**
 * Shared fuel color identity (#815): maps a fuel product's code and name to one
 * of the PumpOS-tuned Nozzle color tokens (`--fuel-*`), independent of list
 * order so Petrol, Diesel, Premium, and CNG keep their colors across Desktop
 * and Mobile.
 */

export type FuelColorKey = 'petrol' | 'diesel' | 'premium' | 'cng' | 'other-1' | 'other-2';

export const FUEL_COLOR_KEYS: readonly FuelColorKey[] = [
  'petrol',
  'diesel',
  'premium',
  'cng',
  'other-1',
  'other-2',
] as const;

const FALLBACK_FUEL_COLORS = ['other-1', 'other-2'] as const;

const CNG_RE = /\b(CNG|COMPRESSED NATURAL GAS)\b/;
const PREMIUM_RE =
  /\b(XP\s*95|XP\s*100|XTRA\s*PREMIUM|XTRA\s*MILE|XTRA\s*GREEN|POWER\s*95|POWER\s*99|POWER|V\s*POWER|TURBOJET|PREMIUM|SPEED\s*95|SPEED\s*97)\b/;
const SPEED_ONLY_RE = /\bSPEED\b/;
const HIGH_SPEED_RE = /\bHIGH\s+SPEED\b/;
const PETROL_RE = /\b(MS|PETROL|MOTOR SPIRIT|GASOLINE)\b/;
const DIESEL_RE = /\b(HSD|DIESEL)\b/;

/**
 * Resolve the canonical fuel color token key for a fuel product.
 *
 * Precedence: CNG -> Premium -> Petrol (MS) -> Diesel (HSD) -> deterministic fallback.
 * "High Speed Diesel" resolves to `diesel`, not `premium`.
 */
export function resolveFuelColorKey(
  code?: string | null,
  name?: string | null,
  fallbackIndex = 0,
): FuelColorKey {
  const normalized = `${code ?? ''} ${name ?? ''}`
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();

  if (CNG_RE.test(normalized)) return 'cng';
  if (
    PREMIUM_RE.test(normalized) ||
    (SPEED_ONLY_RE.test(normalized) && !HIGH_SPEED_RE.test(normalized))
  ) {
    return 'premium';
  }
  if (PETROL_RE.test(normalized)) return 'petrol';
  if (DIESEL_RE.test(normalized)) return 'diesel';

  const idx = Number.isFinite(fallbackIndex) ? Math.abs(Math.trunc(fallbackIndex)) : 0;
  return FALLBACK_FUEL_COLORS[idx % FALLBACK_FUEL_COLORS.length];
}
