/**
 * Phase R rollout feature flags (#735, docs/roadmap/phase-R-reports.md).
 *
 * A Feature Flag is a temporary rollout control (GLOSSARY, ADR 0004), distinct
 * from a Product Capability (`PRODUCT_ACCESS_REGISTRY`). Every wave ships off
 * by default on `dev`/`main`; dev and preview environments can override via a
 * comma-separated list (`FEATURE_FLAGS` on API, `VITE_FEATURE_FLAGS` on UI).
 * Remove each flag once its wave is live.
 */

export interface FeatureFlagDefinition {
  readonly defaultEnabled: boolean;
  readonly description: string;
}

export const FEATURE_FLAGS = {
  'reports.wave1': {
    defaultEnabled: false,
    description: 'Phase R Wave 1: Product-wise Sales report (R01)',
  },
  'reports.wave2': {
    defaultEnabled: false,
    description: 'Phase R Wave 2: Tank Variation & Stock Statement (R04, R03)',
  },
  'reports.wave3': {
    defaultEnabled: false,
    description: 'Phase R Wave 3: Debtors, Creditors & Daily Debtors/Payables (R09, R10, R18)',
  },
  'reports.wave4': {
    defaultEnabled: false,
    description: 'Phase R Wave 4: Attendant Variance, Shift Cash Variance & POS Reconciliation',
  },
  'reports.wave5': {
    defaultEnabled: false,
    description: 'Phase R Wave 5: Cash Book, Day Book & Ledger (R05, R17, R11)',
  },
  'reports.wave6': {
    defaultEnabled: false,
    description: 'Phase R Wave 6: Expense, Income & Profit & Loss (R12, R13, R16)',
  },
  'reports.wave7': {
    defaultEnabled: false,
    description: 'Phase R Wave 7: Product-wise Purchases, GSTR-1 & GSTR-3B (R02, R14, R15)',
  },
} as const satisfies Record<string, FeatureFlagDefinition>;

export type FeatureFlagKey = keyof typeof FEATURE_FLAGS;

export const FEATURE_FLAG_KEYS = Object.keys(FEATURE_FLAGS) as FeatureFlagKey[];

export function isFeatureFlagKey(value: string): value is FeatureFlagKey {
  return Object.prototype.hasOwnProperty.call(FEATURE_FLAGS, value);
}

/**
 * Parse a comma-separated environment override (e.g. `"reports.wave1, reports.wave2"`).
 * Unknown tokens and blanks are ignored.
 */
export function parseFeatureFlagOverrides(raw: string | null | undefined): Set<FeatureFlagKey> {
  const enabled = new Set<FeatureFlagKey>();
  if (!raw) return enabled;
  for (const part of raw.split(',')) {
    const token = part.trim();
    if (isFeatureFlagKey(token)) enabled.add(token);
  }
  return enabled;
}

/**
 * Evaluate whether a feature flag is enabled, combining its code default with
 * an optional comma-separated environment override list.
 */
export function isFeatureFlagEnabled(flag: FeatureFlagKey, overrideRaw?: string | null): boolean {
  if (FEATURE_FLAGS[flag].defaultEnabled) return true;
  return parseFeatureFlagOverrides(overrideRaw).has(flag);
}
