import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import type { ProfitLossStatementReport } from '@pump/shared';
import { reportsRouter } from './reports.js';
import { makeFakeDb } from './test-fakes.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const USER = '66666666-6666-4666-8666-666666666601';
const ENV_ENABLED = { FEATURE_FLAGS: 'reports.wave6' };

function makeApp(
  db: unknown,
  role: 'Owner' | 'Manager' | 'Accountant' | 'Staff' = 'Owner',
  extra: Record<string, unknown> = {},
) {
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
      role,
      assignedStationIds: [STATION],
      ...extra,
    });
    await next();
  });
  server.route('/reports', reportsRouter);
  return server;
}

describe('GET /reports/profit-loss (R16)', () => {
  it('returns 404 when reports.wave6 is off', async () => {
    const { db } = makeFakeDb([]);
    const res = await makeApp(db).request(
      `/reports/profit-loss?stationId=${STATION}&from=2026-10-01&to=2026-10-31`,
    );
    expect(res.status).toBe(404);
  });

  it('refuses non-Owner roles with 403 (finance.viewProfitLoss is Owner-only)', async () => {
    for (const role of ['Manager', 'Accountant', 'Staff'] as const) {
      const { db } = makeFakeDb([]);
      const res = await makeApp(db, role).request(
        `/reports/profit-loss?stationId=${STATION}&from=2026-10-01&to=2026-10-31`,
        undefined,
        ENV_ENABLED,
      );
      expect(res.status).toBe(403);
    }
  });

  it('refuses unassigned stationId with 403 for station-scoped caller granted finance.viewProfitLoss', async () => {
    const { db } = makeFakeDb([]);
    const foreignStation = '99999999-9999-4999-8999-999999999999';
    const res = await makeApp(db, 'Manager', {
      effectivePermissions: ['reports.view', 'finance.viewProfitLoss'],
    }).request(
      `/reports/profit-loss?stationId=${foreignStation}&from=2026-10-01&to=2026-10-31`,
      undefined,
      ENV_ENABLED,
    );
    expect(res.status).toBe(403);
  });

  it('returns 400 for invalid period or missing stationId', async () => {
    const { db } = makeFakeDb([]);
    const badRange = await makeApp(db).request(
      `/reports/profit-loss?stationId=${STATION}&from=2026-10-31&to=2026-10-01`,
      undefined,
      ENV_ENABLED,
    );
    expect(badRange.status).toBe(400);

    const missingStation = await makeApp(db).request(
      '/reports/profit-loss?from=2026-10-01&to=2026-10-31',
      undefined,
      ENV_ENABLED,
    );
    expect(missingStation.status).toBe(400);
  });

  it('composes trading, net-of-GST income, Direct/Indirect expenses, and comparison period', async () => {
    const { db } = makeFakeDb([
      [{ name: 'Sree Lakshmi Fuels' }],
      [
        {
          businessDate: '2026-10-10',
          snapshotData: {
            pnl: {
              byProduct: [
                {
                  productId: 'p-ms',
                  name: 'Petrol (MS)',
                  code: 'MS',
                  kind: 'fuel',
                  quantity: 500,
                  revenue: 50000,
                  cogs: 48000,
                  margin: 2000,
                },
              ],
            },
          },
        },
        {
          businessDate: '2026-09-10',
          snapshotData: {
            pnl: {
              byProduct: [
                {
                  productId: 'p-ms',
                  name: 'Petrol (MS)',
                  code: 'MS',
                  kind: 'fuel',
                  quantity: 400,
                  revenue: 40000,
                  cogs: 38400,
                  margin: 1600,
                },
              ],
            },
          },
        },
      ],
      [], // openDays
      [], // productGstRows
      [
        {
          date: '2026-10-12',
          headId: 'inc-1',
          headName: 'Rent',
          amount: '11800.00',
          taxableAmount: '10000.00',
          gst: '1800.00',
        },
        {
          date: '2026-09-12',
          headId: 'inc-1',
          headName: 'Rent',
          amount: '9440.00',
          taxableAmount: null,
          gst: '1440.00',
        },
      ],
      [
        {
          date: '2026-10-14',
          headId: 'exp-1',
          headName: 'Power',
          kind: 'DIRECT',
          legacyKind: 'DIRECT',
          amount: '1500.00',
        },
        {
          date: '2026-10-15',
          headId: 'exp-2',
          headName: 'Salary',
          kind: 'INDIRECT',
          legacyKind: 'INDIRECT',
          amount: '3000.00',
        },
      ],
      [{ id: 'p-ms', unit: 'L' }],
    ]);

    const res = await makeApp(db).request(
      `/reports/profit-loss?stationId=${STATION}&from=2026-10-01&to=2026-10-31`,
      undefined,
      ENV_ENABLED,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: true; data: ProfitLossStatementReport };
    expect(body.success).toBe(true);
    expect(body.data.stationName).toBe('Sree Lakshmi Fuels');
    expect(body.data.periods).toEqual({ now: 'Oct 2026', prev: 'Sep 2026' });
    expect(body.data.totals.revenue).toMatchObject({ now: 50000, prev: 40000, change: 10000 });
    expect(body.data.totals.gross).toMatchObject({ now: 2000, prev: 1600, change: 400 });
    expect(body.data.totals.income).toMatchObject({ now: 10000, prev: 8000, change: 2000 });
    expect(body.data.totals.direct).toMatchObject({ now: 1500, prev: 0 });
    expect(body.data.totals.indirect).toMatchObject({ now: 3000, prev: 0 });
    expect(body.data.totals.net).toMatchObject({ now: 7500, prev: 9600, change: -2100 });
  });
});
