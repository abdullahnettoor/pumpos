import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { reportsRouter } from './reports.js';
import { makeFakeDb } from './test-fakes.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const HEAD = '33333333-3333-4333-8333-333333333301';
const ACCOUNT = '44444444-4444-4444-8444-444444444401';
const USER = '55555555-5555-4555-8555-555555555501';
const ENV_ENABLED = { FEATURE_FLAGS: 'reports.wave6' };

function makeApp(db: unknown, role = 'Owner', assignedStationIds: string[] = [STATION]) {
  const app = new Hono<{
    Bindings: { FEATURE_FLAGS?: string };
    Variables: { db: any; user: any };
  }>();
  app.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', {
      id: USER,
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

function expenseRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    date: '2026-12-01',
    createdAt: new Date('2026-12-01T08:00:00.000Z'),
    headId: HEAD,
    head: 'Generator Diesel',
    type: 'DIRECT',
    legacyType: 'DIRECT',
    payee: 'Fuel depot',
    accountId: ACCOUNT,
    account: 'Cash in Hand',
    amount: '1200.00',
    ...overrides,
  };
}

const VALID_QUERY = `stationId=${STATION}&from=2026-12-01&to=2026-12-31`;

describe('GET /reports/expense', () => {
  it('answers 404 when reports.wave6 is off without reading tenant data', async () => {
    const { db, counter } = makeFakeDb([[expenseRow()]]);
    const res = await makeApp(db).request(`/reports/expense?${VALID_QUERY}`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Not found' },
    });
    expect(counter.selects).toBe(0);
  });

  it('returns the Expense Report envelope with subtotals, totals, and Funding Account totals', async () => {
    const { db } = makeFakeDb([
      [
        expenseRow(),
        expenseRow({
          id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
          date: '2026-12-02',
          payee: 'Top-up',
          amount: '300.00',
        }),
        expenseRow({
          id: '99999999-9999-4999-8999-999999999999',
          date: '2026-12-03',
          headId: '33333333-3333-4333-8333-333333333302',
          head: 'Office Stationery',
          type: 'INDIRECT',
          legacyType: 'INDIRECT',
          payee: 'Paper',
          accountId: '44444444-4444-4444-8444-444444444402',
          account: 'Bank',
          amount: '200.00',
        }),
      ],
    ]);
    const res = await makeApp(db).request(
      `/reports/expense?${VALID_QUERY}`,
      undefined,
      ENV_ENABLED,
    );
    // The fake reader returns rows; query filtering is tested in core. This proves route shape.
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.totals.grand).toBe(1700);
    expect(body.data.totals.direct).toBe(1500);
    expect(body.data.totals.indirect).toBe(200);
    expect(body.data.byHead.map((h: any) => h.head)).toContain('Generator Diesel');
    expect(body.data.byAccount.map((a: any) => a.account)).toContain('Cash in Hand');
    expect(body.data.filters.head).toBe('All heads');
  });

  it('accepts type=DIRECT and type=INDIRECT but rejects invalid type, dates, ids, and missing period', async () => {
    for (const type of ['DIRECT', 'INDIRECT']) {
      const { db } = makeFakeDb([[]]);
      const res = await makeApp(db).request(
        `/reports/expense?${VALID_QUERY}&type=${type}`,
        undefined,
        ENV_ENABLED,
      );
      expect(res.status).toBe(200);
    }

    const { db } = makeFakeDb([[]]);
    const app = makeApp(db);
    const badRequests = [
      `/reports/expense?${VALID_QUERY}&type=Direct`,
      `/reports/expense?${VALID_QUERY}&type=DIRECTX`,
      `/reports/expense?${VALID_QUERY}&headId=not-a-uuid`,
      `/reports/expense?${VALID_QUERY}&fundingAccountId=not-a-uuid`,
      `/reports/expense?stationId=${STATION}&from=2026-12-01&to=2026-12-32`,
      `/reports/expense?stationId=${STATION}&from=2026-12-31&to=2026-12-01`,
      `/reports/expense?stationId=${STATION}&from=2026-12-01`,
      `/reports/expense?stationId=not-a-uuid&from=2026-12-01&to=2026-12-31`,
      `/reports/expense?stationId=&from=2026-12-01&to=2026-12-31&type=DIRECT`,
    ];
    for (const url of badRequests) {
      const res = await app.request(url, undefined, ENV_ENABLED);
      expect(res.status, url).toBe(400);
      const body = (await res.json()) as any;
      expect(body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('refuses missing station, foreign station, and non-report roles', async () => {
    const { db, counter } = makeFakeDb([[]]);
    expect(
      (
        await makeApp(db).request(
          '/reports/expense?from=2026-12-01&to=2026-12-31',
          undefined,
          ENV_ENABLED,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await makeApp(db, 'Manager', [STATION]).request(
          `/reports/expense?stationId=st-foreign&from=2026-12-01&to=2026-12-31`,
          undefined,
          ENV_ENABLED,
        )
      ).status,
    ).toBe(403);
    for (const role of ['Staff', 'Attendant']) {
      const res = await makeApp(db, role).request(
        `/reports/expense?${VALID_QUERY}`,
        undefined,
        ENV_ENABLED,
      );
      expect(res.status).toBe(403);
    }
    expect(counter.selects).toBe(0);
  });
});
