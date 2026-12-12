import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { reportsRouter } from './reports.js';
import { makeFakeDb } from './test-fakes.js';

const STATION = '22222222-2222-4222-8222-222222222222';
const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '66666666-6666-4666-8666-666666666601';
const ENV_ENABLED = { FEATURE_FLAGS: 'reports.wave6' };

function app(db: unknown) {
  const server = new Hono<{
    Bindings: { FEATURE_FLAGS?: string };
    Variables: { db: any; user: any };
  }>();
  server.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', {
      id: USER,
      email: 'owner@example.com',
      fullName: 'Owner',
      organizationId: ORG,
      role: 'Owner',
      assignedStationIds: [STATION],
    });
    await next();
  });
  server.route('/reports', reportsRouter);
  return server;
}

describe('GET /reports/profit-loss R16 read budget', () => {
  it('returns 404 while reports.wave6 is off without reads or writes', async () => {
    const { db, counter } = makeFakeDb([]);
    const response = await app(db).request(
      `/reports/profit-loss?stationId=${STATION}&from=2026-10-01&to=2026-10-31`,
    );
    expect(response.status).toBe(404);
    expect(counter).toMatchObject({ selects: 0, inserts: 0, updates: 0, deletes: 0, executes: 0 });
  });

  it('answers from a fixed 7-SELECT parallel read budget with zero writes for any closed period', async () => {
    const periods = ['from=2026-10-01&to=2026-10-01', 'from=2026-07-01&to=2026-12-31'] as const;
    for (const period of periods) {
      const { db, counter } = makeFakeDb([[], [], [], [], [], [], []]);
      const response = await app(db).request(
        `/reports/profit-loss?stationId=${STATION}&${period}`,
        undefined,
        ENV_ENABLED,
      );
      expect(response.status).toBe(200);
      expect(counter.selects).toBe(7);
      expect(counter.inserts).toBe(0);
      expect(counter.updates).toBe(0);
      expect(counter.deletes).toBe(0);
      expect(counter.executes).toBe(0);
    }
  });

  it('rejects invalid periods before touching the database', async () => {
    const { db, counter } = makeFakeDb([]);
    const response = await app(db).request(
      `/reports/profit-loss?stationId=${STATION}&from=2026-02-31&to=2026-03-01`,
      undefined,
      ENV_ENABLED,
    );
    expect(response.status).toBe(400);
    expect(counter.selects).toBe(0);
  });
});
