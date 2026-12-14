import { describe, expect, it } from 'vite-plus/test';
import {
  FEATURE_FLAGS,
  FEATURE_FLAG_KEYS,
  isFeatureFlagEnabled,
  isFeatureFlagKey,
  parseFeatureFlagOverrides,
  type FeatureFlagDefinition,
} from './feature-flags.js';

const SAMPLE_REGISTRY: Record<string, FeatureFlagDefinition> = {
  'rollout.alpha': { defaultEnabled: false, description: 'Alpha rollout' },
  'rollout.beta': { defaultEnabled: false, description: 'Beta rollout' },
  'rollout.alwaysOn': { defaultEnabled: true, description: 'Default-on flag' },
};

describe('feature flags registry', () => {
  it('starts with no active rollout flags registered', () => {
    expect(FEATURE_FLAG_KEYS).toEqual([]);
    expect(FEATURE_FLAGS).toEqual({});
    expect(isFeatureFlagEnabled('unknown.flag', 'unknown.flag')).toBe(false);
  });

  it('enables default-on flags and flags listed in a comma-separated override', () => {
    expect(isFeatureFlagEnabled('rollout.alwaysOn', '', SAMPLE_REGISTRY)).toBe(true);
    expect(isFeatureFlagEnabled('rollout.alpha', undefined, SAMPLE_REGISTRY)).toBe(false);
    expect(isFeatureFlagEnabled('rollout.alpha', 'rollout.alpha', SAMPLE_REGISTRY)).toBe(true);
    expect(isFeatureFlagEnabled('rollout.beta', 'rollout.alpha', SAMPLE_REGISTRY)).toBe(false);
    expect(
      isFeatureFlagEnabled('rollout.beta', ' rollout.alpha , rollout.beta ', SAMPLE_REGISTRY),
    ).toBe(true);
  });

  it('ignores unknown tokens when parsing overrides', () => {
    const parsed = parseFeatureFlagOverrides(
      'rollout.alpha, , bogus.flag, rollout.beta',
      SAMPLE_REGISTRY,
    );
    expect([...parsed]).toEqual(['rollout.alpha', 'rollout.beta']);
    expect(isFeatureFlagKey('rollout.alpha', SAMPLE_REGISTRY)).toBe(true);
    expect(isFeatureFlagKey('unknown', SAMPLE_REGISTRY)).toBe(false);
  });
});
