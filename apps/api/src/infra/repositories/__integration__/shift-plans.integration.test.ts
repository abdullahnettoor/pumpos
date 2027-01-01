import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { Hono } from 'hono';
import { eq, sql } from 'drizzle-orm';
import { resolveBusinessDate } from '@pump/shared';
import { schema } from '@pump/db';
import { shiftsRouter } from '../../../routes/shifts.js';
import { DrizzleShiftPlanRepository } from '../shift-plan-repository.js';

const CONNECTION = process.env.TEST_DATABASE_URL;
const TEST_SCHEMA = 'shift_plans_it';

const orgId = randomUUID();
const otherOrgId = randomUUID();
const stationId = randomUUID();
const otherStationId = randomUUID();
const managerId = randomUUID();
const otherOrgUserId = randomUUID();
const managerAuthId = randomUUID();
const otherOrgAuthId = randomUUID();
const att1 = randomUUID();
const att2 = randomUUID();
const du1 = randomUUID();
const du2 = randomUUID();
const nozzle1 = randomUUID();
const productId = randomUUID();
const tankId = randomUUID();
const tplMorning = randomUUID();
const tplDay12 = randomUUID();
const tplNight = randomUUID();
const termLinked = randomUUID();
const termShared = randomUUID();
const termInactive = randomUUID();

