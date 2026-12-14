import {
  isFeatureFlagEnabled,
  type FeatureFlagDefinition,
  type FeatureFlagKey,
} from '@pump/shared';

let testOverrideRaw: string | null | undefined;

/**
 * Client-side Feature Flag evaluation.
 *
 * Reads the comma-separated `VITE_FEATURE_FLAGS` environment override baked at
 * build time (`apps/console` / `apps/desktop`).
 */
export function isFeatureEnabled(
  flag: FeatureFlagKey,
  registry?: Record<string, FeatureFlagDefinition>,
): boolean {
  const raw =
    testOverrideRaw !== undefined
      ? testOverrideRaw
      : ((import.meta as unknown as { env?: Record<string, string | undefined> }).env
          ?.VITE_FEATURE_FLAGS ??
        (typeof process !== 'undefined' ? process.env?.VITE_FEATURE_FLAGS : undefined));
  return isFeatureFlagEnabled(flag, raw, registry);
}

/** Test seam: override `VITE_FEATURE_FLAGS` cleanly between unit tests (`undefined` clears). */
export function __setFeatureFlagOverridesForTests(raw: string | null | undefined): void {
  testOverrideRaw = raw;
}
