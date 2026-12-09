import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { PgDialect } from 'drizzle-orm/pg-core';
import { defaultPermissionsFor } from '@pump/shared';
import { reportsRouter } from './reports.js';

/**
 * Worker CPU budget and feature-flag guard tests for GET /reports/stock-statement (#737):
 * - Answers 404 when `reports.wave2` is off (the default)
 * - Answers from ONE aggregate SQL statement regardless of period length or row count
 * - Scopes every statement to the caller's organization and station
 * - Enforces Station read access and `reports.view` Role permissions
 */

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const P_MS = '33333333-3333-4333-8333-333333333301';
const A1 = '66666666-6666-4666-8666-666666666601';

const ENV_ENABLED = { FEATURE_FLAGS: 'reports.wave2' };

function makeFakeDb(row: Record<string, unknown>) {
  const counter = { selects: 0, executes: 0, inserts: 0, updates: 0, deletes: 0 };
  const statements: unknown[] = [];
  const db = {
    select: () => {
      counter.selects += 1;
      throw new Error('Stock Statement must answer from one aggregate statement');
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

function makeApp(
  db: unknown,
  role = 'Owner',
  assignedStationIds: string[] = [STATION],
  permissions?: string[],
) {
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
      permissions,
    });
    await next();
  });
  app.route('/reports', reportsRouter);
  return app;
}

function makeRow(productCount: number): Record<string, unknown> {
  return {
    days: [{ businessDate: '2026-10-01', status: 'CLOSED' }],
    products: Array.from({ length: productCount }, (_, i) => ({
      id: i === 0 ? P_MS : `33333333-3333-4333-8333-${String(i + 1).padStart(12, '0')}`,
      name: i === 0 ? 'Petrol (MS)' : `Product ${i}`,
      code: i === 0 ? 'MS' : `P${i}`,
      productType: i === 0 ? 'FUEL' : 'LUBRICANT',
      inventoryType: i === 0 ? 'BULK' : 'ITEM',
      category: i === 0 ? 'Fuel' : 'Engine oil',
      unit: i === 0 ? 'L' : 'Nos',
      costBasis: 90,
      reorderLevel: i === 0 ? null : 10,
      varianceTolerancePct: 0.5,
      hasTankAtStation: i === 0,
    })),
    movement_aggs: [
      {
        productId: P_MS,
        opening: 5000,
        inQty: 2000,
        outQty: 3000,
        adjustedQty: 0,
        varianceQty: -25,
      },
    ],
    daily_movements: [
      { productId: P_MS, businessDate: '2026-10-01', salesQty: 3000, varianceQty: -25 },
    ],
    reasons: [{ productId: P_MS, reason: 'Leakage' }],
  };
}

describe('GET /reports/stock-statement', () => {
  it('returns 404 when reports.wave2 feature flag is off', async () => {
    const { db, counter } = makeFakeDb(makeRow(1));
    const res = await makeApp(db).request(
      `/reports/stock-statement?stationId=${STATION}&from=2026-10-01&to=2026-10-01`,
      undefined,
      {},
    );
    expect(res.status).toBe(404);
    expect(counter.executes).toBe(0);
  });

  it('answers in ONE SQL statement regardless of product count and scopes org/station', async () => {
    for (const count of [1, 50]) {
      const { db, counter, statements } = makeFakeDb(makeRow(count));
      const res = await makeApp(db).request(
        `/reports/stock-statement?stationId=${STATION}&from=2026-10-01&to=2026-10-01`,
        undefined,
        ENV_ENABLED,
      );
      expect(res.status).toBe(200);
      expect(counter.executes).toBe(1);
      expect(counter.selects + counter.inserts + counter.updates + counter.deletes).toBe(0);

      const query = new PgDialect().sqlToQuery(statements[0] as any);
      expect(query.params).toContain(ORG);
      expect(query.params).toContain(STATION);
    }
  });

  it('enforces station access and reports.view role permission', async () => {
    const { db } = makeFakeDb(makeRow(1));
    const forbiddenRole = await makeApp(db, 'Staff').request(
      `/reports/stock-statement?stationId=${STATION}&from=2026-10-01&to=2026-10-01`,
      undefined,
      ENV_ENABLED,
    );
    expect(forbiddenRole.status).toBe(403);

    const forbiddenStation = await makeApp(db, 'Manager', [
      '99999999-9999-4999-8999-999999999999',
    ]).request(
      `/reports/stock-statement?stationId=${STATION}&from=2026-10-01&to=2026-10-01`,
      undefined,
      ENV_ENABLED,
    );
    expect(forbiddenStation.status).toBe(403);
  });

  it('redacts all cost-derived figures without purchases.viewCosts', async () => {
    const { db } = makeFakeDb(makeRow(1));
    const permissions = [...defaultPermissionsFor('Owner')].filter(
      (permission) => permission !== 'purchases.viewCosts',
    );
    const res = await makeApp(db, 'Manager', [STATION], permissions).request(
      `/reports/stock-statement?stationId=${STATION}&from=2026-10-01&to=2026-10-01`,
      undefined,
      ENV_ENABLED,
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      data: {
        kpis: {
          totalStockValue: null,
          fuelStockValue: null,
          productStockValue: null,
        },
        lines: [{ rate: null, stockValue: null }],
        categoryBreakdown: [{ stockValue: null, sharePct: null }],
      },
    });
  });
});
