/**
 * Temporary rollout feature flags (GLOSSARY, ADR 0004).
 *
 * A Feature Flag is a temporary rollout control, distinct from a Product
 * Capability (`PRODUCT_ACCESS_REGISTRY`). Register new flags here while a
 * rollout is in progress and remove them once live. Dev and preview
 * environments can override via a comma-separated list (`FEATURE_FLAGS` on API,
 * `VITE_FEATURE_FLAGS` on UI).
 */

export interface FeatureFlagDefinition {
  readonly defaultEnabled: boolean;
  readonly description: string;
}

export const FEATURE_FLAGS: Record<string, FeatureFlagDefinition> = {};

export type FeatureFlagKey = keyof typeof FEATURE_FLAGS;

export const FEATURE_FLAG_KEYS: FeatureFlagKey[] = Object.keys(FEATURE_FLAGS);

export function isFeatureFlagKey(
  value: string,
  registry: Record<string, FeatureFlagDefinition> = FEATURE_FLAGS,
): value is FeatureFlagKey {
  return Object.prototype.hasOwnProperty.call(registry, value);
}

/**
 * Parse a comma-separated environment override (e.g. `"flag.a, flag.b"`).
 * Unknown tokens and blanks are ignored.
 */
export function parseFeatureFlagOverrides(
  raw: string | null | undefined,
  registry: Record<string, FeatureFlagDefinition> = FEATURE_FLAGS,
): Set<FeatureFlagKey> {
  const enabled = new Set<FeatureFlagKey>();
  if (!raw) return enabled;
  for (const part of raw.split(',')) {
    const token = part.trim();
    if (isFeatureFlagKey(token, registry)) enabled.add(token);
  }
  return enabled;
}

/**
 * Evaluate whether a feature flag is enabled, combining its code default with
 * an optional comma-separated environment override list.
 */
export function isFeatureFlagEnabled(
  flag: FeatureFlagKey,
  overrideRaw?: string | null,
  registry: Record<string, FeatureFlagDefinition> = FEATURE_FLAGS,
): boolean {
  const definition = registry[flag];
  if (!definition) return false;
  if (definition.defaultEnabled) return true;
  return parseFeatureFlagOverrides(overrideRaw, registry).has(flag);
}
