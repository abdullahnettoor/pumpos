import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { PgDialect } from 'drizzle-orm/pg-core';
import { reportsRouter } from './reports.js';

/**
 * Worker CPU budget and feature-flag guard tests for GET /reports/product-sales (#735):
 * - Answers 404 when `reports.wave1` is off (the default)
 * - Answers from ONE aggregate SQL statement regardless of period length or row count
 * - Scopes every statement to the caller's organization and station
 * - Enforces Station read access and `reports.view` Role permissions
 */

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const P_MS = '33333333-3333-4333-8333-333333333301';
const S1 = '44444444-4444-4444-8444-444444444401';
const N1 = '55555555-5555-4555-8555-555555555501';
const A1 = '66666666-6666-4666-8666-666666666601';

const ENV_ENABLED = { FEATURE_FLAGS: 'reports.wave1' };

function makeFakeDb(row: Record<string, unknown>) {
  const counter = { selects: 0, executes: 0, inserts: 0, updates: 0, deletes: 0 };
  const statements: unknown[] = [];
  const db = {
    select: () => {
      counter.selects += 1;
      throw new Error('Product-wise Sales must answer from one aggregate statement');
    },
    insert: () => {
      counter.inserts += 1;
      throw new Error('Read-only route must not write');
    },
    update: () => {
      counter.updates += 1;
      throw new Error('Read-only route must not write');
    },
    delete: () => {
      counter.deletes += 1;
      throw new Error('Read-only route must not write');
    },
    execute: async (statement: unknown) => {
      counter.executes += 1;
      statements.push(statement);
      return [row];
    },
  };
  return { db, counter, statements };
}

function makeApp(db: unknown, role = 'Owner', assignedStationIds: string[] = [STATION]) {
  const app = new Hono<{
    Bindings: { FEATURE_FLAGS?: string };
    Variables: { db: any; user: any };
  }>();
  app.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', {
      id: A1,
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

function makeRow(readingCount: number): Record<string, unknown> {
  return {
    days: [{ businessDate: '2026-10-01', status: 'CLOSED' }],
    fuel_readings: Array.from({ length: readingCount }, (_, i) => ({
      businessDate: '2026-10-01',
      dayStatus: 'CLOSED',
      shiftId: S1,
      shiftSequence: 1,
      shiftTemplateName: 'Morning',
      nozzleId: N1,
      nozzleName: `N${i + 1}`,
      duId: 'du-1',
      duName: 'DU-1',
      productId: P_MS,
      productName: 'Petrol (MS)',
      productCode: 'MS',
      productUnit: 'L',
      taxCategory: 'FUEL_VAT',
      vatRate: 25,
      attendantId: A1,
      attendantName: 'Ravi',
      openingReading: 1000 + i * 100,
      closingReading: 1100 + i * 100,
      testingVolume: 0,
      netVolume: 100,
      unitPrice: 100,
      salesValue: 10000,
    })),
    product_sales: [],
    previous: { total: 5000, fuelL: 50, productValue: 0 },
    filter_options: {
      products: [{ id: P_MS, name: 'Petrol (MS)', productType: 'FUEL', category: null }],
      shifts: [{ id: S1, businessDate: '2026-10-01', shiftSequence: 1, templateName: 'Morning' }],
      nozzles: [{ id: N1, name: 'N1', duName: 'DU-1', productId: P_MS }],
      attendants: [{ id: A1, name: 'Ravi' }],
    },
  };
}

describe('GET /reports/product-sales', () => {
  it('answers 404 when reports.wave1 feature flag is off', async () => {
    const { db, counter } = makeFakeDb(makeRow(1));
    const res = await makeApp(db).request(
      `/reports/product-sales?stationId=${STATION}&from=2026-10-01&to=2026-10-31`,
    );
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Not found' },
    });
    expect(counter.executes).toBe(0);
  });

  it('answers from ONE statement regardless of date span or row count', async () => {
    const counts: number[] = [];
    for (const [span, rows] of [
      ['from=2026-10-01&to=2026-10-01', 2],
      ['from=2026-07-01&to=2026-09-30', 50],
    ] as const) {
      const { db, counter } = makeFakeDb(makeRow(rows));
      const res = await makeApp(db).request(
        `/reports/product-sales?stationId=${STATION}&${span}`,
        undefined,
        ENV_ENABLED,
      );
      expect(res.status).toBe(200);
      expect(counter.selects).toBe(0);
      expect(counter.inserts).toBe(0);
      counts.push(counter.executes);
    }
    expect(counts).toEqual([1, 1]);
  });

  it('scopes the statement to organization, station, and previous/current bounds', async () => {
    const { db, statements } = makeFakeDb(makeRow(1));
    const res = await makeApp(db).request(
      `/reports/product-sales?stationId=${STATION}&from=2026-10-01&to=2026-10-30`,
      undefined,
      ENV_ENABLED,
    );
    expect(res.status).toBe(200);
    const { params } = new PgDialect().sqlToQuery(statements[0] as any);
    expect(params).toContain(ORG);
    expect(params).toContain(STATION);
    expect(params).toContain('2026-09-01');
    expect(params).toContain('2026-10-01');
    expect(params).toContain('2026-10-30');
  });

  it('refuses invalid dates, missing stationId, foreign station, and non-report roles', async () => {
    const { db, counter } = makeFakeDb(makeRow(1));
    expect(
      (
        await makeApp(db).request(
          '/reports/product-sales?from=2026-10-01&to=2026-10-31',
          undefined,
          ENV_ENABLED,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await makeApp(db).request(
          `/reports/product-sales?stationId=${STATION}&from=2026-10-15&to=2026-10-01`,
          undefined,
          ENV_ENABLED,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await makeApp(db, 'Owner', [STATION]).request(
          '/reports/product-sales?stationId=not-a-uuid&from=2026-10-01&to=2026-10-31',
          undefined,
          ENV_ENABLED,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await makeApp(db, 'Manager', [STATION]).request(
          '/reports/product-sales?stationId=st-foreign&from=2026-10-01&to=2026-10-31',
          undefined,
          ENV_ENABLED,
        )
      ).status,
    ).toBe(403);
    for (const role of ['Staff', 'Attendant']) {
      const res = await makeApp(db, role).request(
        `/reports/product-sales?stationId=${STATION}&from=2026-10-01&to=2026-10-31`,
        undefined,
        ENV_ENABLED,
      );
      expect(res.status).toBe(403);
    }
    expect(counter.executes).toBe(0);
  });

  it('omits previous comparison on wire when filtered by shiftId', async () => {
    const row = makeRow(1);
    row.previous = null;
    const { db } = makeFakeDb(row);
    const res = await makeApp(db).request(
      `/reports/product-sales?stationId=${STATION}&from=2026-10-01&to=2026-10-31&shiftId=${S1}`,
      undefined,
      ENV_ENABLED,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; data: { previous: unknown } };
    expect(body.success).toBe(true);
    expect(body.data.previous).toBeNull();
  });
});
