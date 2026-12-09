import { describe, expect, it } from 'vite-plus/test';
import {
  FEATURE_FLAGS,
  FEATURE_FLAG_KEYS,
  isFeatureFlagEnabled,
  isFeatureFlagKey,
  parseFeatureFlagOverrides,
} from './feature-flags.js';

describe('feature flags registry', () => {
  it('defines reports.wave1 through reports.wave7, all off by default', () => {
    expect(FEATURE_FLAG_KEYS).toEqual([
      'reports.wave1',
      'reports.wave2',
      'reports.wave3',
      'reports.wave4',
      'reports.wave5',
      'reports.wave6',
      'reports.wave7',
    ]);
    for (const key of FEATURE_FLAG_KEYS) {
      expect(FEATURE_FLAGS[key].defaultEnabled).toBe(false);
      expect(isFeatureFlagEnabled(key)).toBe(false);
      expect(isFeatureFlagEnabled(key, '')).toBe(false);
    }
  });

  it('enables only flags listed in a comma-separated override', () => {
    expect(isFeatureFlagEnabled('reports.wave1', 'reports.wave1')).toBe(true);
    expect(isFeatureFlagEnabled('reports.wave2', 'reports.wave1')).toBe(false);
    expect(isFeatureFlagEnabled('reports.wave2', ' reports.wave1 , reports.wave2 ')).toBe(true);
    expect(
      isFeatureFlagEnabled('reports.wave3', 'reports.wave1, unknown.flag, reports.wave2'),
    ).toBe(false);
  });

  it('ignores unknown tokens when parsing overrides', () => {
    const parsed = parseFeatureFlagOverrides('reports.wave1, , bogus.flag, reports.wave4');
    expect([...parsed]).toEqual(['reports.wave1', 'reports.wave4']);
    expect(isFeatureFlagKey('reports.wave1')).toBe(true);
    expect(isFeatureFlagKey('unknown')).toBe(false);
  });
});
