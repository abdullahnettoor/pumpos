import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { Hono } from 'hono';
import type { FeatureFlagDefinition } from '@pump/shared';
import { featureFlagGuard } from './feature-flag-guard.js';

const SAMPLE_REGISTRY: Record<string, FeatureFlagDefinition> = {
  'rollout.alpha': { defaultEnabled: false, description: 'Alpha' },
  'rollout.beta': { defaultEnabled: false, description: 'Beta' },
};

function makeApp() {
  const app = new Hono<{ Bindings: { FEATURE_FLAGS?: string } }>();
  app.get('/reports/sample', featureFlagGuard('rollout.alpha', SAMPLE_REGISTRY), (c) =>
    c.json({ success: true, data: { ok: true } }),
  );
  return app;
}

describe('featureFlagGuard', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('answers 404 when the flag is off by default', async () => {
    const res = await makeApp().request('/reports/sample');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Not found' },
    });
  });

  it('allows the request when c.env.FEATURE_FLAGS enables the flag', async () => {
    const res = await makeApp().request('/reports/sample', undefined, {
      FEATURE_FLAGS: 'rollout.alpha,rollout.beta',
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { ok: true } });
  });

  it('allows the request when process.env.FEATURE_FLAGS enables the flag', async () => {
    vi.stubEnv('FEATURE_FLAGS', 'rollout.alpha');
    const res = await makeApp().request('/reports/sample');
    expect(res.status).toBe(200);
  });

  it('answers 404 when a different flag is enabled', async () => {
    const res = await makeApp().request('/reports/sample', undefined, {
      FEATURE_FLAGS: 'rollout.beta',
    });
    expect(res.status).toBe(404);
  });
});
