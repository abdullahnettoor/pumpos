import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { reportsRouter } from './reports.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const USER_ID = '33333333-3333-4333-8333-333333333333';
const ENV_ENABLED = { FEATURE_FLAGS: 'reports.wave3' };

function makeFakeDb() {
  const stationRow = {
    id: STATION,
    organizationId: ORG,
    settings: { timezone: 'Asia/Kolkata', business_day_starts_at: '06:00' },
  };
  const snapshotRows = [
    {
      id: 's1',
      organizationId: ORG,
      stationId: STATION,
      businessDate: '2026-12-07',
      totalDebtors: '1000.00',
      totalPayables: '400.00',
      perParty: { debtors: {}, payables: {} },
      generatedAt: new Date('2026-12-07T23:00:00.000Z'),
    },
    {
      id: 's2',
      organizationId: ORG,
      stationId: STATION,
      businessDate: '2026-12-08',
      totalDebtors: '1200.00',
      totalPayables: '400.00',
      perParty: { debtors: {}, payables: {} },
      generatedAt: new Date('2026-12-08T23:00:00.000Z'),
    },
  ];

  let selectCall = 0;
  const makeSelectChain = (rows: unknown[]) => {
    const chain: Record<string, unknown> = {
      from: () => chain,
      where: () => chain,
      orderBy: () => Promise.resolve(rows),
      limit: () => Promise.resolve(rows),
      then: (res: (v: unknown[]) => void, rej?: (e: unknown) => void) =>
        Promise.resolve(rows).then(res, rej),
    };
    return chain;
  };

  const db = {
    select: () => {
      selectCall += 1;
      // 1st select: loadStationClock; subsequent selects: partyBalanceSnapshots
      return makeSelectChain(selectCall === 1 ? [stationRow] : snapshotRows);
    },
    execute: async () => [],
    insert: () => ({
      values: () => ({
        onConflictDoNothing: async () => {},
        returning: async () => [],
      }),
    }),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  };
  return db;
}

function makeApp(db: unknown, role = 'Owner', assignedStationIds: string[] = [STATION]) {
  const app = new Hono<{
    Bindings: { FEATURE_FLAGS?: string };
    Variables: { db: unknown; user: unknown };
  }>();
  app.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', {
      id: USER_ID,
      email: 'owner@example.com',
      fullName: 'Owner',
      organizationId: ORG,
      role,
      assignedStationIds,
    });
    await next();
  });
  app.route('/reports', reportsRouter);
  return app;
}

describe('GET /reports/daily-debtors-payables', () => {
  it('returns 404 when reports.wave3 is disabled', async () => {
    const app = makeApp(makeFakeDb());
    const res = await app.request(
      `/reports/daily-debtors-payables?stationId=${STATION}&from=2026-12-08&to=2026-12-08`,
    );
    expect(res.status).toBe(404);
  });

  it('returns 403 when user lacks accounts.manage', async () => {
    const app = makeApp(makeFakeDb(), 'Staff');
    const res = await app.request(
      `/reports/daily-debtors-payables?stationId=${STATION}&from=2026-12-08&to=2026-12-08`,
      undefined,
      ENV_ENABLED,
    );
    expect(res.status).toBe(403);
  });

  it('returns 400 on invalid customerId or supplierId UUID', async () => {
    const app = makeApp(makeFakeDb());
    const badCust = await app.request(
      `/reports/daily-debtors-payables?stationId=${STATION}&customerId=not-a-uuid`,
      undefined,
      ENV_ENABLED,
    );
    expect(badCust.status).toBe(400);

    const badSupp = await app.request(
      `/reports/daily-debtors-payables?stationId=${STATION}&supplierId=not-a-uuid`,
      undefined,
      ENV_ENABLED,
    );
    expect(badSupp.status).toBe(400);
  });

  it('returns 200 with summary, dailyTrend, debtors, and payables on happy path', async () => {
    const app = makeApp(makeFakeDb());
    const res = await app.request(
      `/reports/daily-debtors-payables?stationId=${STATION}&from=2026-12-08&to=2026-12-08`,
      undefined,
      ENV_ENABLED,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      data: {
        from: string;
        to: string;
        summary: { yesterdayDebtors: number; yesterdayPayables: number };
        dailyTrend: Array<{ date: string; debtors: number; payables: number }>;
      };
    };
    expect(body.success).toBe(true);
    expect(body.data.from).toBe('2026-12-08');
    expect(body.data.to).toBe('2026-12-08');
    expect(body.data.summary.yesterdayDebtors).toBe(1000);
    expect(body.data.summary.yesterdayPayables).toBe(400);
    expect(body.data.dailyTrend).toEqual([{ date: '2026-12-08', debtors: 1200, payables: 400 }]);
  });
});
