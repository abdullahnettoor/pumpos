import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { __setFeatureFlagOverridesForTests, isFeatureEnabled } from './featureFlags.js';

describe('isFeatureEnabled', () => {
  afterEach(() => {
    __setFeatureFlagOverridesForTests(undefined);
    vi.unstubAllEnvs();
  });

  it('returns false by default for Phase R wave flags', () => {
    expect(isFeatureEnabled('reports.wave1')).toBe(false);
    expect(isFeatureEnabled('reports.wave7')).toBe(false);
  });

  it('respects VITE_FEATURE_FLAGS env override', () => {
    vi.stubEnv('VITE_FEATURE_FLAGS', 'reports.wave1, reports.wave3');
    expect(isFeatureEnabled('reports.wave1')).toBe(true);
    expect(isFeatureEnabled('reports.wave2')).toBe(false);
    expect(isFeatureEnabled('reports.wave3')).toBe(true);
  });

  it('respects the test override helper', () => {
    __setFeatureFlagOverridesForTests('reports.wave2');
    expect(isFeatureEnabled('reports.wave1')).toBe(false);
    expect(isFeatureEnabled('reports.wave2')).toBe(true);
  });
});
