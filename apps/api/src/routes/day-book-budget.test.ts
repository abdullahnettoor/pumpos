import { afterEach, describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { reportsRouter } from './reports.js';
import { makeFakeDb } from './test-fakes.js';

const STATION = '22222222-2222-4222-8222-222222222222';
const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '66666666-6666-4666-8666-666666666601';

function app(
  role = 'Owner',
  assignedStationIds: string[] = [STATION],
  permissions?: Set<string>,
  executeQueue: any[][] = [],
) {
  const { db, counter } = makeFakeDb(
    [[{ settings: { timezone: 'Asia/Kolkata', business_day_starts_at: '00:00' } }]],
    executeQueue,
  );
  const server = new Hono<{ Variables: { db: unknown; user: unknown } }>();
  server.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', {
      id: USER,
      email: 'owner@example.com',
      fullName: 'Owner',
      organizationId: ORG,
      role,
      assignedStationIds,
      ...(permissions ? { permissions } : {}),
    });
    await next();
  });
  server.route('/reports', reportsRouter);
  return { server, counter };
}

describe('GET /reports/day-book R17 read budget', () => {
  const previousFlags = process.env.FEATURE_FLAGS;
  afterEach(() => {
    if (previousFlags === undefined) delete process.env.FEATURE_FLAGS;
    else process.env.FEATURE_FLAGS = previousFlags;
  });

  it('returns 404 while reports.wave5 is off', async () => {
    delete process.env.FEATURE_FLAGS;
    const { server } = app();
    const response = await server.request(`/reports/day-book?stationId=${STATION}&date=2026-12-11`);
    expect(response.status).toBe(404);
  });

  it('returns the Day Book with station-scoped reads and no writes', async () => {
    const { server, counter } = app();
    const response = await server.request(
      `/reports/day-book?stationId=${STATION}&date=2026-12-11`,
      undefined,
      { FEATURE_FLAGS: 'reports.wave5' },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { success: boolean; data: { date: string } };
    expect(body).toMatchObject({ success: true, data: { date: '2026-12-11' } });
    expect(counter).toEqual({ selects: 1, executes: 6, inserts: 0, updates: 0, deletes: 0 });
  });

  it('rejects impossible dates before reading', async () => {
    const { server, counter } = app();
    const response = await server.request(
      `/reports/day-book?stationId=${STATION}&date=2026-02-31`,
      undefined,
      { FEATURE_FLAGS: 'reports.wave5' },
    );
    expect(response.status).toBe(400);
    expect(counter.selects + counter.executes).toBe(0);
    expect(counter.inserts + counter.updates + counter.deletes).toBe(0);
  });

  it('applies an account filter and skips forecourt and stock sources', async () => {
    const { server, counter } = app();
    const accountId = '33333333-3333-4333-8333-333333333333';
    const response = await server.request(
      `/reports/day-book?stationId=${STATION}&date=2026-12-11&accountId=${accountId}`,
      undefined,
      { FEATURE_FLAGS: 'reports.wave5' },
    );
    expect(response.status).toBe(200);
    expect(counter).toEqual({ selects: 1, executes: 1, inserts: 0, updates: 0, deletes: 0 });
  });

  it('rejects invalid voucher types instead of returning all vouchers', async () => {
    const { server } = app();
    const response = await server.request(
      `/reports/day-book?stationId=${STATION}&date=2026-12-11&voucherType=Nope`,
      undefined,
      { FEATURE_FLAGS: 'reports.wave5' },
    );
    expect(response.status).toBe(400);
  });

  it('returns 403 for an unassigned foreign station', async () => {
    const { server } = app('Manager', [STATION]);
    const foreignStation = '33333333-3333-4333-8333-333333333333';
    const response = await server.request(
      `/reports/day-book?stationId=${foreignStation}&date=2026-12-11`,
      undefined,
      { FEATURE_FLAGS: 'reports.wave5' },
    );
    expect(response.status).toBe(403);
  });

  it('redacts purchase and supplier-payment values without purchases.viewCosts', async () => {
    const executeQueue = [
      [],
      [],
      [],
      [
        {
          id: 'sp-1',
          sourceType: 'SUPPLIER_PAYMENT',
          sourceId: 'sp-source',
          transferId: null,
          direction: 'out',
          amount: 450,
          notes: null,
          accountName: 'HDFC Bank',
          party: 'Supplier',
          voucherNo: 'SP-1',
          createdAt: '2026-12-11T10:00:00.000Z',
        },
      ],
      [
        {
          id: 'pur-1',
          voucherNo: 'PUR-1',
          amount: 1250,
          party: 'Supplier',
          particulars: 'Purchase',
        },
      ],
      [],
    ];
    const { server } = app('Manager', [STATION], new Set(['reports.view']), executeQueue);
    const response = await server.request(
      `/reports/day-book?stationId=${STATION}&date=2026-12-11`,
      undefined,
      { FEATURE_FLAGS: 'reports.wave5' },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: {
        kpis: { purchases: number; expensesSupplierPayments: number };
        office: Array<{ debit: number | null; credit: number | null }>;
      };
    };
    expect(body.data.kpis.purchases).toBe(0);
    expect(body.data.kpis.expensesSupplierPayments).toBe(0);
    expect(body.data.office.every((row) => row.debit == null && row.credit == null)).toBe(true);
  });

  it('refuses Roles without reports.view', async () => {
    const { server } = app('Staff');
    const response = await server.request(
      `/reports/day-book?stationId=${STATION}&date=2026-12-11`,
      undefined,
      { FEATURE_FLAGS: 'reports.wave5' },
    );
    expect(response.status).toBe(403);
  });
});