describe.skipIf(!CONNECTION)('shift plans against real Postgres with RLS', () => {
  let connection: postgres.Sql;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  const app = new Hono<{ Variables: { db: unknown; user: unknown } }>();
  let activeUser = {
    id: managerId,
    organizationId: orgId,
    role: 'Manager',
    assignedStationIds: [stationId],
  };

  beforeAll(async () => {
    const bootstrap = postgres(CONNECTION!, { max: 1, onnotice: () => {} });
    try {
      const dir = path.resolve(__dirname, '../../../../../../supabase/migrations');
      const migrations = readdirSync(dir)
        .filter((file) => file.endsWith('.sql'))
        .sort()
        .map((file) => readFileSync(path.join(dir, file), 'utf8'))
        .join('\n')
        .replace(/(?:"public"|public)\./g, `"${TEST_SCHEMA}".`)
        .replace(/SET search_path = public\b/gi, `SET search_path = "${TEST_SCHEMA}"`)
        .replace(
          /create trigger on_auth_user_created/gi,
          'create or replace trigger on_auth_user_created',
        );
      await bootstrap.unsafe('select pg_advisory_lock(872634)');
      await bootstrap.unsafe(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
          IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
        END $$;
        DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE;
        CREATE SCHEMA ${TEST_SCHEMA};
        GRANT USAGE ON SCHEMA ${TEST_SCHEMA} TO authenticated, anon;
        SET search_path TO ${TEST_SCHEMA};
        ${migrations}
      `);
    } finally {
      await bootstrap.end();
    }

    connection = postgres(CONNECTION!, {
      max: 4,
      connection: { search_path: TEST_SCHEMA },
      onnotice: () => {},
    });
    db = drizzle(connection, { schema });

    await db.insert(schema.organizations).values([
      { id: orgId, name: 'Shift Plan Org 1' },
      { id: otherOrgId, name: 'Shift Plan Org 2' },
    ]);
    await db.insert(schema.stations).values([
      {
        id: stationId,
        organizationId: orgId,
        name: 'Station 1',
        code: 'S1',
        settings: { timezone: 'Asia/Kolkata', business_day_starts_at: '06:00' },
      },
      { id: otherStationId, organizationId: otherOrgId, name: 'Other', code: 'S2' },
    ]);
    await db.insert(schema.users).values([
      {
        id: managerId,
        organizationId: orgId,
        authUserId: managerAuthId,
        fullName: 'Manager',
        role: 'Manager',
        status: 'ACTIVE',
      },
      { id: att1, organizationId: orgId, fullName: 'Ravi', role: 'Attendant', status: 'ACTIVE' },
      { id: att2, organizationId: orgId, fullName: 'Kiran', role: 'Attendant', status: 'ACTIVE' },
      {
        id: otherOrgUserId,
        organizationId: otherOrgId,
        authUserId: otherOrgAuthId,
        fullName: 'Foreign',
        role: 'Manager',
        status: 'ACTIVE',
      },
    ]);
    await db
      .insert(schema.userStationAssignments)
      .values([att1, att2].map((userId) => ({ userId, stationId })));
    await db.insert(schema.shiftTemplates).values([
      {
        id: tplMorning,
        organizationId: orgId,
        name: 'Morning 8h',
        startTime: '06:00',
        endTime: '14:00',
      },
      {
        id: tplDay12,
        organizationId: orgId,
        name: 'Day 12h',
        startTime: '06:00',
        endTime: '18:00',
      },
      {
        id: tplNight,
        organizationId: orgId,
        name: 'Late Night',
        startTime: '22:00',
        endTime: '08:00',
      },
    ]);
    await db.insert(schema.products).values({
      id: productId,
      organizationId: orgId,
      name: 'Petrol',
      code: 'MS',
      productType: 'FUEL',
      unit: 'L',
    });
    await db.insert(schema.tanks).values({
      id: tankId,
      organizationId: orgId,
      stationId,
      name: 'T1',
      productId,
      capacity: '10000',
    });
    await db.insert(schema.dispenserUnits).values([
      {
        id: du1,
        organizationId: orgId,
        stationId,
        name: 'Dispenser 1',
        code: 'DU1',
        status: 'ACTIVE',
      },
      {
        id: du2,
        organizationId: orgId,
        stationId,
        name: 'Dispenser 2',
        code: 'DU2',
        status: 'ACTIVE',
      },
    ]);
    await db.insert(schema.nozzles).values({
      id: nozzle1,
      organizationId: orgId,
      stationId,
      duId: du1,
      tankId,
      productId,
      name: 'N1',
      currentReading: '100',
    });
    await db.insert(schema.fuelPrices).values({
      organizationId: orgId,
      stationId,
      productId,
      price: '100',
      effectiveFrom: new Date('2020-01-01'),
    });
    await db.insert(schema.paymentTerminals).values([
      { id: termLinked, organizationId: orgId, stationId, label: 'POS 1', isActive: true },
      { id: termShared, organizationId: orgId, stationId, label: 'Shared POS', isActive: true },
      { id: termInactive, organizationId: orgId, stationId, label: 'Old POS', isActive: false },
    ]);

    app.use('*', async (c, next) => {
      c.set('db', db);
      c.set('user', activeUser);
      await next();
    });
    app.route('/shifts', shiftsRouter);
  }, 60_000);

  afterAll(async () => {
    if (connection) {
      await connection.unsafe(`DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE`);
      await connection.end();
    }
  });

  const req = (url: string, init?: RequestInit) =>
    app.request(url, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init?.headers },
    });

  it('supports CRUD, soft-archive slot reuse, and conflict warnings including overnight + null-DU shared terminal', async () => {
    activeUser = {
      id: managerId,
      organizationId: orgId,
      role: 'Manager',
      assignedStationIds: [stationId],
    };

    const create1 = await req('/shifts/plans', {
      method: 'POST',
      body: JSON.stringify({
        stationId,
        businessDate: '2027-02-01',
        shiftTemplateId: tplMorning,
        assignments: [{ duId: du1, userId: att1 }],
        terminalLinks: [
          { terminalId: termLinked, duId: du1 },
          { terminalId: termShared, duId: null },
        ],
      }),
    });
    expect(create1.status).toBe(200);
    const plan1 = ((await create1.json()) as any).data.plan;

    // Duplicate active slot rejected
    const dup = await req('/shifts/plans', {
      method: 'POST',
      body: JSON.stringify({
        stationId,
        businessDate: '2027-02-01',
        shiftTemplateId: tplMorning,
        assignments: [{ duId: du2, userId: att2 }],
      }),
    });
    expect(dup.status).toBe(409);

    // Concurrent duplicate slot creation yields [200, 409] (never 500 / aborted tx)
    const [raceA, raceB] = await Promise.all([
      req('/shifts/plans', {
        method: 'POST',
        body: JSON.stringify({
          stationId,
          businessDate: '2027-02-10',
          shiftTemplateId: tplMorning,
          assignments: [{ duId: du1, userId: att1 }],
        }),
      }),
      req('/shifts/plans', {
        method: 'POST',
        body: JSON.stringify({
          stationId,
          businessDate: '2027-02-10',
          shiftTemplateId: tplMorning,
          assignments: [{ duId: du2, userId: att2 }],
        }),
      }),
    ]);
    expect([raceA.status, raceB.status].sort()).toEqual([200, 409]);

    // Overlapping same-day plan emits DU, ATTENDANT, TERMINAL (linked & shared) warnings
    const create2 = await req('/shifts/plans', {
      method: 'POST',
      body: JSON.stringify({
        stationId,
        businessDate: '2027-02-01',
        shiftTemplateId: tplDay12,
        assignments: [{ duId: du1, userId: att1 }],
        terminalLinks: [
          { terminalId: termLinked, duId: du1 },
          { terminalId: termShared, duId: null },
        ],
      }),
    });
    expect(create2.status).toBe(200);
    const body2 = ((await create2.json()) as any).data;
    expect(body2.warnings.map((w: any) => w.resourceType).sort()).toEqual([
      'ATTENDANT',
      'DU',
      'TERMINAL',
      'TERMINAL',
    ]);

    // Overnight plan on 2027-01-31 (22:00-08:00) overlaps 2027-02-01 Morning (06:00-14:00)
    const overnight = await req('/shifts/plans', {
      method: 'POST',
      body: JSON.stringify({
        stationId,
        businessDate: '2027-01-31',
        shiftTemplateId: tplNight,
        assignments: [{ duId: du2, userId: att2 }],
        terminalLinks: [{ terminalId: termShared, duId: null }],
      }),
    });
    expect(overnight.status).toBe(200);
    const listFeb1 = await req(
      `/shifts/plans?stationId=${stationId}&from=2027-02-01&to=2027-02-01`,
    );
    expect(listFeb1.status).toBe(200);
    const feb1Data = ((await listFeb1.json()) as any).data;
    expect(
      feb1Data.warnings.some(
        (w: any) =>
          w.planId === plan1.id &&
          w.conflictingBusinessDate === '2027-01-31' &&
          w.resourceType === 'TERMINAL' &&
          w.resourceId === termShared,
      ),
    ).toBe(true);

    // Archive frees slot
    const del = await req(`/shifts/plans/${plan1.id}`, { method: 'DELETE' });
    expect(del.status).toBe(200);
    const recreate = await req('/shifts/plans', {
      method: 'POST',
      body: JSON.stringify({
        stationId,
        businessDate: '2027-02-01',
        shiftTemplateId: tplMorning,
        assignments: [{ duId: du1, userId: att1 }],
      }),
    });
    expect(recreate.status).toBe(200);
  });

  it('copies plans skipping existing slots and dropping inactive terminals', async () => {
    activeUser = {
      id: managerId,
      organizationId: orgId,
      role: 'Manager',
      assignedStationIds: [stationId],
    };

    const src = await req('/shifts/plans', {
      method: 'POST',
      body: JSON.stringify({
        stationId,
        businessDate: '2027-03-01',
        shiftTemplateId: tplMorning,
        assignments: [{ duId: du1, userId: att1 }],
        terminalLinks: [{ terminalId: termLinked, duId: du1 }],
      }),
    });
    expect(src.status).toBe(200);
    const srcPlanId = ((await src.json()) as any).data.plan.id;

    // Directly attach an already-inactive terminal row to verify copy drops it cleanly
    await db.insert(schema.shiftPlanTerminalLinks).values({
      organizationId: orgId,
      planId: srcPlanId,
      terminalId: termInactive,
      duId: du1,
    });

    // Pre-populate target slot for 2027-03-02 Morning
    await req('/shifts/plans', {
      method: 'POST',
      body: JSON.stringify({
        stationId,
        businessDate: '2027-03-02',
        shiftTemplateId: tplMorning,
        assignments: [{ duId: du2, userId: att2 }],
      }),
    });

    const skipRes = await req('/shifts/plans/copy', {
      method: 'POST',
      body: JSON.stringify({
        stationId,
        mode: 'day',
        sourceStartDate: '2027-03-01',
        targetStartDate: '2027-03-02',
      }),
    });
    expect(skipRes.status).toBe(200);
    expect(((await skipRes.json()) as any).data).toMatchObject({
      copiedCount: 0,
      skippedCount: 1,
    });

    const copyWeek = await req('/shifts/plans/copy', {
      method: 'POST',
      body: JSON.stringify({
        stationId,
        mode: 'week',
        sourceStartDate: '2027-03-01',
        targetStartDate: '2027-03-08',
      }),
    });
    expect(copyWeek.status).toBe(200);
    const weekData = ((await copyWeek.json()) as any).data;
    expect(weekData.copiedCount).toBe(2);
    expect(weekData.skippedCount).toBe(0);
    const mar8 = weekData.createdPlans.find((p: any) => p.businessDate === '2027-03-08');
    expect(mar8.terminalLinks.map((t: any) => t.terminalId)).toEqual([termLinked]);
  });

  it('links OpenShift planId -> OPENED (immutable) and CancelShift -> PLANNED', async () => {
    activeUser = {
      id: managerId,
      organizationId: orgId,
      role: 'Manager',
      assignedStationIds: [stationId],
    };

    const created = await req('/shifts/plans', {
      method: 'POST',
      body: JSON.stringify({
        stationId,
        businessDate: '2027-04-01',
        shiftTemplateId: tplMorning,
        assignments: [{ duId: du1, userId: att1 }],
      }),
    });
    const planId = ((await created.json()) as any).data.plan.id;

    const opened = await req('/shifts/open', {
      method: 'POST',
      body: JSON.stringify({
        stationId,
        shiftTemplateId: tplMorning,
        planId,
        staffAssignments: [{ userId: att1, duId: du1, openingFloat: 0 }],
        skippedDuIds: [du2],
      }),
    });
    expect(opened.status).toBe(200);
    const shiftId = ((await opened.json()) as any).data.shift.id;

    const repo = new DrizzleShiftPlanRepository(db);
    const afterOpen = await repo.findById(orgId, planId);
    expect(afterOpen?.status).toBe('OPENED');
    expect(afterOpen?.openedShiftId).toBe(shiftId);

    // OPENED plan cannot be edited or archived
    expect(
      (
        await req(`/shifts/plans/${planId}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'SKIPPED' }),
        })
      ).status,
    ).toBe(409);
    expect((await req(`/shifts/plans/${planId}`, { method: 'DELETE' })).status).toBe(409);

    const cancelled = await req(`/shifts/${shiftId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Wrong shift template' }),
    });
    expect(cancelled.status).toBe(200);

    const afterCancel = await repo.findById(orgId, planId);
    expect(afterCancel?.status).toBe('PLANNED');
    expect(afterCancel?.openedShiftId).toBeNull();

    // SHIFT_PLAN_UPDATED was emitted to the outbox in the cancel transaction
    const planUpdatedEvents = await db.execute(sql`
      SELECT event_type, aggregate_type, aggregate_id
      FROM events
      WHERE organization_id = ${orgId}
        AND event_type = 'SHIFT_PLAN_UPDATED'
        AND aggregate_id = ${planId}
    `);
    expect(planUpdatedEvents.length).toBeGreaterThanOrEqual(1);

    // markOpened returns false on a SKIPPED plan
    const skipRes = await req(`/shifts/plans/${planId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'SKIPPED' }),
    });
    expect(skipRes.status).toBe(200);
    expect(
      await repo.markOpened(orgId, stationId, planId, shiftId, managerId, new Date().toISOString()),
    ).toBe(false);
  });

  it('enforces self-scoping on my-upcoming-plans and tenant RLS isolation across orgs', async () => {
    activeUser = {
      id: managerId,
      organizationId: orgId,
      role: 'Manager',
      assignedStationIds: [stationId],
    };
    const today = resolveBusinessDate({ timeZone: 'Asia/Kolkata', dayStartsAt: '06:00' });
    const nextRes = await req('/shifts/plans', {
      method: 'POST',
      body: JSON.stringify({
        stationId,
        businessDate: today,
        shiftTemplateId: tplMorning,
        assignments: [
          { duId: du1, userId: att1 },
          { duId: du2, userId: att2 },
        ],
      }),
    });
    expect(nextRes.status).toBe(200);

    // Attendant 1 sees only DU1
    activeUser = {
      id: att1,
      organizationId: orgId,
      role: 'Attendant',
      assignedStationIds: [stationId],
    };
    const myRes = await req('/shifts/my-upcoming-plans');
    expect(myRes.status).toBe(200);
    const myPlans = ((await myRes.json()) as any).data.plans;
    expect(myPlans.length).toBeGreaterThanOrEqual(1);
    const entry = myPlans.find((p: any) => p.businessDate === today);
    expect(entry.dus.map((d: any) => d.duId)).toEqual([du1]);

    // Same org sees its rows under RLS (proves policy + grants work positively)
    await db.transaction(async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL search_path TO "${TEST_SCHEMA}"`));
      await tx.execute(
        sql`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: managerAuthId })}, true)`,
      );
      await tx.execute(sql`SELECT set_config('request.jwt.claim.sub', ${managerAuthId}, true)`);
      await tx.execute(sql`SET LOCAL ROLE authenticated`);
      const ownRows = await tx
        .select()
        .from(schema.shiftPlans)
        .where(eq(schema.shiftPlans.organizationId, orgId));
      expect(ownRows.length).toBeGreaterThanOrEqual(1);
    });

    // Foreign org sees 0 rows under RLS
    await db.transaction(async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL search_path TO "${TEST_SCHEMA}"`));
      await tx.execute(
        sql`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: otherOrgAuthId })}, true)`,
      );
      await tx.execute(sql`SELECT set_config('request.jwt.claim.sub', ${otherOrgAuthId}, true)`);
      await tx.execute(sql`SET LOCAL ROLE authenticated`);
      const foreignRows = await tx
        .select()
        .from(schema.shiftPlans)
        .where(eq(schema.shiftPlans.organizationId, orgId));
      expect(foreignRows).toEqual([]);
    });
  });
});
