import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  createIdempotencyMiddleware,
  type IdempotencyRecord,
  type IdempotencyStore,
} from '../infra/idempotency.js';
import { shiftsRouter } from './shifts.js';
import { makeFakeDb } from './test-fakes.js';

const ORG_1 = '00000000-0000-4000-8000-000000000001';
const ST_1 = '10000000-0000-4000-8000-000000000001';
const ST_2 = '10000000-0000-4000-8000-000000000002';
const TPL_1 = '20000000-0000-4000-8000-000000000001';
const DU_1 = '30000000-0000-4000-8000-000000000001';
const USER_1 = '40000000-0000-4000-8000-000000000001';
const PLAN_1 = '50000000-0000-4000-8000-000000000001';

class MemoryIdempotencyStore implements IdempotencyStore {
  private readonly rows = new Map<string, IdempotencyRecord>();
  private key(org: string, k: string) {
    return `${org}:${k}`;
  }
  async reserve(
    organizationId: string,
    idempotencyKey: string,
    requestPath: string,
    actorId: string | null,
    requestHash: string | null,
  ) {
    const k = this.key(organizationId, idempotencyKey);
    if (this.rows.has(k)) return null;
    const id = `idem-${this.rows.size + 1}`;
    this.rows.set(k, {
      id,
      requestPath,
      actorId,
      requestHash,
      responseStatus: null,
      responseBody: null,
    });
    return id;
  }
  async find(organizationId: string, idempotencyKey: string) {
    return this.rows.get(this.key(organizationId, idempotencyKey)) ?? null;
  }
  async release(id: string) {
    for (const [k, row] of this.rows) {
      if (row.id === id) this.rows.delete(k);
    }
  }
  async complete(id: string, status: number, body: unknown) {
    for (const row of this.rows.values()) {
      if (row.id === id) {
        row.responseStatus = status;
        row.responseBody = body;
      }
    }
  }
}

function healthyAccessReads(): unknown[][] {
  return [
    [
      {
        subscriptionPlan: 'CORE',
        subscriptionStatus: 'ACTIVE',
        accessUntil: null,
        suspendedAt: null,
      },
    ],
    [{ value: 1 }],
    [],
    [],
  ];
}

