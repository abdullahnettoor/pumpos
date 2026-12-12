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

function incomeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    date: '2026-12-01',
    createdAt: new Date('2026-12-01T08:00:00.000Z'),
    headId: HEAD,
    head: 'Commission',
    type: 'DIRECT',
    legacyType: 'DIRECT',
    payer: 'IOCL',
    accountId: ACCOUNT,
    account: 'Bank',
    taxable: '1000.00',
    gstRate: '18.00',
    gst: '180.00',
    amount: '1180.00',
    ...overrides,
  };
}

const VALID_QUERY = `stationId=${STATION}&from=2026-12-01&to=2026-12-31`;

describe('GET /reports/income', () => {
  it('answers 404 when reports.wave6 is off without reading tenant data', async () => {
    const { db, counter } = makeFakeDb([[incomeRow()]]);
    const res = await makeApp(db).request(`/reports/income?${VALID_QUERY}`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Not found' },
    });
    expect(counter.selects).toBe(0);
  });

  it('returns the Income Report envelope with per-head taxable, GST and total, Direct / Indirect totals, Funding Account totals, and filters', async () => {
    const { db } = makeFakeDb([
      [
        incomeRow(),
        incomeRow({
          id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
          date: '2026-12-02',
          payer: 'Pump',
          accountId: '44444444-4444-4444-8444-444444444402',
          account: 'Cash in Hand',
          taxable: '500.00',
          gstRate: '18.00',
          gst: '90.00',
          amount: '590.00',
        }),
        incomeRow({
          id: '99999999-9999-4999-8999-999999999999',
          date: '2026-12-03',
          headId: '33333333-3333-4333-8333-333333333302',
          head: 'Rent from ATM',
          type: 'INDIRECT',
          legacyType: 'INDIRECT',
          payer: 'Fresh Mart',
          taxable: '2000.00',
          gstRate: '18.00',
          gst: '360.00',
          amount: '2360.00',
        }),
      ],
    ]);
    const res = await makeApp(db).request(`/reports/income?${VALID_QUERY}`, undefined, ENV_ENABLED);
    // The fake reader returns rows; query filtering is tested in core. This proves route shape.
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.totals.grand).toEqual({ taxable: 3500, gst: 630, amount: 4130 });
    expect(body.data.totals.direct).toEqual({ taxable: 1500, gst: 270, amount: 1770 });
    expect(body.data.totals.indirect).toEqual({ taxable: 2000, gst: 360, amount: 2360 });
    expect(body.data.byHead).toContainEqual(
      expect.objectContaining({
        head: 'Commission',
        type: 'DIRECT',
        entries: 2,
        taxable: 1500,
        gst: 270,
        amount: 1770,
      }),
    );
    expect(body.data.byAccount).toContainEqual(
      expect.objectContaining({ account: 'Bank', entries: 2, amount: 3540 }),
    );
    expect(body.data.filters.head).toBe('All heads');
    expect(body.data.filters.type).toBe('All types');
    expect(body.data.filters.account).toBe('All Funding Accounts');
    expect(body.data.filters.period).toBe('1–31 Dec 2026');
  });

  it('forwards period, head, type, and Funding Account filters; accepts DIRECT and INDIRECT; rejects invalid type, dates, ids, and missing period', async () => {
    for (const type of ['DIRECT', 'INDIRECT']) {
      const { db } = makeFakeDb([[]]);
      const res = await makeApp(db).request(
        `/reports/income?${VALID_QUERY}&type=${type}`,
        undefined,
        ENV_ENABLED,
      );
      expect(res.status).toBe(200);
    }

    {
      const { db } = makeFakeDb([[]]);
      const res = await makeApp(db).request(
        `/reports/income?${VALID_QUERY}&headId=${HEAD}&type=DIRECT&fundingAccountId=${ACCOUNT}`,
        undefined,
        ENV_ENABLED,
      );
      expect(res.status).toBe(200);
    }

    const app = makeApp(makeFakeDb([[]]).db);
    const badRequests = [
      `/reports/income?${VALID_QUERY}&type=Direct`,
      `/reports/income?${VALID_QUERY}&type=DIRECTX`,
      `/reports/income?${VALID_QUERY}&headId=not-a-uuid`,
      `/reports/income?${VALID_QUERY}&fundingAccountId=not-a-uuid`,
      `/reports/income?stationId=${STATION}&from=2026-12-01&to=2026-12-32`,
      `/reports/income?stationId=${STATION}&from=2026-12-31&to=2026-12-01`,
      `/reports/income?stationId=${STATION}&from=2026-12-01`,
      `/reports/income?stationId=not-a-uuid&from=2026-12-01&to=2026-12-31`,
      `/reports/income?stationId=&from=2026-12-01&to=2026-12-31&type=DIRECT`,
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
          '/reports/income?from=2026-12-01&to=2026-12-31',
          undefined,
          ENV_ENABLED,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await makeApp(db, 'Manager', [STATION]).request(
          `/reports/income?stationId=st-foreign&from=2026-12-01&to=2026-12-31`,
          undefined,
          ENV_ENABLED,
        )
      ).status,
    ).toBe(403);
    for (const role of ['Staff', 'Attendant']) {
      const res = await makeApp(db, role).request(
        `/reports/income?${VALID_QUERY}`,
        undefined,
        ENV_ENABLED,
      );
      expect(res.status).toBe(403);
    }
    expect(counter.selects).toBe(0);
  });
});
