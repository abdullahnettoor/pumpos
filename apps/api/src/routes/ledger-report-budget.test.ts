import { afterEach, describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { reportsRouter } from './reports.js';
import { makeFakeDb } from './test-fakes.js';

const STATION = '22222222-2222-4222-8222-222222222222';
const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '66666666-6666-4666-8666-666666601';
const LEDGER = '33333333-3333-4333-8333-333333333333';

function app(
  role = 'Owner',
  assignedStationIds: string[] = [STATION],
  executeQueue: any[][] = [],
  permissions?: string[],
) {
  const { db, counter } = makeFakeDb([[{ id: STATION }]], executeQueue);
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

function query(stationId = STATION, ledgerType = 'account', ledgerId = LEDGER) {
  const qs = new URLSearchParams({
    stationId,
    ledgerType,
    ledgerId,
    from: '2026-12-01',
    to: '2026-12-31',
  });
  return `/reports/ledger?${qs.toString()}`;
}

describe('GET /reports/ledger R11 read budget', () => {
  const previousFlags = process.env.FEATURE_FLAGS;
  afterEach(() => {
    if (previousFlags === undefined) delete process.env.FEATURE_FLAGS;
    else process.env.FEATURE_FLAGS = previousFlags;
  });

  it('returns 404 while reports.wave5 is off', async () => {
    delete process.env.FEATURE_FLAGS;
    const { server, counter } = app();
    const response = await server.request(query());
    expect(response.status).toBe(404);
    expect(counter).toEqual({ selects: 0, executes: 0, inserts: 0, updates: 0, deletes: 0 });
  });

  it('returns an opening, running, closing ledger with no writes', async () => {
    const { server, counter } = app(
      'Owner',
      [STATION],
      [
        [{ id: LEDGER, name: 'HDFC Bank', account_type: 'BANK' }],
        [{ balance: '100.00' }],
        [
          {
            id: 'entry-1',
            date: '2026-12-02',
            voucherNo: 'TRF-1',
            particulars: 'Transfer',
            direction: 'in',
            amount: '50.00',
          },
        ],
      ],
    );
    const response = await server.request(query(), undefined, { FEATURE_FLAGS: 'reports.wave5' });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      success: boolean;
      data: {
        ledgers: Array<{
          opening: number;
          closing: number;
          rows: Array<{ balance?: number; debit: number | null }>;
          totals: { debit: number; credit: number };
        }>;
      };
    };
    expect(body.success).toBe(true);
    expect(body.data.ledgers[0]).toMatchObject({
      opening: 100,
      closing: 150,
      totals: { debit: 50, credit: 0 },
    });
    expect(body.data.ledgers[0]?.rows[0]).toMatchObject({ balance: 150, debit: 50 });
    expect(counter).toEqual({ selects: 1, executes: 3, inserts: 0, updates: 0, deletes: 0 });
  });

  it.each(['ledgerType', 'ledgerId', 'from', 'to', 'stationId'])(
    'rejects invalid %s before reading',
    async (field) => {
      const { server, counter } = app();
      let url = query();
      if (field === 'stationId') url = query('not-a-uuid');
      if (field === 'ledgerType') url = query(STATION, 'bank');
      if (field === 'ledgerId') url = query(STATION, 'account', 'not-a-uuid');
      if (field === 'from') url = query().replace('from=2026-12-01', 'from=2026-02-31');
      if (field === 'to') url = query().replace('to=2026-12-31', 'to=2026-02-31');
      const response = await server.request(url, undefined, { FEATURE_FLAGS: 'reports.wave5' });
      expect(response.status).toBe(400);
      expect(
        counter.selects + counter.executes + counter.inserts + counter.updates + counter.deletes,
      ).toBe(0);
    },
  );

  it('rejects a period whose start is after its end before reading', async () => {
    const { server, counter } = app();
    const url = query().replace('from=2026-12-01&to=2026-12-31', 'from=2026-12-02&to=2026-12-01');
    const response = await server.request(url, undefined, { FEATURE_FLAGS: 'reports.wave5' });
    expect(response.status).toBe(400);
    expect(counter.executes).toBe(0);
  });

  it('returns 403 for an unassigned foreign station', async () => {
    const { server } = app('Manager', [STATION]);
    const response = await server.request(
      query('33333333-3333-4333-8333-333333333333'),
      undefined,
      {
        FEATURE_FLAGS: 'reports.wave5',
      },
    );
    expect(response.status).toBe(403);
  });

  it('returns 403 for roles without reports.view', async () => {
    const { server } = app('Staff');
    const response = await server.request(query(), undefined, { FEATURE_FLAGS: 'reports.wave5' });
    expect(response.status).toBe(403);
  });

  it.each(['supplier', 'account'] as const)(
    'returns 403 for %s ledger when caller lacks purchases.viewCosts',
    async (ledgerType) => {
      const { server, counter } = app('Manager', [STATION], [], ['pages.reports', 'reports.view']);
      const response = await server.request(query(STATION, ledgerType), undefined, {
        FEATURE_FLAGS: 'reports.wave5',
      });
      expect(response.status).toBe(403);
      expect(counter.selects + counter.executes).toBe(0);
    },
  );
});
