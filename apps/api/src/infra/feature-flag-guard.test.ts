import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { Hono } from 'hono';
import { featureFlagGuard } from './feature-flag-guard.js';

function makeApp() {
  const app = new Hono<{ Bindings: { FEATURE_FLAGS?: string } }>();
  app.get('/reports/product-sales', featureFlagGuard('reports.wave1'), (c) =>
    c.json({ success: true, data: { ok: true } }),
  );
  return app;
}

describe('featureFlagGuard', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('answers 404 when the flag is off by default', async () => {
    const res = await makeApp().request('/reports/product-sales');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Not found' },
    });
  });

  it('allows the request when c.env.FEATURE_FLAGS enables the flag', async () => {
    const res = await makeApp().request('/reports/product-sales', undefined, {
      FEATURE_FLAGS: 'reports.wave1,reports.wave2',
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { ok: true } });
  });

  it('allows the request when process.env.FEATURE_FLAGS enables the flag', async () => {
    vi.stubEnv('FEATURE_FLAGS', 'reports.wave1');
    const res = await makeApp().request('/reports/product-sales');
    expect(res.status).toBe(200);
  });

  it('answers 404 when a different wave is enabled', async () => {
    const res = await makeApp().request('/reports/product-sales', undefined, {
      FEATURE_FLAGS: 'reports.wave2,reports.wave3',
    });
    expect(res.status).toBe(404);
  });
});
