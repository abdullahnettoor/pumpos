import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { CASH_VARIANCE_MODEL_TWO_LEVEL } from '@pump/shared';
import { makeFakeDb } from './test-fakes.js';
import { reportsRouter } from './reports.js';

/**
 * Worker read-budget & feature-flag guard for R06 Shift Cash Variance (#742).
 * The route owns a single-read report reader (shifts + business_days +
 * shift_summaries + shift_templates) plus standard access/tenancy reads.
 * Row count must not increase SQL round-trips.
 */

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const USER = '66666666-6666-4666-8666-666666666601';
const DU = '33333333-3333-4333-8333-333333333301';

function makeRow(index: number) {
  return {
    shiftId: `44444444-4444-4444-8444-${String(index).padStart(12, '0')}`,
    businessDate: '2026-04-01',
    shiftSequence: index + 1,
    shiftTemplateName: 'Morning',
    closedAt: new Date('2026-04-01T14:00:00Z'),
    denominationCount: index === 0 ? { '500': 2 } : null,
    snapshotData: {
      cashVarianceModel: CASH_VARIANCE_MODEL_TWO_LEVEL,
      closingCash: 1000,
      expectedDrawerCash: 1050,
      cashVariance: index % 2 === 0 ? -50 : 0,
      officeCountVariance: index % 2 === 0 ? -50 : 0,
      attendantVariance: 0,
      unassignedCloseCashDrops: 0,
      drawers: [
        {
          attendantId: USER,
          attendantName: 'Ravi',
          duId: DU,
          duName: 'DU 1',
          openingFloat: 500,
          cashSales: 550,
          cashDrops: 0,
          closeCashDrops: 0,
          expectedCash: 1050,
          cashHandedOver: 1050,
          variance: 0,
        },
      ],
    },
  };
}

function fakeDb(shiftRows: unknown[]) {
  return makeFakeDb([shiftRows]);
}

function makeApp(
  db: unknown,
  userOverrides: Partial<{
    role: string;
    assignedStationIds: string[];
  }> = {},
) {
  const app = new Hono<{ Variables: { db: any; user: any } }>();
  app.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', {
      id: USER,
      email: 'owner@example.com',
      fullName: 'Owner',
      organizationId: ORG,
      role: userOverrides.role ?? 'Owner',
      assignedStationIds: userOverrides.assignedStationIds ?? [STATION],
    });
    await next();
  });
  app.route('/reports', reportsRouter);
  return app;
}

describe('GET /reports/shift-cash-variance R06 read budget', () => {
  const prevFlags = process.env.FEATURE_FLAGS;

  beforeEach(() => {
    process.env.FEATURE_FLAGS = 'reports.wave4';
  });

  afterEach(() => {
    if (prevFlags === undefined) delete process.env.FEATURE_FLAGS;
    else process.env.FEATURE_FLAGS = prevFlags;
  });

  it('returns 404 when reports.wave4 is off', async () => {
    delete process.env.FEATURE_FLAGS;
    const { db } = fakeDb([]);
    const res = await makeApp(db).request(
      `/reports/shift-cash-variance?stationId=${STATION}&from=2026-04-01&to=2026-04-30`,
    );
    expect(res.status).toBe(404);
  });

  it('returns 403 for a role without reports.view permission', async () => {
    const { db } = fakeDb([]);
    const res = await makeApp(db, { role: 'Staff' }).request(
      `/reports/shift-cash-variance?stationId=${STATION}&from=2026-04-01&to=2026-04-30`,
    );
    expect(res.status).toBe(403);
  });

  it('returns 403 for an unassigned station', async () => {
    const { db } = fakeDb([]);
    const res = await makeApp(db, {
      role: 'Manager',
      assignedStationIds: ['99999999-9999-4999-8999-999999999999'],
    }).request(`/reports/shift-cash-variance?stationId=${STATION}&from=2026-04-01&to=2026-04-30`);
    expect(res.status).toBe(403);
  });

  it('uses a fixed query count regardless of shift row count', async () => {
    const counts: number[] = [];
    for (const rowCount of [1, 50]) {
      const rows = Array.from({ length: rowCount }, (_, index) => makeRow(index));
      const { db, counter } = fakeDb(rows);
      const res = await makeApp(db).request(
        `/reports/shift-cash-variance?stationId=${STATION}&from=2026-04-01&to=2026-04-30`,
      );
      expect(res.status).toBe(200);
      expect(counter.inserts + counter.updates + counter.deletes).toBe(0);
      counts.push(counter.selects);
    }
    expect(counts).toEqual([1, 1]);
  });
});
