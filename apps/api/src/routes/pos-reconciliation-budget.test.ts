import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { CASH_VARIANCE_MODEL_TWO_LEVEL } from '@pump/shared';
import { makeFakeDb } from './test-fakes.js';
import { reportsRouter } from './reports.js';

/**
 * Worker read-budget & authorization guard for R08 POS Collection & Reconciliation (#743).
 */

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const USER = '66666666-6666-4666-8666-666666666601';

function makeShiftRow(index: number) {
  return {
    shiftId: `44444444-4444-4444-8444-${String(index).padStart(12, '0')}`,
    businessDate: '2026-04-01',
    snapshotData: {
      cashVarianceModel: CASH_VARIANCE_MODEL_TWO_LEVEL,
      payments: { cash: 1000, card: 500, upi: 200, credit: 0, omcCard: 0 },
      drawers: [{ openingFloat: 500, cashDrops: 0, closeCashDrops: 0, cashHandedOver: 1500 }],
    },
  };
}

function fakeDb(shiftRows: unknown[]) {
  return makeFakeDb([shiftRows, [], [], []]);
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

describe('GET /reports/pos-reconciliation R08 read budget', () => {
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
      `/reports/pos-reconciliation?stationId=${STATION}&from=2026-04-01&to=2026-04-30`,
    );
    expect(res.status).toBe(404);
  });

  it('returns 403 for a role without reports.view permission', async () => {
    const { db } = fakeDb([]);
    const res = await makeApp(db, { role: 'Staff' }).request(
      `/reports/pos-reconciliation?stationId=${STATION}&from=2026-04-01&to=2026-04-30`,
    );
    expect(res.status).toBe(403);
  });

  it('returns 403 for an unassigned station', async () => {
    const { db } = fakeDb([]);
    const res = await makeApp(db, {
      role: 'Manager',
      assignedStationIds: ['99999999-9999-4999-8999-999999999999'],
    }).request(`/reports/pos-reconciliation?stationId=${STATION}&from=2026-04-01&to=2026-04-30`);
    expect(res.status).toBe(403);
  });

  it('uses a fixed 4-query read budget regardless of shift row count', async () => {
    const counts: number[] = [];
    for (const rowCount of [1, 50]) {
      const rows = Array.from({ length: rowCount }, (_, index) => makeShiftRow(index));
      const { db, counter } = fakeDb(rows);
      const res = await makeApp(db).request(
        `/reports/pos-reconciliation?stationId=${STATION}&from=2026-04-01&to=2026-04-30`,
      );
      expect(res.status).toBe(200);
      expect(counter.inserts + counter.updates + counter.deletes).toBe(0);
      counts.push(counter.selects);
    }
    expect(counts).toEqual([4, 4]);
  });
});
