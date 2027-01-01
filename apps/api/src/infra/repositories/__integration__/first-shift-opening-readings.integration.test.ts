import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { schema, type DbClient } from '@pump/db';
import { shiftsRouter } from '../../../routes/shifts.js';
import { DrizzleOpenShiftSetupRepository } from '../open-shift-setup-repository.js';

/**
 * Real-Postgres tests for first-shift opening reading SQL:
 * - `hasPriorClosedShiftSql` (shared by `GET /shifts/status` and `loadSnapshot`)
 * - `DrizzleOpenShiftSetupRepository.updateOpeningReadings` (`nozzle_readings` + `nozzles.current_reading` + tenant guard)
 * - `DrizzleOpenShiftSetupRepository.updateHandoverReconciliations` (`expected_sales`, `expected_cash`, `variance_amount`)
 * - End-to-end `PATCH /shifts/:id/setup` with UB TRADERS decimal corrections
 */

const CONNECTION = process.env.TEST_DATABASE_URL;
const TEST_SCHEMA = 'first_shift_opening_readings_it';

const ORG = randomUUID();
const OTHER_ORG = randomUUID();
const STATION = randomUUID();
const OTHER_STATION = randomUUID();
const MANAGER = randomUUID();
const ATTENDANT = randomUUID();
const TEMPLATE = randomUUID();
const DAY = randomUUID();
const DIESEL = randomUUID();
const PETROL = randomUUID();
const TANK_HSD = randomUUID();
const TANK_MS = randomUUID();
const DU = randomUUID();
const N3 = randomUUID();
const N4 = randomUUID();
const N5 = randomUUID();
const N6 = randomUUID();
const N_CLOSED = randomUUID();
const SHIFT_OPEN = randomUUID();
const SHIFT_CANCELLED = randomUUID();
const SHIFT_PRIOR_CLOSED = randomUUID();
const HANDOVER = randomUUID();

