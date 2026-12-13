import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import type { FeatureFlagDefinition } from '@pump/shared';
import { __setFeatureFlagOverridesForTests, isFeatureEnabled } from './featureFlags.js';

const SAMPLE_REGISTRY: Record<string, FeatureFlagDefinition> = {
  'rollout.alpha': { defaultEnabled: false, description: 'Alpha' },
  'rollout.beta': { defaultEnabled: false, description: 'Beta' },
  'rollout.gamma': { defaultEnabled: false, description: 'Gamma' },
};

describe('isFeatureEnabled', () => {
  afterEach(() => {
    __setFeatureFlagOverridesForTests(undefined);
    vi.unstubAllEnvs();
  });

  it('returns false by default for off-by-default flags', () => {
    expect(isFeatureEnabled('rollout.alpha', SAMPLE_REGISTRY)).toBe(false);
    expect(isFeatureEnabled('rollout.gamma', SAMPLE_REGISTRY)).toBe(false);
  });

  it('respects VITE_FEATURE_FLAGS env override', () => {
    vi.stubEnv('VITE_FEATURE_FLAGS', 'rollout.alpha, rollout.gamma');
    expect(isFeatureEnabled('rollout.alpha', SAMPLE_REGISTRY)).toBe(true);
    expect(isFeatureEnabled('rollout.beta', SAMPLE_REGISTRY)).toBe(false);
    expect(isFeatureEnabled('rollout.gamma', SAMPLE_REGISTRY)).toBe(true);
  });

  it('respects the test override helper', () => {
    __setFeatureFlagOverridesForTests('rollout.beta');
    expect(isFeatureEnabled('rollout.alpha', SAMPLE_REGISTRY)).toBe(false);
    expect(isFeatureEnabled('rollout.beta', SAMPLE_REGISTRY)).toBe(true);
  });
});
