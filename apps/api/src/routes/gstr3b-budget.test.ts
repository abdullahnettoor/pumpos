import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { defaultPermissionsFor } from '@pump/shared';
import { reportsRouter } from './reports.js';
import { makeFakeDb } from './test-fakes.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const OTHER = '99999999-9999-4999-8999-999999999999';
const ENV_ENABLED = { FEATURE_FLAGS: 'reports.wave7' };

function makeApp(
  db: unknown,
  role = 'Manager',
  assignedStationIds = [STATION],
  permissions?: string[],
) {
  const server = new Hono<{
    Bindings: { FEATURE_FLAGS?: string };
    Variables: { db: unknown; user: unknown };
  }>();
  server.use('*', async (c, next) => {
    c.set('db', db);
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

describe('GET /reports/gstr-3b R15 read budget', () => {
  it('answers 404 when reports.wave7 is off without reading tenant data', async () => {
    const { db, counter } = makeFakeDb([[]]);
    const res = await makeApp(db).request(
      `/reports/gstr-3b?stationId=${STATION}&from=2026-12-01&to=2026-12-31`,
      undefined,
      {},
    );
    expect(res.status).toBe(404);
    expect(counter).toMatchObject({ selects: 0, inserts: 0, updates: 0, deletes: 0 });
  });

  it('answers from a bounded fixed set of reads regardless of period length', async () => {
    const periods = ['from=2026-12-01&to=2026-12-01', 'from=2026-07-01&to=2026-12-31'] as const;
    for (const period of periods) {
      const { db, counter } = makeFakeDb([[], [], [], [], []]);
      const res = await makeApp(db, 'Owner', [STATION]).request(
        `/reports/gstr-3b?stationId=${STATION}&${period}`,
        undefined,
        ENV_ENABLED,
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        success: true,
        data: {
          outward: expect.arrayContaining([expect.objectContaining({ code: 'a' })]),
          itcAvailable: expect.arrayContaining([expect.objectContaining({ code: '(5)' })]),
          itcReversed: expect.arrayContaining([expect.objectContaining({ code: '(1)' })]),
          payment: expect.arrayContaining([expect.objectContaining({ head: 'cgst' })]),
          kpis: { outputGst: 0, netItc: 0, payableInCash: 0, nonGstFuel: 0 },
        },
      });
      expect(counter.selects).toBe(5);
      expect(counter.inserts).toBe(0);
      expect(counter.updates).toBe(0);
      expect(counter.deletes).toBe(0);
      expect(counter.executes).toBe(0);
    }
  });

  it('returns a validation envelope for a missing station when enabled without reading', async () => {
    const { db, counter } = makeFakeDb([[]]);
    const res = await makeApp(db).request(
      '/reports/gstr-3b?from=2026-12-01&to=2026-12-31',
      undefined,
      ENV_ENABLED,
    );
    expect(res.status).toBe(400);
    expect(counter.selects).toBe(0);
  });

  it('rejects reversed periods without reading', async () => {
    const { db, counter } = makeFakeDb([[]]);
    const res = await makeApp(db).request(
      `/reports/gstr-3b?stationId=${STATION}&from=2026-12-31&to=2026-12-01`,
      undefined,
      ENV_ENABLED,
    );
    expect(res.status).toBe(400);
    expect(counter.selects).toBe(0);
  });

  it('refuses reports.view independently of other permissions without reading', async () => {
    const { db, counter } = makeFakeDb([[]]);
    const permissions = [...defaultPermissionsFor('Manager')].filter(
      (permission) => permission !== 'reports.view',
    );
    const res = await makeApp(db, 'Manager', [STATION], permissions).request(
      `/reports/gstr-3b?stationId=${STATION}&from=2026-12-01&to=2026-12-31`,
      undefined,
      ENV_ENABLED,
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      success: false,
      error: { code: 'FORBIDDEN' },
    });
    expect(counter.selects).toBe(0);
  });

  it('refuses purchases.viewCosts independently of reports.view without reading', async () => {
    const { db, counter } = makeFakeDb([[]]);
    const permissions = [...defaultPermissionsFor('Manager')].filter(
      (permission) => permission !== 'purchases.viewCosts',
    );
    expect(permissions).toContain('reports.view');
    const res = await makeApp(db, 'Manager', [STATION], permissions).request(
      `/reports/gstr-3b?stationId=${STATION}&from=2026-12-01&to=2026-12-31`,
      undefined,
      ENV_ENABLED,
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      success: false,
      error: { code: 'FORBIDDEN' },
    });
    expect(counter.selects).toBe(0);
  });

  it('refuses an unassigned station without reading', async () => {
    const { db, counter } = makeFakeDb([[]]);
    const res = await makeApp(
      db,
      'Manager',
      [STATION],
      [...defaultPermissionsFor('Manager')],
    ).request(
      `/reports/gstr-3b?stationId=${OTHER}&from=2026-12-01&to=2026-12-31`,
      undefined,
      ENV_ENABLED,
    );
    expect(res.status).toBe(403);
    expect(counter.selects).toBe(0);
  });
});
