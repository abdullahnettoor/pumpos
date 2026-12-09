import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { PgDialect } from 'drizzle-orm/pg-core';
import { reportsRouter } from './reports.js';

/**
 * Worker CPU budget and feature-flag guard tests for GET /reports/tank-variation (#736):
 * - Answers 404 when `reports.wave2` is off (the default)
 * - Answers from ONE aggregate SQL statement regardless of period length or row count
 * - Scopes every statement to the caller's organization and station
 * - Enforces Station read access, `reports.view`, and `purchases.viewCosts` cost redaction
 */

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const T1 = '33333333-3333-4333-8333-333333333301';
const P_MS = '44444444-4444-4444-8444-444444444401';
const U1 = '55555555-5555-4555-8555-555555555501';

const ENV_ENABLED = { FEATURE_FLAGS: 'reports.wave2' };

function makeFakeDb(row: Record<string, unknown>) {
  const counter = { selects: 0, executes: 0, inserts: 0, updates: 0, deletes: 0 };
  const statements: unknown[] = [];
  const db = {
    select: () => {
      counter.selects += 1;
      throw new Error('Tank Variation must answer from one aggregate statement');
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
  permissions?: Set<string>,
) {
  const app = new Hono<{
    Bindings: { FEATURE_FLAGS?: string };
    Variables: { db: any; user: any };
  }>();
  app.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', {
      id: U1,
      email: 'owner@example.com',
      fullName: 'Owner',
      organizationId: ORG,
      role,
      assignedStationIds,
      ...(permissions ? { permissions } : {}),
    });
    await next();
  });
  app.route('/reports', reportsRouter);
  return app;
}

function makeRow(dayCount: number): Record<string, unknown> {
  const days = Array.from({ length: dayCount }, (_, i) => ({
    businessDate: `2026-10-${String(i + 1).padStart(2, '0')}`,
    status: 'CLOSED',
  }));
  return {
    days,
    tanks: [
      {
        tankId: T1,
        tankName: 'T1',
        productId: P_MS,
        productName: 'Motor Spirit',
        productCode: 'MS',
        capacity: 20000,
        unit: 'L',
        costPrice: 92.5,
        varianceTolerancePct: 0.75,
        openingBeforeRange: 10000,
      },
    ],
    movements: days.map((d) => ({
      businessDate: d.businessDate,
      dayStatus: d.status,
      tankId: T1,
      receipts: 0,
      loads: 0,
      sales: 1000,
      adjusted: 0,
      dipClosing: 9990,
      reason: 'Evaporation',
      note: null,
    })),
    filter_tanks: [
      { id: T1, name: 'T1', productId: P_MS, productName: 'Motor Spirit', productCode: 'MS' },
    ],
    filter_fuels: [{ id: P_MS, name: 'Motor Spirit', code: 'MS' }],
  };
}

describe('GET /reports/tank-variation', () => {
  it('returns 404 when reports.wave2 feature flag is off', async () => {
    const { db, counter } = makeFakeDb(makeRow(1));
    const res = await makeApp(db).request(
      `/reports/tank-variation?stationId=${STATION}&from=2026-10-01&to=2026-10-31`,
      undefined,
      {},
    );
    expect(res.status).toBe(404);
    expect(counter.executes).toBe(0);
  });

  it('answers from ONE aggregate SQL statement regardless of period length or day count', async () => {
    for (const [dayCount, span] of [
      [1, 'from=2026-10-01&to=2026-10-01'],
      [30, 'from=2026-10-01&to=2026-10-30'],
    ] as const) {
      const { db, counter } = makeFakeDb(makeRow(dayCount));
      const res = await makeApp(db).request(
        `/reports/tank-variation?stationId=${STATION}&${span}`,
        undefined,
        ENV_ENABLED,
      );
      expect(res.status).toBe(200);
      expect(counter.selects).toBe(0);
      expect(counter.executes).toBe(1);
    }
  });

  it('scopes the query to organizationId and stationId', async () => {
    const { db, statements } = makeFakeDb(makeRow(1));
    const res = await makeApp(db).request(
      `/reports/tank-variation?stationId=${STATION}&from=2026-10-01&to=2026-10-30`,
      undefined,
      ENV_ENABLED,
    );
    expect(res.status).toBe(200);
    const { sql: text, params } = new PgDialect().sqlToQuery(statements[0] as any);
    expect(text).toContain('organization_id');
    expect(text).toContain('station_id');
    expect(params).toContain(ORG);
    expect(params).toContain(STATION);
  });

  it('validates stationId, date order, station access, and role permissions', async () => {
    const { db } = makeFakeDb(makeRow(1));

    const missingStation = await makeApp(db).request(
      '/reports/tank-variation?from=2026-10-01&to=2026-10-31',
      undefined,
      ENV_ENABLED,
    );
    expect(missingStation.status).toBe(400);

    const reversedDates = await makeApp(db).request(
      `/reports/tank-variation?stationId=${STATION}&from=2026-10-15&to=2026-10-01`,
      undefined,
      ENV_ENABLED,
    );
    expect(reversedDates.status).toBe(400);

    const foreignStation = await makeApp(db, 'Manager', [STATION]).request(
      '/reports/tank-variation?stationId=st-foreign&from=2026-10-01&to=2026-10-31',
      undefined,
      ENV_ENABLED,
    );
    expect(foreignStation.status).toBe(403);

    const staffDenied = await makeApp(db, 'Staff', [STATION]).request(
      `/reports/tank-variation?stationId=${STATION}&from=2026-10-01&to=2026-10-31`,
      undefined,
      ENV_ENABLED,
    );
    expect(staffDenied.status).toBe(403);
  });

  it('redacts costPrice and netValue when principal lacks purchases.viewCosts', async () => {
    const { db } = makeFakeDb(makeRow(1));
    const noCosts = new Set(['reports.view']);
    const res = await makeApp(db, 'Manager', [STATION], noCosts).request(
      `/reports/tank-variation?stationId=${STATION}&from=2026-10-01&to=2026-10-01`,
      undefined,
      ENV_ENABLED,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: any };
    expect(body.data.kpis.netVarianceValue).toBeNull();
    expect(body.data.tanks[0].costPrice).toBeNull();
    expect(body.data.tanks[0].netValue).toBeNull();
  });
});
