import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { reportsRouter } from './reports.js';

const STATION = '22222222-2222-4222-8222-222222222222';
const app = (featureFlags = '', role = 'Manager') => {
  const server = new Hono<any>();
  server.use('*', async (c, next) => {
    c.set('db', {});
    c.set('user', {
      organizationId: '11111111-1111-4111-8111-111111111111',
      role,
      assignedStationIds: [STATION],
    });
    c.env = { FEATURE_FLAGS: featureFlags };
    await next();
  });
  server.route('/api/reports', reportsRouter);
  return server;
};

describe('GET /reports/product-purchases feature flag', () => {
  it('answers 404 while reports.wave7 is off without reading tenant data', async () => {
    const res = await app().request(
      `/api/reports/product-purchases?stationId=${STATION}&from=2026-12-01&to=2026-12-31`,
    );
    expect(res.status).toBe(404);
  });

  it('returns a validation envelope for a missing station when enabled', async () => {
    const res = await app('reports.wave7').request(
      '/api/reports/product-purchases?from=2026-12-01&to=2026-12-31',
    );
    expect(res.status).toBe(400);
  });

  it('refuses a role without purchases.viewCosts', async () => {
    const res = await app('reports.wave7', 'Staff').request(
      `/api/reports/product-purchases?stationId=${STATION}&from=2026-12-01&to=2026-12-31`,
    );
    expect([403, 404]).toContain(res.status);
  });
});