describe.skipIf(!CONNECTION)('first-shift opening readings against real Postgres', () => {
  let sql: postgres.Sql;
  let db: DbClient;
  const app = new Hono<{ Variables: { db: unknown; user: unknown } }>();

  beforeAll(async () => {
    const bootstrap = postgres(CONNECTION!, { max: 1, onnotice: () => {} });
    try {
      const dir = path.resolve(__dirname, '../../../../../../supabase/migrations');
      const migrations = readdirSync(dir)
        .filter((f) => f.endsWith('.sql'))
        .sort()
        .map((f) => readFileSync(path.join(dir, f), 'utf8'))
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

    sql = postgres(CONNECTION!, {
      max: 2,
      connection: { search_path: TEST_SCHEMA },
      onnotice: () => {},
    });
    db = drizzle(sql, { schema }) as unknown as DbClient;

    app.use('*', async (c, next) => {
      c.set('db', db);
      c.set('user', {
        id: MANAGER,
        email: 'manager@example.com',
        fullName: 'Manager',
        organizationId: ORG,
        role: 'Manager',
        assignedStationIds: [STATION],
      });
      await next();
    });
    app.route('/shifts', shiftsRouter);

    await db.insert(schema.organizations).values([
      { id: ORG, name: 'UB TRADERS Org' },
      { id: OTHER_ORG, name: 'Other Org' },
    ]);
    await db.insert(schema.stations).values([
      { id: STATION, organizationId: ORG, name: 'UB TRADERS', code: 'UBT' },
      { id: OTHER_STATION, organizationId: OTHER_ORG, name: 'Other Station', code: 'OTH' },
    ]);
    await db.insert(schema.users).values([
      { id: MANAGER, organizationId: ORG, fullName: 'Manager', role: 'Manager', status: 'ACTIVE' },
      {
        id: ATTENDANT,
        organizationId: ORG,
        fullName: 'Nabab Khan',
        role: 'Attendant',
        status: 'ACTIVE',
      },
    ]);
    await db.insert(schema.userStationAssignments).values([
      { userId: MANAGER, stationId: STATION },
      { userId: ATTENDANT, stationId: STATION },
    ]);
    await db.insert(schema.shiftTemplates).values({
      id: TEMPLATE,
      organizationId: ORG,
      name: 'Morning 8hr Shift',
      startTime: '06:00',
      endTime: '14:00',
    });
    await db.insert(schema.products).values([
      {
        id: DIESEL,
        organizationId: ORG,
        name: 'Diesel',
        code: 'HSD',
        productType: 'FUEL',
        unit: 'L',
      },
      {
        id: PETROL,
        organizationId: ORG,
        name: 'Petrol',
        code: 'MS',
        productType: 'FUEL',
        unit: 'L',
      },
    ]);
    await db.insert(schema.tanks).values([
      {
        id: TANK_HSD,
        organizationId: ORG,
        stationId: STATION,
        name: 'Tank HSD',
        productId: DIESEL,
        capacity: '20000',
      },
      {
        id: TANK_MS,
        organizationId: ORG,
        stationId: STATION,
        name: 'Tank MS',
        productId: PETROL,
        capacity: '15000',
      },
    ]);
    await db.insert(schema.dispenserUnits).values({
      id: DU,
      organizationId: ORG,
      stationId: STATION,
      name: 'Dispenser 2',
      code: 'DU-2',
      status: 'ACTIVE',
    });
    await db.insert(schema.nozzles).values([
      {
        id: N3,
        organizationId: ORG,
        stationId: STATION,
        duId: DU,
        tankId: TANK_HSD,
        productId: DIESEL,
        name: 'N3',
        currentReading: '0.000',
      },
      {
        id: N4,
        organizationId: ORG,
        stationId: STATION,
        duId: DU,
        tankId: TANK_HSD,
        productId: DIESEL,
        name: 'N4',
        currentReading: '0.000',
      },
      {
        id: N5,
        organizationId: ORG,
        stationId: STATION,
        duId: DU,
        tankId: TANK_MS,
        productId: PETROL,
        name: 'N5',
        currentReading: '0.000',
      },
      {
        id: N6,
        organizationId: ORG,
        stationId: STATION,
        duId: DU,
        tankId: TANK_MS,
        productId: PETROL,
        name: 'N6',
        currentReading: '0.000',
      },
      {
        id: N_CLOSED,
        organizationId: ORG,
        stationId: STATION,
        duId: DU,
        tankId: TANK_MS,
        productId: PETROL,
        name: 'N7',
        currentReading: '500.000',
      },
    ]);
    await db.insert(schema.businessDays).values({
      id: DAY,
      organizationId: ORG,
      stationId: STATION,
      businessDate: '2027-01-01',
      status: 'OPEN',
      openedBy: MANAGER,
    });
    await db.insert(schema.shifts).values([
      {
        id: SHIFT_CANCELLED,
        organizationId: ORG,
        stationId: STATION,
        businessDayId: DAY,
        shiftTemplateId: TEMPLATE,
        status: 'CANCELLED',
        openedBy: MANAGER,
        openedAt: new Date('2027-01-01T01:00:00Z'),
      },
      {
        id: SHIFT_PRIOR_CLOSED,
        organizationId: ORG,
        stationId: STATION,
        businessDayId: DAY,
        shiftTemplateId: TEMPLATE,
        status: 'CLOSED',
        openedBy: MANAGER,
        openedAt: new Date('2027-01-01T02:00:00Z'),
        closedBy: MANAGER,
        closedAt: new Date('2027-01-01T03:00:00Z'),
      },
      {
        id: SHIFT_OPEN,
        organizationId: ORG,
        stationId: STATION,
        businessDayId: DAY,
        shiftTemplateId: TEMPLATE,
        status: 'OPEN',
        openedBy: MANAGER,
        openedAt: new Date('2027-01-01T10:34:00Z'),
      },
    ]);
    await db.insert(schema.shiftStaffAssignments).values({
      shiftId: SHIFT_OPEN,
      userId: ATTENDANT,
      duId: DU,
      openingFloat: '2000.00',
    });
    await db.insert(schema.nozzleReadings).values([
      // CANCELLED shift on N3 must NOT lock N3.
      {
        shiftId: SHIFT_CANCELLED,
        nozzleId: N3,
        openingReading: '755000.000',
        closingReading: '755000.000',
        volumeSold: '0.000',
        testingVolume: '0.000',
        unitPrice: '102.47',
      },
      // Prior CLOSED shift on N_CLOSED locks only N_CLOSED (per-nozzle).
      {
        shiftId: SHIFT_PRIOR_CLOSED,
        nozzleId: N_CLOSED,
        openingReading: '400.000',
        closingReading: '500.000',
        volumeSold: '100.000',
        testingVolume: '0.000',
        unitPrice: '113.86',
      },
      // Open shift readings (UB TRADERS).
      {
        shiftId: SHIFT_OPEN,
        nozzleId: N3,
        openingReading: '755053.000',
        closingReading: '755116.620',
        volumeSold: '63.620',
        testingVolume: '10.000',
        unitPrice: '102.47',
      },
      {
        shiftId: SHIFT_OPEN,
        nozzleId: N4,
        openingReading: '919290.000',
        closingReading: '919702.960',
        volumeSold: '412.960',
        testingVolume: '10.000',
        unitPrice: '102.47',
      },
      {
        shiftId: SHIFT_OPEN,
        nozzleId: N5,
        openingReading: '467627.000',
        closingReading: '467933.090',
        volumeSold: '306.090',
        testingVolume: '10.000',
        unitPrice: '113.86',
      },
      {
        shiftId: SHIFT_OPEN,
        nozzleId: N6,
        openingReading: '1359975.000',
        closingReading: '1360684.630',
        volumeSold: '709.630',
        testingVolume: '10.000',
        unitPrice: '113.86',
      },
      {
        shiftId: SHIFT_OPEN,
        nozzleId: N_CLOSED,
        openingReading: '500.000',
        closingReading: '500.000',
        volumeSold: '0.000',
        testingVolume: '0.000',
        unitPrice: '113.86',
      },
    ]);
    await db.insert(schema.attendantHandovers).values({
      id: HANDOVER,
      organizationId: ORG,
      stationId: STATION,
      shiftId: SHIFT_OPEN,
      userId: ATTENDANT,
      duId: DU,
      cashHandedOver: '18512.00',
      cardHandedOver: '43210.39',
      upiHandedOver: '98281.89',
      creditHandedOver: '0.00',
      testingVolume: '40.000',
      expectedSales: '160158.43',
      openingFloat: '2000.00',
      cashDrops: '2000.00',
      drawerExpenseTotal: '0.00',
      ownUseTotal: '0.00',
      expectedCash: '18666.15',
      varianceAmount: '-154.15',
    });
  });

  afterAll(async () => {
    if (sql) {
      await sql.unsafe(`drop schema if exists ${TEST_SCHEMA} cascade`);
      await sql.end();
    }
  });

  it('computes per-nozzle hasPriorClosedShift in loadSnapshot and GET /shifts/status', async () => {
    const repo = new DrizzleOpenShiftSetupRepository(db);
    const snap = await repo.loadSnapshot(ORG, STATION, SHIFT_OPEN);
    const flagByNozzle = new Map(
      snap.nozzleReadings.map((r) => [r.nozzleId, r.hasPriorClosedShift]),
    );
    expect(flagByNozzle.get(N3)).toBe(false); // CANCELLED shift ignored
    expect(flagByNozzle.get(N4)).toBe(false);
    expect(flagByNozzle.get(N_CLOSED)).toBe(true); // prior CLOSED shift locks N7

    const res = await app.request(`/shifts/status?stationId=${STATION}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: {
        activeShifts: Array<{
          nozzleReadings: Array<{ nozzleId: string; hasPriorClosedShift: boolean }>;
        }>;
      };
    };
    const statusFlags = new Map(
      body.data.activeShifts[0]!.nozzleReadings.map((r) => [r.nozzleId, r.hasPriorClosedShift]),
    );
    expect(statusFlags.get(N3)).toBe(false);
    expect(statusFlags.get(N_CLOSED)).toBe(true);
  });

  it('enforces tenant isolation on updateOpeningReadings and updates readings, master, and handover atomically', async () => {
    const repo = new DrizzleOpenShiftSetupRepository(db);
    const beforeSnap = await repo.loadSnapshot(ORG, STATION, SHIFT_OPEN);
    const n3Row = beforeSnap.nozzleReadings.find((r) => r.nozzleId === N3)!;

    // Cross-org write must be a no-op.
    await repo.updateOpeningReadings(
      OTHER_ORG,
      OTHER_STATION,
      SHIFT_OPEN,
      [{ id: n3Row.id, nozzleId: N3, openingReading: '1.000', volumeSold: '755115.620' }],
      '2027-01-01T11:00:00.000Z',
    );
    const [untouchedN3] = await db
      .select({ openingReading: schema.nozzleReadings.openingReading })
      .from(schema.nozzleReadings)
      .where(eq(schema.nozzleReadings.id, n3Row.id));
    expect(untouchedN3?.openingReading).toBe('755053.000');

    // Locked nozzle rejected via HTTP.
    const lockedRes = await app.request(`/shifts/${SHIFT_OPEN}/setup`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reason: 'Attempt locked nozzle',
        openingReadings: [{ nozzleId: N_CLOSED, openingReading: 499.5 }],
      }),
    });
    expect(lockedRes.status).toBe(409);

    // UB TRADERS decimal correction via HTTP.
    const res = await app.request(`/shifts/${SHIFT_OPEN}/setup`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reason: 'Entered integer openings without decimals on first shift',
        openingReadings: [
          { nozzleId: N3, openingReading: 755053.26 },
          { nozzleId: N4, openingReading: 919290.01 },
          { nozzleId: N5, openingReading: 467627.63 },
          { nozzleId: N6, openingReading: 1359975.45 },
        ],
      }),
    });
    expect(res.status).toBe(200);

    const updatedReadings = await db
      .select()
      .from(schema.nozzleReadings)
      .where(
        and(eq(schema.nozzleReadings.shiftId, SHIFT_OPEN), eq(schema.nozzleReadings.nozzleId, N3)),
      );
    expect(updatedReadings[0]).toMatchObject({
      openingReading: '755053.260',
      closingReading: '755116.620',
      volumeSold: '63.360',
    });

    const [n3Master] = await db
      .select({ currentReading: schema.nozzles.currentReading })
      .from(schema.nozzles)
      .where(and(eq(schema.nozzles.id, N3), eq(schema.nozzles.organizationId, ORG)));
    expect(n3Master?.currentReading).toBe('755053.260');

    const [handover] = await db
      .select()
      .from(schema.attendantHandovers)
      .where(eq(schema.attendantHandovers.id, HANDOVER));
    expect(handover).toMatchObject({
      expectedSales: '160007.80',
      expectedCash: '18515.52',
      varianceAmount: '-3.52',
    });
  });

  it('moves closing_reading together with opening_reading for untouched zero-state rows', async () => {
    const repo = new DrizzleOpenShiftSetupRepository(db);
    const snap = await repo.loadSnapshot(ORG, STATION, SHIFT_OPEN);
    const nLocked = snap.nozzleReadings.find((r) => r.nozzleId === N_CLOSED)!;

    await repo.updateOpeningReadings(
      ORG,
      STATION,
      SHIFT_OPEN,
      [
        {
          id: nLocked.id,
          nozzleId: N_CLOSED,
          openingReading: '501.250',
          closingReading: '501.250',
          volumeSold: '0.000',
        },
      ],
      '2027-01-01T11:05:00.000Z',
    );

    const [row] = await db
      .select()
      .from(schema.nozzleReadings)
      .where(eq(schema.nozzleReadings.id, nLocked.id));
    expect(row).toMatchObject({
      openingReading: '501.250',
      closingReading: '501.250',
      volumeSold: '0.000',
    });
    const [master] = await db
      .select({ currentReading: schema.nozzles.currentReading })
      .from(schema.nozzles)
      .where(eq(schema.nozzles.id, N_CLOSED));
    expect(master?.currentReading).toBe('501.250');
  });
});
