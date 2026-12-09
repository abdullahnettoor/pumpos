import type { MiddlewareHandler } from 'hono';
import { isFeatureFlagEnabled, type FeatureFlagKey } from '@pump/shared';

type FeatureFlagEnv = {
  FEATURE_FLAGS?: string;
};

/**
 * Gate a route on a Phase R rollout Feature Flag (#735).
 *
 * When the flag is off, the route answers 404 as if it does not exist so a
 * hidden report cannot be called directly. Reads `c.env?.FEATURE_FLAGS` (Worker
 * bindings) with a `process.env.FEATURE_FLAGS` fallback for Node/test runners.
 */
export function featureFlagGuard(
  flag: FeatureFlagKey,
): MiddlewareHandler<{ Bindings: FeatureFlagEnv }> {
  return async (c, next) => {
    const raw =
      c.env?.FEATURE_FLAGS ??
      (typeof process !== 'undefined' ? process.env?.FEATURE_FLAGS : undefined);
    if (!isFeatureFlagEnabled(flag, raw)) {
      return c.json({ success: false, error: { code: 'NOT_FOUND', message: 'Not found' } }, 404);
    }
    await next();
  };
}
