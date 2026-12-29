import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { Hono } from 'hono';
import { inArray, sql } from 'drizzle-orm';
import { schema } from '@pump/db';
import { shiftsRouter } from '../../../routes/shifts.js';
import { dssrRouter } from '../../../routes/dssr.js';
import { DrizzleOpenShiftLockRepository } from '../open-shift-lock-repository.js';
import { DrizzleShiftAssignmentReader } from '../station-ops-repositories.js';

const CONNECTION = process.env.TEST_DATABASE_URL;
const TEST_SCHEMA = 'concurrent_open_shifts_it';
const orgId = randomUUID();
const stationId = randomUUID();
const fixtureStation = randomUUID();
const manager = randomUUID();
const [arun, bela, chitra] = Array.from({ length: 3 }, () => randomUUID());
const ds = Array.from({ length: 4 }, () => ({ id: randomUUID(), nozzleId: randomUUID() }));
const templateId = randomUUID();
const sharedTerminal = randomUUID();
const linkedTerminal = randomUUID();
const productId = randomUUID();
const tankId = randomUUID();

describe.skipIf(!CONNECTION)('concurrent Shifts over HTTP against Postgres', () => {
  let connection: postgres.Sql;
  const app = new Hono<{ Variables: { db: unknown; user: unknown } }>();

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
        SET search_path TO ${TEST_SCHEMA};
        ${migrations}
      `);
    } finally {
      await bootstrap.end();
    }
    // At least two connections, so concurrent opens contend in Postgres.
    connection = postgres(CONNECTION!, {
      max: 4,
      connection: { search_path: TEST_SCHEMA },
      onnotice: () => {},
    });
    const db = drizzle(connection, { schema });
    await db.insert(schema.organizations).values({ id: orgId, name: 'Concurrent shift test' });
    await db
      .insert(schema.stations)
      .values({ id: stationId, organizationId: orgId, name: 'Station', code: 'ST' });
    await db.insert(schema.users).values([
      {
        id: manager,
        organizationId: orgId,
        fullName: 'Manager',
        role: 'Manager',
        status: 'ACTIVE',
      },
      ...[arun, bela, chitra].map((id, i) => ({
        id,
        organizationId: orgId,
        fullName: ['Arun', 'Bela', 'Chitra'][i],
        role: 'Attendant',
        status: 'ACTIVE',
      })),
    ]);
    await db
      .insert(schema.userStationAssignments)
      .values([arun, bela, chitra].map((userId) => ({ userId, stationId })));
    await db.insert(schema.shiftTemplates).values({
      id: templateId,
      organizationId: orgId,
      name: 'Morning',
      startTime: '06:00',
      endTime: '14:00',
    });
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
      name: 'Tank 1',
      productId,
      capacity: '10000',
    });
    await db.insert(schema.dispenserUnits).values(
      ds.map(({ id }, i) => ({
        id,
        organizationId: orgId,
        stationId,
        name: `DU${i + 1}`,
        code: `DU${i + 1}`,
      })),
    );
    await db.insert(schema.nozzles).values(
      ds.map(({ id, nozzleId }, i) => ({
        id: nozzleId,
        organizationId: orgId,
        stationId,
        duId: id,
        tankId,
        productId,
        name: `N${i + 1}`,
        currentReading: '100',
      })),
    );
    await db.insert(schema.fuelPrices).values({
      organizationId: orgId,
      stationId,
      productId,
      price: '100',
      effectiveFrom: new Date('2020-01-01'),
    });
    await db.insert(schema.paymentTerminals).values([
      { id: sharedTerminal, organizationId: orgId, stationId, label: 'Shared POS' },
      { id: linkedTerminal, organizationId: orgId, stationId, label: 'DU1 POS' },
    ]);
    await db.insert(schema.financialAccounts).values({
      organizationId: orgId,
      stationId,
      accountType: 'CASH_IN_HAND',
      name: 'Cash in Hand',
    });

    app.use('*', async (c, next) => {
      c.set('db', db);
      c.set('user', {
        id: manager,
        organizationId: orgId,
        role: 'Manager',
        assignedStationIds: [stationId, fixtureStation],
      });
      await next();
    });
    app.route('/', shiftsRouter);
    app.route('/dssr', dssrRouter);
  }, 60_000);

  afterAll(async () => {
    if (connection) {
      await connection.unsafe(`DROP SCHEMA IF EXISTS ${TEST_SCHEMA} CASCADE`);
      await connection.end();
    }
  });

  const post = async (url: string, payload: object) =>
    app.request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  const assign = (userId: string, ...duIndexes: number[]) =>
    duIndexes.map((i) => ({ userId, duId: ds[i].id, openingFloat: 0 }));
  const edit = (shiftId: string, payload: object) =>
    app.request(`/${shiftId}/setup`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  const open = (
    staffAssignments: ReturnType<typeof assign>,
    skippedDuIds: string[] = [],
    terminalLinks: { terminalId: string; duId?: string }[] = [],
  ) =>
    post('/open', {
      stationId,
      shiftTemplateId: templateId,
      staffAssignments,
      skippedDuIds,
      terminalLinks,
    });
  async function accepted(response: Response) {
    const body = (await response.json()) as { data: any };
    expect(body).toMatchObject({ success: true });
    return body.data;
  }
  const status = async (lite = false) =>
    accepted(await app.request(`/status?stationId=${stationId}${lite ? '&lite=1' : ''}`));

  it('rotates concurrent Shifts independently and seals every Shift Summary in the DSR', async () => {
    const links = [{ terminalId: sharedTerminal }, { terminalId: linkedTerminal, duId: ds[0].id }];
    const [opened1, opened2] = await Promise.all([
      open(assign(arun, 0, 1), [ds[2].id, ds[3].id], links),
      open(assign(bela, 2, 3), [ds[0].id, ds[1].id]),
    ]);
    // The second request's explicit skips are invalid once another Shift has
    // claimed those DUs. Retry it with the now-busy DUs left out.
    const shift1 = (
      await accepted(opened1.ok ? opened1 : await open(assign(arun, 0, 1), [], links))
    ).shift;
    const shift2 = (await accepted(opened2.ok ? opened2 : await open(assign(bela, 2, 3)))).shift;
    expect([opened1.status, opened2.status].sort()).toEqual([200, 400]);

    const db = drizzle(connection, { schema });
    const assignments = new DrizzleShiftAssignmentReader(db);
    expect(await assignments.listByShift(orgId, stationId, shift1.id)).toHaveLength(2);
    expect(await assignments.listByShift(orgId, fixtureStation, shift1.id)).toEqual([]);
    const lockRepository = new DrizzleOpenShiftLockRepository(db);
    const originalLocks = await lockRepository.listByStation(orgId, stationId);
    expect(originalLocks.some((lock) => lock.shiftId === shift1.id)).toBe(true);
    await lockRepository.releaseForShift(orgId, fixtureStation, shift1.id);
    expect(await lockRepository.listByStation(orgId, stationId)).toEqual(originalLocks);

    const businessDayId = shift1.businessDayId;
    expect(shift2.businessDayId).toBe(businessDayId);
    const closeDay = () => post('/business-day/close', { stationId, businessDayId });
    const businessDate = (await status(true)).activeShifts[0].businessDate;
    const dailyReport = `/dssr/daily?stationId=${stationId}&date=${businessDate}`;
    const expectDayHeldOpen = async () => {
      expect(await (await closeDay()).json()).toMatchObject({
        success: false,
        error: {
          code: 'INVARIANT_VIOLATION',
          message: 'Close all open Shifts before closing this Business Day',
          details: { businessDayId },
        },
      });
      expect(await accepted(await app.request(dailyReport))).toBeNull();
    };
    await expectDayHeldOpen();

    const ordered = [shift1, shift2].sort(
      (a, b) => a.openedAt.localeCompare(b.openedAt) || a.id.localeCompare(b.id),
    );
    const shiftLabel = `${(await status(true)).activeShifts[0].businessDate.replaceAll('-', '')}-${ordered.findIndex((s) => s.id === shift1.id) + 1}`;
    for (const lite of [true, false]) {
      const data = await status(lite);
      expect(data.activeShifts.map((s: { id: string }) => s.id)).toEqual(ordered.map((s) => s.id));
      expect(data).not.toHaveProperty('activeShift');
      expect(data).not.toHaveProperty('shift');
      expect(data).not.toHaveProperty('readings');
      expect(data.busyResources).toMatchObject({
        duIds: {
          [ds[0].id]: { shiftId: shift1.id, shiftLabel },
          [ds[1].id]: { shiftId: shift1.id, shiftLabel },
        },
        attendantIds: { [arun]: { shiftId: shift1.id, shiftLabel } },
        terminalIds: {
          [sharedTerminal]: { shiftId: shift1.id, shiftLabel },
          [linkedTerminal]: { shiftId: shift1.id, shiftLabel },
        },
      });
      expect(data.activeShifts.find((s: { id: string }) => s.id === shift1.id).duCodes).toEqual([
        'DU1',
        'DU2',
      ]);
    }
    const dashboard = await accepted(
      await app.request(`/dashboard-summary?stationId=${stationId}`),
    );
    expect(dashboard).not.toHaveProperty('activeShift');
    expect(dashboard.activeShifts).toEqual(
      ordered.map((shift) =>
        expect.objectContaining({
          id: shift.id,
          duCodes: shift.id === shift1.id ? ['DU1', 'DU2'] : ['DU3', 'DU4'],
          elapsedSeconds: expect.any(Number),
        }),
      ),
    );
    expect(
      dashboard.activeShifts.every(
        (shift: { elapsedSeconds: number }) =>
          Number.isInteger(shift.elapsedSeconds) && shift.elapsedSeconds >= 0,
      ),
    ).toBe(true);

    for (const [response, resource] of [
      [await open(assign(chitra, 0)), 'DU1'],
      [await open([], [], [{ terminalId: sharedTerminal }]), 'Shared POS'],
      [await open([], [], [{ terminalId: linkedTerminal, duId: ds[0].id }]), 'DU1 POS'],
    ] as const) {
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({
        error: { code: 'CONFLICT', message: expect.stringContaining(resource) },
      });
    }

    const beforeConflicts = (await status(true)).busyResources;
    for (const payload of [
      { staffAssignments: assign(arun, 0, 1, 2) },
      { staffAssignments: assign(bela, 0, 1) },
      { terminalLinks: [{ terminalId: sharedTerminal }] },
    ]) {
      const response = await edit(payload.terminalLinks ? shift2.id : shift1.id, payload);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ error: { code: 'CONFLICT' } });
    }
    expect((await status(true)).busyResources).toEqual(beforeConflicts);
    const wrongDu = await edit(shift1.id, {
      terminalLinks: [{ terminalId: linkedTerminal, duId: ds[2].id }],
    });
    expect(wrongDu.status).toBe(400);
    expect(await wrongDu.json()).toMatchObject({
      error: { code: 'VALIDATION_ERROR', details: { terminalId: linkedTerminal, duId: ds[2].id } },
    });
    expect((await status(true)).busyResources).toEqual(beforeConflicts);
    await accepted(await edit(shift1.id, { staffAssignments: assign(chitra, 0) }));
    let locks = (await status(true)).busyResources;
    expect(locks.duIds[ds[1].id]).toBeUndefined();
    expect(locks.attendantIds[arun]).toBeUndefined();
    expect(locks.attendantIds[chitra].shiftId).toBe(shift1.id);
    expect(locks.terminalIds[sharedTerminal].shiftId).toBe(shift1.id);
    await accepted(await edit(shift1.id, { terminalLinks: links.slice(1) }));
    locks = (await status(true)).busyResources;
    expect(locks.terminalIds[sharedTerminal]).toBeUndefined();
    expect(locks.duIds[ds[0].id].shiftId).toBe(shift1.id);
    expect(locks.attendantIds[chitra].shiftId).toBe(shift1.id);
    const [reclaim, claim] = await Promise.all([
      edit(shift1.id, { terminalLinks: links }),
      edit(shift2.id, { terminalLinks: [{ terminalId: sharedTerminal }] }),
    ]);
    expect([reclaim.status, claim.status].sort()).toEqual([200, 409]);
    if (claim.ok) await accepted(await edit(shift2.id, { terminalLinks: [] }));
    await accepted(
      await edit(shift1.id, {
        staffAssignments: assign(arun, 0, 1),
        terminalLinks: [
          { terminalId: sharedTerminal },
          { terminalId: linkedTerminal, duId: ds[1].id },
        ],
      }),
    );

    const handover = (
      shiftId: string,
      userId: string,
      index: number,
      closingReading: number,
      openingReading = 100,
    ) =>
      post('/handovers', {
        shiftId,
        userId,
        duId: ds[index].id,
        cashHandedOver: (closingReading - openingReading) * 100,
        nozzleReadings: [{ nozzleId: ds[index].nozzleId, closingReading }],
      }).then(accepted);
    await handover(shift1.id, arun, 0, 135);
    await handover(shift1.id, arun, 1, 150);
    await handover(shift2.id, bela, 2, 160);
    await accepted(await post('/close', { shiftId: shift1.id, payload: { closingCash: 8500 } }));
    await expectDayHeldOpen();
    const reopen = () => post('/reopen', { shiftId: shift1.id });
    const expectBusyReopen = async (resourceType: 'DU' | 'ATTENDANT' | 'TERMINAL') => {
      expect((await status()).canReopenLastShift).toBe(false);
      expect(await (await reopen()).json()).toMatchObject({
        error: {
          code: 'INVARIANT_VIOLATION',
          message: expect.stringContaining('another open shift'),
          details: {
            conflicts: expect.arrayContaining([expect.objectContaining({ resourceType })]),
          },
        },
      });
    };
    await accepted(
      await edit(shift2.id, {
        terminalLinks: [{ terminalId: sharedTerminal }],
        reason: 'Reserve the idle POS',
      }),
    );
    await expectBusyReopen('TERMINAL');
    await accepted(await edit(shift2.id, { terminalLinks: [], reason: 'Release the shared POS' }));
    await accepted(
      await edit(shift2.id, {
        staffAssignments: [...assign(bela, 2), ...assign(arun, 3)],
        reason: 'Cover DU4',
      }),
    );
    await expectBusyReopen('ATTENDANT');
    await accepted(
      await edit(shift2.id, {
        staffAssignments: assign(bela, 2, 3),
        reason: 'Restore DU4 coverage',
      }),
    );
    expect((await status()).canReopenLastShift).toBe(true);
    expect(
      (await accepted(await app.request(`/dashboard-summary?stationId=${stationId}`)))
        .canReopenLastShift,
    ).toBe(true);
    await accepted(await reopen());
    expect((await status()).busyResources).toMatchObject({
      duIds: { [ds[0].id]: { shiftId: shift1.id }, [ds[2].id]: { shiftId: shift2.id } },
      attendantIds: { [arun]: { shiftId: shift1.id } },
      terminalIds: { [sharedTerminal]: { shiftId: shift1.id } },
    });
    await accepted(await post('/close', { shiftId: shift1.id, payload: { closingCash: 8500 } }));

    const overlap = await open(assign(bela, 0, 1));
    expect(overlap.status).toBe(409);
    expect(await overlap.json()).toMatchObject({
      error: { code: 'CONFLICT', message: expect.stringContaining('Bela') },
    });
    const shift3 = (await accepted(await open(assign(arun, 0, 1), [], links))).shift;
    const afterClose = await status();
    await expectBusyReopen('DU');
    expect(afterClose.activeShifts.map((s: { id: string }) => s.id)).toEqual([
      shift2.id,
      shift3.id,
    ]);
    expect(afterClose.activeShifts[0].handovers).toHaveLength(1);
    expect(afterClose.activeShifts[1].nozzleReadings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ nozzleId: ds[0].nozzleId, openingReading: '135.000' }),
        expect.objectContaining({ nozzleId: ds[1].nozzleId, openingReading: '150.000' }),
      ]),
    );

    await accepted(await post(`/${shift3.id}/cancel`, { reason: 'Wrong scheduled window' }));
    const afterCancel = await status(true);
    expect(afterCancel.activeShifts.map((s: { id: string }) => s.id)).toEqual([shift2.id]);
    expect(afterCancel.busyResources.duIds[ds[0].id]).toBeUndefined();
    expect(afterCancel.busyResources.attendantIds[arun]).toBeUndefined();
    expect(afterCancel.busyResources.terminalIds).toEqual({});
    expect((await status()).canReopenLastShift).toBe(true);
    const raced = await Promise.all([
      open(assign(arun, 0, 1), [], links),
      open(assign(chitra, 0, 1)),
    ]);
    expect(raced.map((response) => response.status).sort()).toEqual([200, 409]);
    expect((await status()).activeShifts).toHaveLength(2);
    const rotation = (await accepted(raced.find((response) => response.ok)!)).shift;
    expect(rotation.businessDayId).toBe(businessDayId);

    await handover(shift2.id, bela, 3, 170);
    await accepted(await post('/close', { shiftId: shift2.id, payload: { closingCash: 13000 } }));
    await expectDayHeldOpen();

    const reliever = raced[0].ok ? arun : chitra;
    await handover(rotation.id, reliever, 0, 145, 135);
    await handover(rotation.id, reliever, 1, 170, 150);
    await accepted(await post('/close', { shiftId: rotation.id, payload: { closingCash: 3000 } }));
    expect(await accepted(await closeDay())).toMatchObject({ id: businessDayId, status: 'CLOSED' });

    const sealed = await accepted(await app.request(dailyReport));
    expect(sealed.snapshotData).toMatchObject({
      businessDayId,
      businessDate,
      status: 'CLOSED',
      fuel: { totalNetVolume: 245, totalSalesValue: 24500 },
    });
    expect(sealed.snapshotData.shifts).toHaveLength(3);
    expect(sealed.snapshotData.shifts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ shiftId: shift1.id, netVolume: 85, fuelSalesValue: 8500 }),
        expect.objectContaining({ shiftId: shift2.id, netVolume: 130, fuelSalesValue: 13000 }),
        expect.objectContaining({ shiftId: rotation.id, netVolume: 30, fuelSalesValue: 3000 }),
      ]),
    );
    expect((await closeDay()).ok).toBe(false);
    expect((await post('/reopen', { shiftId: rotation.id })).ok).toBe(false);
    expect(await accepted(await app.request(dailyReport))).toEqual(sealed);
  });

  it('refuses reopening after a newer closed Shift used the DU, even at the same openedAt', async () => {
    const db = drizzle(connection, { schema });
    const day = randomUUID();
    const du = randomUUID();
    const earlier = '00000000-0000-4000-8000-000000000001';
    const later = '00000000-0000-4000-8000-000000000002';
    const openedAt = new Date('2026-09-10T09:00:00Z');
    await db
      .insert(schema.stations)
      .values({ id: fixtureStation, organizationId: orgId, name: 'Tie-break station', code: 'TB' });
    await db.insert(schema.dispenserUnits).values({
      id: du,
      stationId: fixtureStation,
      organizationId: orgId,
      name: 'DU1',
      code: 'DU1',
    });
    await db.insert(schema.businessDays).values({
      id: day,
      stationId: fixtureStation,
      organizationId: orgId,
      businessDate: '2026-09-10',
      openedBy: manager,
    });
    await db.insert(schema.shifts).values(
      [earlier, later].map((id, i) => ({
        id,
        organizationId: orgId,
        stationId: fixtureStation,
        businessDayId: day,
        shiftTemplateId: templateId,
        status: 'CLOSED',
        openedBy: manager,
        openedAt,
        closedBy: manager,
        // The target sorts first in status by closed_at, but opened before the other Shift.
        closedAt: new Date(i === 0 ? '2026-09-10T11:00:00Z' : '2026-09-10T10:00:00Z'),
      })),
    );
    await db
      .insert(schema.shiftStaffAssignments)
      .values([earlier, later].map((shiftId) => ({ shiftId, duId: du, userId: arun })));

    const data = await accepted(await app.request(`/status?stationId=${fixtureStation}`));
    expect(data.lastShift.id).toBe(earlier);
    expect(data.activeShifts).toEqual([]);
    expect(data.canReopenLastShift).toBe(false);
    const response = await post('/reopen', { shiftId: earlier });
    expect(await response.json()).toMatchObject({
      error: {
        code: 'INVARIANT_VIOLATION',
        message: expect.stringContaining('a newer shift has already used'),
      },
    });

    // Imported records may have finer than millisecond precision. The lower ID
    // must not look newer when the API's openedAt value has been rounded down.
    await db
      .update(schema.shifts)
      .set({ openedAt: sql`timestamp '2026-09-10 09:00:00.123456'` })
      .where(inArray(schema.shifts.id, [earlier, later]));
    expect(await accepted(await post('/reopen', { shiftId: later }))).toMatchObject({
      status: 'OPEN',
    });
  });
});
