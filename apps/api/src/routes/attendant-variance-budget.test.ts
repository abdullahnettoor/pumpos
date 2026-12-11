import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { reportsRouter } from './reports.js';

/**
 * Worker read-budget guard for R07 Attendant Handover variance (#741).
 * The route owns a fixed five-read report reader (Handover + Sales + Credit +
 * terminals + readings) plus four access reads. Row count must not increase
 * SQL round-trips, and nonZeroOnly must be a read-model detail option only.
 */

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const USER = '66666666-6666-4666-8666-666666666601';
const DU = '33333333-3333-4333-8333-333333333301';

function makeRow(index: number) {
  return {
    handoverId: `handover-${index}`,
    shiftId: `shift-${index}`,
    businessDate: '2026-03-01',
    shiftSequence: index + 1,
    shiftTemplateName: 'Morning',
    closedAt: new Date('2026-03-01T14:00:00Z'),
    attendantId: USER,
    attendantName: 'Ravi',
    duId: DU,
    duName: 'DU 1',
    cashHandedOver: '1000.00',
    openingFloat: '200.00',
    cashDrops: '100.00',
    cardHandedOver: '200.00',
    upiHandedOver: '300.00',
    creditHandedOver: '100.00',
    expectedSales: '1650.00',
    expectedCash: '1100.00',
    varianceAmount: index % 2 === 0 ? '-50.00' : '0.00',
    testingVolume: '0.000',
  };
}

function fakeDb(handoverRows: unknown[]) {
  const queue: unknown[][] = [
    [{ subscriptionPlan: 'CORE', subscriptionStatus: 'ACTIVE', accessUntil: null }],
    [{ value: 1 }],
    [{ capabilityKey: 'reports.attendant' }],
    [],
    handoverRows,
    [],
    [],
    [],
    [],
  ];
  const counter = { selects: 0, writes: 0 };
  const db = {
    select() {
      counter.selects += 1;
      const rows = queue.shift() ?? [];
      const builder: any = {
        from: () => builder,
        innerJoin: () => builder,
        leftJoin: () => builder,
        where: () => builder,
        orderBy: () => builder,
        limit: () => builder,
        then: (resolve: (v: unknown[]) => void, reject?: (e: unknown) => void) =>
          Promise.resolve(rows).then(resolve, reject),
      };
      return builder;
    },
    insert: () => {
      counter.writes += 1;
      throw new Error('Read-only route must not write');
    },
    update: () => {
      counter.writes += 1;
      throw new Error('Read-only route must not write');
    },
    delete: () => {
      counter.writes += 1;
      throw new Error('Read-only route must not write');
    },
  };
  return { db, counter };
}

function makeApp(db: unknown) {
  const app = new Hono<{ Variables: { db: any; user: any } }>();
  app.use('*', async (c, next) => {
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
  app.route('/reports', reportsRouter);
  return app;
}

describe('GET /reports/attendant-handovers R07 read budget', () => {
  it('uses the fixed report/access query count regardless of Handover row count', async () => {
    const counts: number[] = [];
    for (const rowCount of [1, 50]) {
      const rows = Array.from({ length: rowCount }, (_, index) => makeRow(index));
      const { db, counter } = fakeDb(rows);
      const res = await makeApp(db).request(
        `/reports/attendant-handovers?stationId=${STATION}&from=2026-03-01&to=2026-03-31&duId=${DU}&nonZeroOnly=true`,
      );
      expect(res.status).toBe(200);
      expect(counter.writes).toBe(0);
      counts.push(counter.selects);
    }
    expect(counts).toEqual([9, 9]);
  });

  it('keeps totals balanced while returning only non-zero detail lines', async () => {
    const rows = [makeRow(0), makeRow(1)];
    const { db } = fakeDb(rows);
    const res = await makeApp(db).request(
      `/reports/attendant-handovers?stationId=${STATION}&from=2026-03-01&to=2026-03-31&duId=${DU}&nonZeroOnly=true`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.data.variance).toMatchObject({
      drawerCount: 2,
      shortDrawerCount: 1,
      short: -50,
      excess: 0,
      net: -50,
    });
    expect(body.data.variance.lines).toHaveLength(1);
  });
});