function makeApp(opts: {
  role?: 'Owner' | 'Manager' | 'Accountant' | 'Staff' | 'Attendant';
  assignedStationIds?: string[];
  selectQueue?: unknown[][];
  executeQueue?: unknown[][];
  updateQueue?: unknown[][];
  withIdempotency?: boolean;
  withHealthyAccess?: boolean;
}) {
  const queue = opts.withHealthyAccess
    ? [...healthyAccessReads(), ...(opts.selectQueue ?? [])]
    : [...(opts.selectQueue ?? [])];
  const { db, counter } = makeFakeDb(queue, opts.executeQueue ?? [], undefined, {
    updateQueue: opts.updateQueue,
  });
  const idemStore = new MemoryIdempotencyStore();
  const idempotency = opts.withIdempotency ? createIdempotencyMiddleware(() => idemStore) : null;
  const app = new Hono<{ Variables: { db: unknown; user: unknown } }>();
  app.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', {
      id: USER_1,
      email: 'user@example.com',
      fullName: 'Test User',
      organizationId: ORG_1,
      role: opts.role ?? 'Manager',
      assignedStationIds: opts.assignedStationIds ?? [ST_1],
    });
    await next();
  });
  if (idempotency) app.use('*', idempotency);
  app.route('/shifts', shiftsRouter);
  return { app, counter };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('shift plans routes — access, validation & self-scoping', () => {
  it('enforces pages.shifts on reads and rejects Attendant', async () => {
    const { app } = makeApp({ role: 'Attendant' });
    const listRes = await app.request(
      `/shifts/plans?stationId=${ST_1}&from=2027-01-01&to=2027-01-07`,
    );
    expect(listRes.status).toBe(403);
    expect(((await listRes.json()) as any).error.code).toBe('FORBIDDEN');

    const upNextRes = await app.request(`/shifts/plans/up-next?stationId=${ST_1}`);
    expect(upNextRes.status).toBe(403);
  });

  it('allows Staff/Accountant read-only access and refuses writes without shifts.plan', async () => {
    for (const role of ['Staff', 'Accountant'] as const) {
      const readApp = makeApp({
        role,
        selectQueue: [
          [{ settings: { timezone: 'Asia/Kolkata', business_day_starts_at: '06:00' } }],
          [],
        ],
      }).app;
      const getRes = await readApp.request(
        `/shifts/plans?stationId=${ST_1}&from=2027-01-01&to=2027-01-07`,
      );
      expect(getRes.status).toBe(200);

      const writeApp = makeApp({ role }).app;
      const postRes = await writeApp.request('/shifts/plans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stationId: ST_1,
          businessDate: '2027-01-01',
          shiftTemplateId: TPL_1,
          assignments: [{ duId: DU_1, userId: USER_1 }],
        }),
      });
      expect(postRes.status).toBe(403);

      const patchRes = await writeApp.request(`/shifts/plans/${PLAN_1}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'SKIPPED' }),
      });
      expect(patchRes.status).toBe(403);

      const delRes = await writeApp.request(`/shifts/plans/${PLAN_1}`, { method: 'DELETE' });
      expect(delRes.status).toBe(403);

      const copyRes = await writeApp.request('/shifts/plans/copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stationId: ST_1,
          mode: 'day',
          sourceStartDate: '2027-01-01',
          targetStartDate: '2027-01-02',
        }),
      });
      expect(copyRes.status).toBe(403);
    }
  });

  it('rejects >31 day range and invalid UUID params', async () => {
    const { app } = makeApp({ role: 'Manager', withHealthyAccess: true });
    const tooLong = await app.request(
      `/shifts/plans?stationId=${ST_1}&from=2027-01-01&to=2027-02-01`,
    );
    expect(tooLong.status).toBe(400);
    expect(((await tooLong.json()) as any).error.code).toBe('VALIDATION_ERROR');

    const badUuid = await app.request('/shifts/plans/not-a-uuid', { method: 'DELETE' });
    expect(badUuid.status).toBe(400);
    expect(((await badUuid.json()) as any).error.code).toBe('VALIDATION_ERROR');

    const badPatch = await makeApp({ role: 'Manager', withHealthyAccess: true }).app.request(
      '/shifts/plans/not-a-uuid',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'SKIPPED' }),
      },
    );
    expect(badPatch.status).toBe(400);
  });

  it('returns 404 for foreign station and 403 for unassigned station', async () => {
    const foreign = makeApp({ role: 'Owner', selectQueue: [[]] }).app;
    const foreignGet = await foreign.request(
      `/shifts/plans?stationId=${ST_2}&from=2027-01-01&to=2027-01-07`,
    );
    expect(foreignGet.status).toBe(404);

    const unassigned = makeApp({ role: 'Manager', assignedStationIds: [ST_1] }).app;
    const unassignedGet = await unassigned.request(
      `/shifts/plans?stationId=${ST_2}&from=2027-01-01&to=2027-01-07`,
    );
    expect(unassignedGet.status).toBe(403);

    const foreignPlanDelete = makeApp({
      role: 'Manager',
      withHealthyAccess: true,
      selectQueue: [[]],
    }).app;
    const delRes = await foreignPlanDelete.request(`/shifts/plans/${PLAN_1}`, { method: 'DELETE' });
    expect(delRes.status).toBe(404);
  });

  it('routes /plans/up-next to today first, falls back to tomorrow, and never hits :planId', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-01T08:00:00.000Z'));

    const tomorrowPlanRow = {
      plan: {
        id: PLAN_1,
        organizationId: ORG_1,
        stationId: ST_1,
        businessDate: '2027-01-02',
        shiftTemplateId: TPL_1,
        status: 'PLANNED',
        openedShiftId: null,
        notes: null,
        createdBy: USER_1,
        updatedBy: null,
        archivedAt: null,
        createdAt: new Date('2027-01-01T00:00:00.000Z'),
        updatedAt: new Date('2027-01-01T00:00:00.000Z'),
      },
      templateName: 'Morning',
      startTime: '06:00',
      endTime: '14:00',
    };

    const { app } = makeApp({
      role: 'Staff',
      selectQueue: [
        [{ settings: { timezone: 'Asia/Kolkata', business_day_starts_at: '06:00' } }],
        [], // today empty
        [tomorrowPlanRow], // tomorrow populated
        [], // assignments
        [], // terminals
      ],
    });
    const res = await app.request(`/shifts/plans/up-next?stationId=${ST_1}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.plans).toHaveLength(1);
    expect(body.data.plans[0].businessDate).toBe('2027-01-02');
  });

  it('returns strictly self-scoped fields from GET /shifts/my-upcoming-plans with no financial or other-staff data', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-01T08:00:00.000Z'));

    const { app } = makeApp({
      role: 'Attendant',
      assignedStationIds: [ST_1],
      selectQueue: [
        [{ id: ST_1, settings: { timezone: 'Asia/Kolkata', business_day_starts_at: '06:00' } }],
        [
          {
            planId: PLAN_1,
            stationId: ST_1,
            stationName: 'Main Pump',
            stationCode: 'MP1',
            businessDate: '2027-01-02',
            shiftTemplateId: TPL_1,
            templateName: 'Morning',
            startTime: '06:00',
            endTime: '14:00',
            duId: DU_1,
            duCode: 'DU-1',
            duName: 'Dispenser 1',
          },
          {
            planId: '60000000-0000-4000-8000-000000000001',
            stationId: ST_1,
            stationName: 'Main Pump',
            stationCode: 'MP1',
            businessDate: '2027-01-10', // outside 7-day window -> filtered out
            shiftTemplateId: TPL_1,
            templateName: 'Later',
            startTime: '06:00',
            endTime: '14:00',
            duId: DU_1,
            duCode: 'DU-1',
            duName: 'Dispenser 1',
          },
        ],
      ],
    });
    const res = await app.request('/shifts/my-upcoming-plans');
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.plans).toEqual([
      {
        planId: PLAN_1,
        stationId: ST_1,
        stationName: 'Main Pump',
        stationCode: 'MP1',
        businessDate: '2027-01-02',
        shiftTemplateId: TPL_1,
        templateName: 'Morning',
        startTime: '06:00',
        endTime: '14:00',
        dus: [{ duId: DU_1, duCode: 'DU-1', duName: 'Dispenser 1' }],
      },
    ]);
    const keys = Object.keys(body.data.plans[0]);
    for (const forbidden of ['notes', 'openingFloat', 'openingCash', 'assignments', 'userId']) {
      expect(keys).not.toContain(forbidden);
    }
  });

  it('honours Idempotency-Key on POST /shifts/plans/copy', async () => {
    const { app, counter } = makeApp({
      role: 'Manager',
      withIdempotency: true,
      withHealthyAccess: true,
      selectQueue: [
        // clock
        [{ settings: { timezone: 'Asia/Kolkata', business_day_starts_at: '06:00' } }],
        // station exists
        [{ id: ST_1 }],
        // source plans
        [],
        // target plans
        [],
        // active templates / dus / users / terminals
        [],
        [],
        [],
        [],
      ],
    });
    const payload = JSON.stringify({
      stationId: ST_1,
      mode: 'day',
      sourceStartDate: '2027-01-01',
      targetStartDate: '2027-01-02',
    });
    const first = await app.request('/shifts/plans/copy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'copy-key-1' },
      body: payload,
    });
    expect(first.status).toBe(200);
    const selectsAfterFirst = counter.selects;

    const replay = await app.request('/shifts/plans/copy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'copy-key-1' },
      body: payload,
    });
    expect(replay.status).toBe(200);
    expect(counter.selects).toBe(selectsAfterFirst);

    const mismatch = await app.request('/shifts/plans/copy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'copy-key-1' },
      body: JSON.stringify({
        stationId: ST_1,
        mode: 'week',
        sourceStartDate: '2027-01-01',
        targetStartDate: '2027-01-08',
      }),
    });
    expect(mismatch.status).toBe(409);
  });

  it('honours Idempotency-Key on POST /shifts/plans', async () => {
    const createdPlanRow = {
      plan: {
        id: PLAN_1,
        organizationId: ORG_1,
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_1,
        status: 'PLANNED',
        openedShiftId: null,
        notes: null,
        createdBy: USER_1,
        updatedBy: null,
        archivedAt: null,
        createdAt: new Date('2027-01-01T00:00:00.000Z'),
        updatedAt: new Date('2027-01-01T00:00:00.000Z'),
      },
      templateName: 'Morning',
      startTime: '06:00',
      endTime: '14:00',
    };
    const { app, counter } = makeApp({
      role: 'Manager',
      withIdempotency: true,
      withHealthyAccess: true,
      executeQueue: [
        [{ id: USER_1 }], // DrizzleStaffDirectory
        [{ id: PLAN_1 }], // atomic INSERT ... ON CONFLICT DO NOTHING RETURNING id
      ],
      selectQueue: [
        [{ settings: { timezone: 'Asia/Kolkata', business_day_starts_at: '06:00' } }], // clock
        [{ id: ST_1 }], // station exists
        [{ id: TPL_1, name: 'Morning', startTime: '06:00', endTime: '14:00' }], // active templates
        [{ id: DU_1 }], // in-service DUs
        [], // findActiveBySlot
        [createdPlanRow], // create reload
        [], // create reload assignments
        [], // create reload terminals
        [], // loadPlanConflictWarnings
      ],
    });
    const payload = JSON.stringify({
      stationId: ST_1,
      businessDate: '2027-01-01',
      shiftTemplateId: TPL_1,
      assignments: [{ duId: DU_1, userId: USER_1 }],
    });
    const first = await app.request('/shifts/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'create-key-1' },
      body: payload,
    });
    expect(first.status).toBe(200);
    const selectsAfterFirst = counter.selects;

    const replay = await app.request('/shifts/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'create-key-1' },
      body: payload,
    });
    expect(replay.status).toBe(200);
    expect(counter.selects).toBe(selectsAfterFirst);

    const mismatch = await app.request('/shifts/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'create-key-1' },
      body: JSON.stringify({
        stationId: ST_1,
        businessDate: '2027-01-02',
        shiftTemplateId: TPL_1,
        assignments: [{ duId: DU_1, userId: USER_1 }],
      }),
    });
    expect(mismatch.status).toBe(409);
  });

  it('PATCH /shifts/plans/:planId dispatches status-only bodies to UpdateShiftPlanStatus and field edits to UpdateShiftPlan', async () => {
    const planRow = (status: string, notes: string | null) => ({
      plan: {
        id: PLAN_1,
        organizationId: ORG_1,
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_1,
        status,
        openedShiftId: null,
        notes,
        createdBy: USER_1,
        updatedBy: null,
        archivedAt: null,
        createdAt: new Date('2027-01-01T00:00:00.000Z'),
        updatedAt: new Date('2027-01-01T00:00:00.000Z'),
      },
      templateName: 'Morning',
      startTime: '06:00',
      endTime: '14:00',
    });

    const statusApp = makeApp({
      role: 'Manager',
      withHealthyAccess: true,
      updateQueue: [[{ id: PLAN_1 }]], // update ... returning id
      selectQueue: [
        [{ stationId: ST_1 }], // authorizeRowStation
        [{ settings: { timezone: 'Asia/Kolkata', business_day_starts_at: '06:00' } }], // clock
        [{ id: PLAN_1 }], // findById forUpdate lock
        [planRow('PLANNED', null)], // findById hydrated
        [], // assignments
        [], // terminals
        [planRow('SKIPPED', null)], // update reload
        [], // assignments
        [], // terminals
        [], // loadPlanConflictWarnings
      ],
    }).app;
    const statusRes = await statusApp.request(`/shifts/plans/${PLAN_1}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'SKIPPED' }),
    });
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as any;
    expect(statusBody.success).toBe(true);
    expect(statusBody.data.plan.status).toBe('SKIPPED');

    const editApp = makeApp({
      role: 'Manager',
      withHealthyAccess: true,
      updateQueue: [[{ id: PLAN_1 }]], // update ... returning id
      selectQueue: [
        [{ stationId: ST_1 }], // authorizeRowStation
        [{ settings: { timezone: 'Asia/Kolkata', business_day_starts_at: '06:00' } }], // clock
        [{ id: PLAN_1 }], // findById forUpdate lock
        [planRow('PLANNED', null)], // findById hydrated
        [], // assignments
        [], // terminals
        [planRow('PLANNED', 'Tanker expected')], // update reload
        [], // assignments
        [], // terminals
        [], // loadPlanConflictWarnings
      ],
    }).app;
    const editRes = await editApp.request(`/shifts/plans/${PLAN_1}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes: 'Tanker expected' }),
    });
    expect(editRes.status).toBe(200);
    const editBody = (await editRes.json()) as any;
    expect(editBody.success).toBe(true);
    expect(editBody.data.plan.notes).toBe('Tanker expected');
  });
});
