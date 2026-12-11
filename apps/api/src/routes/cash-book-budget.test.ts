import { afterEach, describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { reportsRouter } from './reports.js';

const STATION = '22222222-2222-4222-8222-222222222222';
const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '66666666-6666-4666-8666-666666666601';

function app(role = 'Owner') {
  const calls = { reads: 0, writes: 0 };
  const db = {
    execute: async () => {
      calls.reads += 1;
      return [];
    },
    select: () => {
      calls.reads += 1;
      throw new Error('unexpected query builder read');
    },
    insert: () => {
      calls.writes += 1;
      throw new Error('read-only report wrote data');
    },
    update: () => {
      calls.writes += 1;
      throw new Error('read-only report wrote data');
    },
    delete: () => {
      calls.writes += 1;
      throw new Error('read-only report wrote data');
    },
  };
  const server = new Hono<{ Variables: { db: any; user: any } }>();
  server.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', {
      id: USER,
      email: 'owner@example.com',
      fullName: 'Owner',
      organizationId: ORG,
      role,
      assignedStationIds: [STATION],
    });
    await next();
  });
  server.route('/reports', reportsRouter);
  return { server, calls };
}

describe('GET /reports/cash-book R05 read budget', () => {
  const previousFlags = process.env.FEATURE_FLAGS;
  afterEach(() => {
    if (previousFlags === undefined) delete process.env.FEATURE_FLAGS;
    else process.env.FEATURE_FLAGS = previousFlags;
  });

  it('returns 404 while reports.wave5 is off', async () => {
    delete process.env.FEATURE_FLAGS;
    const { server } = app();
    const response = await server.request(
      `/reports/cash-book?stationId=${STATION}&from=2026-05-01&to=2026-05-31`,
    );
    expect(response.status).toBe(404);
  });

  it('returns the Cash Book with one station-scoped read and no writes', async () => {
    const { server, calls } = app();
    const response = await server.request(
      `/reports/cash-book?stationId=${STATION}&from=2026-05-01&to=2026-05-31`,
      undefined,
      { FEATURE_FLAGS: 'reports.wave5' },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { stationId: string; days: { date: string }[] };
    };
    expect(body).toMatchObject({ success: true, data: { stationId: STATION } });
    expect(body.data.days).toHaveLength(31);
    expect(body.data.days[0]?.date).toBe('2026-05-01');
    expect(body.data.days.at(-1)?.date).toBe('2026-05-31');
    expect(calls).toEqual({ reads: 1, writes: 0 });
  });

  it('refuses Roles without reports.view', async () => {
    const { server } = app('Staff');
    const response = await server.request(
      `/reports/cash-book?stationId=${STATION}&from=2026-05-01&to=2026-05-31`,
      undefined,
      { FEATURE_FLAGS: 'reports.wave5' },
    );
    expect(response.status).toBe(403);
  });

  it('rejects impossible calendar dates before reading the ledger', async () => {
    const { server, calls } = app();
    const response = await server.request(
      `/reports/cash-book?stationId=${STATION}&from=2026-02-31&to=2026-03-01`,
      undefined,
      { FEATURE_FLAGS: 'reports.wave5' },
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(calls.reads).toBe(0);
  });
});
