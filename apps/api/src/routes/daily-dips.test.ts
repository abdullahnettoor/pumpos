import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { transactionsRouter } from './transactions.js';

const ORG = 'org-1';
const STATION = 'st-1';

function makeFakeDb(opts: {
  stationFound?: boolean;
  tanks?: Array<Record<string, unknown>>;
  openShifts?: Array<Record<string, unknown>>;
  movements?: Array<Record<string, unknown>>;
  variances?: Array<Record<string, unknown>>;
}) {
  const selectResponses: unknown[][] = [
    opts.stationFound === false
      ? []
      : [{ settings: { timezone: 'Asia/Kolkata', business_day_starts_at: '06:00' } }],
    opts.tanks ?? [],
    opts.openShifts ?? [],
    opts.variances ?? [],
  ];
  let selectIdx = 0;
  const counter = { selects: 0, executes: 0 };

  const makeChain = (rows: unknown[]) => {
    const chain: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(rows);
          return () => chain;
        },
      },
    );
    return chain;
  };

  const db = {
    select: () => {
      counter.selects += 1;
      const rows = selectResponses[selectIdx] ?? [];
      selectIdx += 1;
      return makeChain(rows);
    },
    execute: async () => {
      counter.executes += 1;
      return opts.movements ?? [];
    },
  };
  return { db, counter };
}

function makeApp(db: unknown, role = 'Owner') {
  const app = new Hono<{ Variables: { db: any; user: any } }>();
  app.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', {
      id: 'user-1',
      email: 'owner@example.com',
      fullName: 'Owner',
      organizationId: ORG,
      role,
      assignedStationIds: [STATION],
    });
    await next();
  });
  app.route('/transactions', transactionsRouter);
  return app;
}

describe('GET /transactions/inventory/daily-dips', () => {
  it('returns 400 without stationId and 403 for foreign station', async () => {
    const { db } = makeFakeDb({});
    expect((await makeApp(db).request('/transactions/inventory/daily-dips')).status).toBe(400);
    expect(
      (await makeApp(db, 'Manager').request('/transactions/inventory/daily-dips?stationId=st-9'))
        .status,
    ).toBe(403);
  });

  it('returns 404 when station does not exist in org', async () => {
    const { db } = makeFakeDb({ stationFound: false });
    const res = await makeApp(db).request(
      `/transactions/inventory/daily-dips?stationId=${STATION}`,
    );
    expect(res.status).toBe(404);
  });

  it('returns per-tank opening, receipts, sales, expected, tolerance and latestDip in constant queries', async () => {
    const { db, counter } = makeFakeDb({
      tanks: [
        {
          tankId: 't-1',
          tankName: 'Tank 1',
          productId: 'p-1',
          productName: 'MS Petrol',
          productCode: 'MS',
          productUnit: 'L',
          varianceTolerancePct: '0.50',
        },
      ],
      openShifts: [{ id: 'sh-1' }],
      movements: [
        { tankId: 't-1', opening: '10000', received: '5000', sold: '3000', adjusted: '0' },
      ],
      variances: [
        {
          id: 'v-1',
          tankId: 't-1',
          expectedQuantity: '12000',
          actualQuantity: '11980',
          varianceQuantity: '-20',
          reason: 'Evaporation',
          note: null,
          createdAt: new Date('2026-12-09T12:00:00.000Z'),
        },
      ],
    });

    const res = await makeApp(db).request(
      `/transactions/inventory/daily-dips?stationId=${STATION}&date=2026-12-09`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.businessDate).toBe('2026-12-09');
    expect(body.data.openShiftAtStation).toBe(true);
    expect(body.data.tanks[0]).toMatchObject({
      tankId: 't-1',
      tankName: 'Tank 1',
      openingQuantity: 10000,
      receivedQuantity: 5000,
      soldQuantity: 3000,
      expectedQuantity: 12000,
      varianceTolerancePct: 0.5,
    });
    expect(body.data.tanks[0].latestDip.actualQuantity).toBe(11980);
    expect(counter.selects).toBe(4);
    expect(counter.executes).toBe(1);
  });
});
