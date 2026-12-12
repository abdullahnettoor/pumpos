import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { defaultPermissionsFor } from '@pump/shared';
import { reportsRouter } from './reports.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const OTHER = '99999999-9999-4999-8999-999999999999';

function makeApp(
  featureFlags = '',
  role = 'Manager',
  assignedStationIds = [STATION],
  permissions?: string[],
) {
  const server = new Hono<{
    Bindings: { FEATURE_FLAGS?: string };
    Variables: { db: unknown; user: unknown };
  }>();
  server.use('*', async (c, next) => {
    c.set('db', {});
    c.set('user', {
      id: '33333333-3333-4333-8333-333333333333',
      organizationId: ORG,
      role,
      assignedStationIds,
      permissions,
    });
    await next();
  });
  server.route('/reports', reportsRouter);
  return server;
}

describe('GET /reports/product-purchases', () => {
  it('answers 404 when reports.wave7 is off without reading tenant data', async () => {
    const res = await makeApp().request(
      `/reports/product-purchases?stationId=${STATION}&from=2026-12-01&to=2026-12-31`,
      undefined,
      {},
    );
    expect(res.status).toBe(404);
  });

  it('returns a validation envelope for a missing station when enabled', async () => {
    const res = await makeApp('reports.wave7').request(
      '/reports/product-purchases?from=2026-12-01&to=2026-12-31',
      undefined,
      { FEATURE_FLAGS: 'reports.wave7' },
    );
    expect(res.status).toBe(400);
  });

  it('refuses purchases.viewCosts independently of reports.view', async () => {
    const permissions = [...defaultPermissionsFor('Manager')].filter(
      (permission) => permission !== 'purchases.viewCosts',
    );
    const res = await makeApp('reports.wave7', 'Manager', [STATION], permissions).request(
      `/reports/product-purchases?stationId=${STATION}&from=2026-12-01&to=2026-12-31`,
      undefined,
      { FEATURE_FLAGS: 'reports.wave7' },
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      success: false,
      error: { code: 'FORBIDDEN' },
    });
  });

  it('refuses an unassigned station with the cost permission present', async () => {
    const res = await makeApp(
      'reports.wave7',
      'Manager',
      [STATION],
      [...defaultPermissionsFor('Manager')],
    ).request(
      `/reports/product-purchases?stationId=${OTHER}&from=2026-12-01&to=2026-12-31`,
      undefined,
      { FEATURE_FLAGS: 'reports.wave7' },
    );
    expect(res.status).toBe(403);
  });
});
