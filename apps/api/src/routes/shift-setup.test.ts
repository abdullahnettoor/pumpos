import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import type { Role } from '@pump/shared';
import { shiftsRouter } from './shifts.js';
import {
  createIdempotencyMiddleware,
  type IdempotencyRecord,
  type IdempotencyStore,
} from '../infra/idempotency.js';

const SHIFT_ID = '00000000-0000-4000-8000-000000000001';
const STATION_ID = '00000000-0000-4000-8000-000000000010';
const BD_ID = '00000000-0000-4000-8000-000000000020';
const DU1_ID = '00000000-0000-4000-8000-000000000030';
const USER1_ID = '00000000-0000-4000-8000-000000000040';
const TERM1_ID = '00000000-0000-4000-8000-000000000050';

class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly rows = new Map<string, IdempotencyRecord & { id: string }>();
  private seq = 0;

  private key(orgId: string, k: string) {
    return `${orgId}::${k}`;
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
    const id = `idem-${++this.seq}`;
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
    for (const [k, v] of this.rows.entries()) {
      if (v.id === id) this.rows.delete(k);
    }
  }

  async complete(id: string, status: number, body: unknown) {
    for (const v of this.rows.values()) {
      if (v.id === id) {
        v.responseStatus = status;
        v.responseBody = body;
      }
    }
  }
}

function healthyAccessReads() {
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

function chainable(rows: unknown[]): any {
  const c: any = {
    from: () => c,
    innerJoin: () => c,
    leftJoin: () => c,
    where: () => c,
    orderBy: () => c,
    groupBy: () => c,
    limit: () => c,
    set: () => c,
    values: () => c,
    returning: async () => rows,
    then: (resolve: (v: unknown[]) => void, reject?: (e: unknown) => void) =>
      Promise.resolve(rows).then(resolve, reject),
  };
  return c;
}

function makeTestApp(opts: {
  role?: Role;
  assignedStationIds?: string[];
  permissions?: ReadonlySet<string>;
  db: any;
  idemStore?: IdempotencyStore;
}) {
  const app = new Hono<{ Variables: { db: any; user: any } }>();
  app.use('*', async (c, next) => {
    c.set('db', opts.db);
    c.set('user', {
      id: USER1_ID,
      email: 'user@example.com',
      fullName: 'Test User',
      organizationId: 'org-1',
      role: opts.role ?? 'Manager',
      assignedStationIds: opts.assignedStationIds ?? [STATION_ID],
      ...(opts.permissions ? { permissions: opts.permissions } : {}),
    });
    await next();
  });
  if (opts.idemStore) {
    app.use(
      '*',
      createIdempotencyMiddleware(() => opts.idemStore!),
    );
  }
  app.route('/shifts', shiftsRouter);
  return app;
}

function makePatchDb(opts: {
  activity?: {
    handovers: number;
    sales: number;
    customerTransactions: number;
    ledgerEntries: number;
    stockMovements: number;
  };
  inServiceDuIds?: string[];
  staffAssignments?: Array<{
    id: string;
    userId: string;
    duId: string;
    openingFloat: number;
    duCode: string;
    duName: string;
  }>;
  customerTxnDuIds?: string[];
  dirtyNozzleReadingDuIds?: string[];
  nozzleReadings?: Array<{
    id: string;
    nozzleId: string;
    duId: string;
    nozzleName: string;
    openingReading: number;
    closingReading: number;
    testingVolume: number;
    unitPrice: number;
    hasPriorClosedShift: boolean;
  }>;
  handovers?: Array<Record<string, unknown>>;
  /** Override select queues inside the transaction after gate.discover + listInServiceIds. */
  afterValidateSelects?: unknown[][];
}) {
  let txCount = 0;
  let deleteCount = 0;
  const insertedValues: unknown[] = [];
  const selectQueue: unknown[][] = [
    ...healthyAccessReads(),
    // route shift lookup
    [{ stationId: STATION_ID, businessDayId: BD_ID }],
  ];
  const makeTxDb = () => {
    const nowDate = new Date('2026-08-22T06:00:00.000Z');
    const dayRow = {
      id: BD_ID,
      organizationId: 'org-1',
      stationId: STATION_ID,
      businessDate: '2026-08-22',
      status: 'OPEN',
      openedBy: USER1_ID,
      openedAt: nowDate,
      closedBy: null,
      closedAt: null,
      createdAt: nowDate,
      updatedAt: nowDate,
    };
    const shiftRow = {
      id: SHIFT_ID,
      organizationId: 'org-1',
      stationId: STATION_ID,
      businessDayId: BD_ID,
      shiftTemplateId: 'tpl-1',
      status: 'OPEN',
      openedBy: USER1_ID,
      openedAt: nowDate,
      closedBy: null,
      closedAt: null,
      lockedAt: null,
      closingCash: null,
      denominationCount: null,
      createdAt: nowDate,
      updatedAt: nowDate,
    };
    const txSelectQueue: unknown[][] = [
      // gate.discover
      [{ shift: shiftRow, businessDay: dayRow }],
      // listInServiceIds (dispensers)
      (opts.inServiceDuIds ?? [DU1_ID]).map((id) => ({ id })),
      ...(opts.afterValidateSelects ?? [
        // verifyShiftOwned (replaceStaffAssignments)
        [{ id: SHIFT_ID }],
        // existing shift_staff_assignments
        [{ id: 'sa-1', duId: DU1_ID }],
      ]),
    ];
    const txExecuteQueue: unknown[][] = [
      // lockStationInventory
      [],
      // gate.lockForWrite
      [
        {
          business_day: {
            ...dayRow,
            openedAt: nowDate.toISOString(),
            createdAt: nowDate.toISOString(),
            updatedAt: nowDate.toISOString(),
          },
          shift: {
            ...shiftRow,
            openedAt: nowDate.toISOString(),
            createdAt: nowDate.toISOString(),
            updatedAt: nowDate.toISOString(),
          },
        },
      ],
      // loadSnapshot
      [
        {
          activity: opts.activity ?? {
            handovers: 0,
            sales: 0,
            customerTransactions: 0,
            ledgerEntries: 0,
            stockMovements: 0,
          },
          staff_assignments: opts.staffAssignments ?? [
            {
              id: 'sa-1',
              userId: USER1_ID,
              duId: DU1_ID,
              openingFloat: 2000,
              duCode: 'DU1',
              duName: 'Pump 1',
            },
          ],
          terminal_links: [{ id: 'tl-1', terminalId: TERM1_ID, duId: DU1_ID }],
          handovers: opts.handovers ?? [],
          nozzle_readings: opts.nozzleReadings ?? [],
          non_zero_terminal_entries: [],
          sales_counts: [],
          customer_txn_counts: [],
          customer_txn_du_ids: opts.customerTxnDuIds ?? [],
          dirty_nozzle_reading_du_ids: opts.dirtyNozzleReadingDuIds ?? [],
        },
      ],
      // StaffDirectory.findAssignableUserIds
      [{ id: USER1_ID }],
    ];
    return {
      select: () => chainable(txSelectQueue.shift() ?? []),
      execute: async () => txExecuteQueue.shift() ?? [],
      insert: () => {
        const c = chainable([]);
        c.values = (vals: unknown) => {
          insertedValues.push(vals);
          return c;
        };
        return c;
      },
      update: () => chainable([]),
      delete: () => {
        deleteCount += 1;
        return chainable([]);
      },
    };
  };
  const db = {
    select: () => chainable(selectQueue.shift() ?? []),
    execute: async () => [],
    transaction: async (fn: (tx: any) => Promise<any>) => {
      txCount += 1;
      return fn(makeTxDb());
    },
  };
  return {
    db,
    getTxCount: () => txCount,
    getDeleteCount: () => deleteCount,
    insertedValues,
  };
}

describe('PATCH /shifts/:id/setup', () => {
  it('refuses Attendant and Accountant with 403 FORBIDDEN', async () => {
    for (const role of ['Attendant', 'Accountant'] as const) {
      const { db, getTxCount } = makePatchDb({});
      const res = await makeTestApp({ role, db }).request(`/shifts/${SHIFT_ID}/setup`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          staffAssignments: [{ duId: DU1_ID, userId: USER1_ID, openingFloat: 2500 }],
        }),
      });
      expect(res.status, role).toBe(403);
      const body = (await res.json()) as any;
      expect(body.error.code).toBe('FORBIDDEN');
      expect(getTxCount()).toBe(0);
    }
  });

  it('rejects non-UUID shift ids with 404 NOT_FOUND', async () => {
    const db = { select: () => chainable(healthyAccessReads().shift()!) };
    const res = await makeTestApp({ role: 'Owner', db }).request('/shifts/not-a-uuid/setup', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as any;
    expect(body.error.code).toBe('NOT_FOUND');
  });

  it('rejects malformed JSON bodies with 400 VALIDATION_ERROR envelope', async () => {
    const db = { select: () => chainable(healthyAccessReads().shift()!) };
    const res = await makeTestApp({ role: 'Owner', db }).request(`/shifts/${SHIFT_ID}/setup`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: 'not-json',
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
  });

  it('enforces station authorization', async () => {
    const { db, getTxCount } = makePatchDb({});
    const res = await makeTestApp({
      role: 'Manager',
      assignedStationIds: ['other-station'],
      db,
    }).request(`/shifts/${SHIFT_ID}/setup`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        staffAssignments: [{ duId: DU1_ID, userId: USER1_ID, openingFloat: 2500 }],
      }),
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as any;
    expect(body.error.code).toBe('FORBIDDEN');
    expect(getTxCount()).toBe(0);
  });

  it('forbids Staff on an active shift and permits Manager with a reason', async () => {
    const activeActivity = {
      handovers: 1,
      sales: 0,
      customerTransactions: 0,
      ledgerEntries: 0,
      stockMovements: 0,
    };

    const staffDb = makePatchDb({ activity: activeActivity });
    const staffRes = await makeTestApp({ role: 'Staff', db: staffDb.db }).request(
      `/shifts/${SHIFT_ID}/setup`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: 'Fix typo',
          staffAssignments: [{ duId: DU1_ID, userId: USER1_ID, openingFloat: 2500 }],
        }),
      },
    );
    expect(staffRes.status).toBe(403);
    const staffBody = (await staffRes.json()) as any;
    expect(staffBody.error.code).toBe('FORBIDDEN');

    const managerDb = makePatchDb({ activity: activeActivity });
    const managerRes = await makeTestApp({ role: 'Manager', db: managerDb.db }).request(
      `/shifts/${SHIFT_ID}/setup`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: 'Fix float typo',
          staffAssignments: [{ duId: DU1_ID, userId: USER1_ID, openingFloat: 2500 }],
        }),
      },
    );
    expect(managerRes.status).toBe(200);
    const managerBody = (await managerRes.json()) as any;
    expect(managerBody.success).toBe(true);
    expect(managerBody.data.isZeroState).toBe(false);
    expect(managerBody.data.staffAssignments).toEqual([
      { duId: DU1_ID, userId: USER1_ID, openingFloat: 2500 },
    ]);
  });

  it('honours Idempotency-Key and rejects key reuse with a different payload', async () => {
    const idemStore = new InMemoryIdempotencyStore();
    const { db, getTxCount } = makePatchDb({});
    const app = makeTestApp({ role: 'Staff', db, idemStore });
    const payload = JSON.stringify({
      staffAssignments: [{ duId: DU1_ID, userId: USER1_ID, openingFloat: 3000 }],
    });

    const first = await app.request(`/shifts/${SHIFT_ID}/setup`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'setup-key-1' },
      body: payload,
    });
    expect(first.status).toBe(200);
    expect(getTxCount()).toBe(1);

    const replay = await app.request(`/shifts/${SHIFT_ID}/setup`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'setup-key-1' },
      body: payload,
    });
    expect(replay.status).toBe(200);
    expect(getTxCount()).toBe(1);
    expect(await replay.json()).toEqual(await first.json());

    const mismatch = await app.request(`/shifts/${SHIFT_ID}/setup`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'setup-key-1' },
      body: JSON.stringify({
        staffAssignments: [{ duId: DU1_ID, userId: USER1_ID, openingFloat: 4000 }],
      }),
    });
    expect(mismatch.status).toBe(409);
    expect(getTxCount()).toBe(1);
  });

  it('rejects deactivating a DU with dirty nozzle readings or unattributed customer transactions (#848)', async () => {
    const du2Id = '00000000-0000-4000-8000-000000000031';
    const { db } = makePatchDb({
      inServiceDuIds: [DU1_ID, du2Id],
      staffAssignments: [
        {
          id: 'sa-1',
          userId: USER1_ID,
          duId: DU1_ID,
          openingFloat: 2000,
          duCode: 'DU1',
          duName: 'Pump 1',
        },
        {
          id: 'sa-2',
          userId: USER1_ID,
          duId: du2Id,
          openingFloat: 1000,
          duCode: 'DU2',
          duName: 'Pump 2',
        },
      ],
      customerTxnDuIds: [du2Id],
      dirtyNozzleReadingDuIds: [du2Id],
    });
    const res = await makeTestApp({ role: 'Manager', db }).request(`/shifts/${SHIFT_ID}/setup`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        staffAssignments: [{ duId: DU1_ID, userId: USER1_ID, openingFloat: 2000 }],
      }),
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as any;
    expect(body).toMatchObject({ success: false, error: { code: 'CONFLICT' } });
    expect(body.error.message).toMatch(/credit\/OMC sales/);
    expect(body.error.message).toMatch(/nozzle readings/);
  });

  it('deactivates an untouched DU and deletes its untouched nozzle readings (#848)', async () => {
    const du2Id = '00000000-0000-4000-8000-000000000031';
    const nozzle2Id = '00000000-0000-4000-8000-000000000062';
    const { db, getDeleteCount } = makePatchDb({
      inServiceDuIds: [DU1_ID, du2Id],
      staffAssignments: [
        {
          id: 'sa-1',
          userId: USER1_ID,
          duId: DU1_ID,
          openingFloat: 2000,
          duCode: 'DU1',
          duName: 'Pump 1',
        },
        {
          id: 'sa-2',
          userId: USER1_ID,
          duId: du2Id,
          openingFloat: 1000,
          duCode: 'DU2',
          duName: 'Pump 2',
        },
      ],
      afterValidateSelects: [
        // deleteUntouchedNozzleReadingsForDus: verifyShiftOwned
        [{ id: SHIFT_ID }],
        // deleteUntouchedNozzleReadingsForDus: nozzles on DU2
        [{ id: nozzle2Id }],
        // replaceStaffAssignments: verifyShiftOwned
        [{ id: SHIFT_ID }],
        // replaceStaffAssignments: existing shift_staff_assignments
        [
          { id: 'sa-1', duId: DU1_ID },
          { id: 'sa-2', duId: du2Id },
        ],
      ],
    });
    const res = await makeTestApp({ role: 'Manager', db }).request(`/shifts/${SHIFT_ID}/setup`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        staffAssignments: [{ duId: DU1_ID, userId: USER1_ID, openingFloat: 2000 }],
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.staffAssignments).toEqual([
      { duId: DU1_ID, userId: USER1_ID, openingFloat: 2000 },
    ]);
    // Untouched nozzle readings, removed staff assignments, and replaced locks.
    expect(getDeleteCount()).toBe(3);
  });

  it('activates a skipped DU mid-shift and seeds its nozzle readings from last closing (#848)', async () => {
    const du2Id = '00000000-0000-4000-8000-000000000031';
    const nozzle2Id = '00000000-0000-4000-8000-000000000062';
    const productId = '00000000-0000-4000-8000-000000000071';
    const { db, insertedValues } = makePatchDb({
      inServiceDuIds: [DU1_ID, du2Id],
      afterValidateSelects: [
        // nozzles.listByStation
        [
          {
            id: nozzle2Id,
            organizationId: 'org-1',
            stationId: STATION_ID,
            duId: du2Id,
            tankId: 'tk-2',
            productId,
            name: 'N2',
            currentReading: '500',
            createdAt: new Date('2026-08-01T00:00:00.000Z'),
            updatedAt: new Date('2026-08-01T00:00:00.000Z'),
          },
        ],
        // fuelPrices.listByStation
        [
          {
            id: 'fp-1',
            organizationId: 'org-1',
            stationId: STATION_ID,
            productId,
            price: '90.5',
            effectiveFrom: new Date('2026-08-01T00:00:00.000Z'),
            createdAt: new Date('2026-08-01T00:00:00.000Z'),
          },
        ],
        // nozzleReadings.lastClosingByNozzleIds
        [{ nozzleId: nozzle2Id, closingReading: '640' }],
        // replaceStaffAssignments: verifyShiftOwned
        [{ id: SHIFT_ID }],
        // replaceStaffAssignments: existing shift_staff_assignments
        [{ id: 'sa-1', duId: DU1_ID }],
      ],
    });
    const res = await makeTestApp({ role: 'Manager', db }).request(`/shifts/${SHIFT_ID}/setup`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        staffAssignments: [
          { duId: DU1_ID, userId: USER1_ID, openingFloat: 2000 },
          { duId: du2Id, userId: USER1_ID, openingFloat: 500 },
        ],
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.staffAssignments).toEqual([
      { duId: DU1_ID, userId: USER1_ID, openingFloat: 2000 },
      { duId: du2Id, userId: USER1_ID, openingFloat: 500 },
    ]);
    // First insert is the seeded nozzle_readings batch from lastClosingByNozzleIds.
    const seededBatch = insertedValues[0] as Array<Record<string, unknown>>;
    expect(seededBatch).toHaveLength(1);
    expect(seededBatch[0]).toMatchObject({
      shiftId: SHIFT_ID,
      nozzleId: nozzle2Id,
      openingReading: '640',
      closingReading: '640',
      unitPrice: '90.5',
    });
  });
});

describe('GET /shifts/status zero-state and per-DU activity', () => {
  it('exposes isZeroState, activityCounts, and per-DU activity counts', async () => {
    const selectQueue = [[{ id: STATION_ID, organizationId: 'org-1', settings: {} }]];
    const executeQueue = [
      [
        {
          business_day: { id: BD_ID, status: 'OPEN', businessDate: '2026-08-22' },
          active_shifts: [
            {
              id: SHIFT_ID,
              organizationId: 'org-1',
              stationId: STATION_ID,
              businessDayId: BD_ID,
              businessDate: '2026-08-22',
              shiftTemplateId: 'tpl-1',
              status: 'OPEN',
              openedBy: USER1_ID,
              openedAt: '2026-08-22T06:00:00.000Z',
            },
          ],
          last_shift: null,
          recent_closed: [],
        },
      ],
      [
        {
          shift_id: SHIFT_ID,
          template: { id: 'tpl-1', name: 'Morning' },
          opened_user: { id: USER1_ID, fullName: 'Asha' },
          nozzle_readings: [],
          attributed_sales: [],
          credit_lines: [],
          omc_lines: [],
          assignments: [
            {
              sa: { id: 'sa-1', userId: USER1_ID, duId: DU1_ID, openingFloat: '2000.00' },
              staffUser: { id: USER1_ID, fullName: 'Asha' },
              du: { id: DU1_ID, code: 'DU1', name: 'Pump 1' },
            },
          ],
          handovers: [{ id: 'ho-1', userId: USER1_ID, duId: DU1_ID }],
          handover_entries: [],
          terminal_links: [],
          merch_handovers: [],
          merch_sales: [],
          merch_items: [],
          recon: { handover_cash: 0, handover_count: 1, sellers: [] },
          activity: {
            handovers: 1,
            sales: 2,
            customerTransactions: 3,
            ledgerEntries: 0,
            stockMovements: 0,
          },
          sales_counts_by_attendant: [{ attendantId: USER1_ID, cnt: 2 }],
          ct_counts_by_user_du: [{ attendantId: USER1_ID, duId: DU1_ID, cnt: 3 }],
        },
      ],
      [{ templates: [], nozzles: [], staff: [], dispensers: [], terminals: [] }],
    ];
    const db = {
      select: () => chainable(selectQueue.shift() ?? []),
      execute: async () => executeQueue.shift() ?? [],
    };
    const res = await makeTestApp({ role: 'Manager', db }).request(
      `/shifts/status?stationId=${STATION_ID}`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.data.activeShifts[0].isZeroState).toBe(false);
    expect(body.data.activeShifts[0].activityCounts).toEqual({
      handovers: 1,
      sales: 2,
      customerTransactions: 3,
      ledgerEntries: 0,
      stockMovements: 0,
    });
    expect(body.data.activeShifts[0].staffAssignments[0].activity).toEqual({
      handoverExists: true,
      creditOmcSalesCount: 3,
      merchandiseSalesCount: 2,
      totalCount: 6,
    });
  });

  it('passes hasPriorClosedShift on active shift nozzle readings', async () => {
    const selectQueue: unknown[][] = [...healthyAccessReads(), [{ id: STATION_ID }]];
    const executeQueue: unknown[][] = [
      [
        {
          business_day: { id: BD_ID, businessDate: '2026-08-22', status: 'OPEN' },
          active_shifts: [
            {
              id: SHIFT_ID,
              organizationId: 'org-1',
              stationId: STATION_ID,
              businessDayId: BD_ID,
              businessDate: '2026-08-22',
              shiftTemplateId: 'tpl-1',
              status: 'OPEN',
              openedBy: USER1_ID,
              openedAt: '2026-08-22T06:00:00.000Z',
            },
          ],
          last_shift: null,
          recent_closed: [],
        },
      ],
      [
        {
          shift_id: SHIFT_ID,
          template: { id: 'tpl-1', name: 'Morning' },
          opened_user: { id: USER1_ID, fullName: 'Asha' },
          nozzle_readings: [
            {
              nr: {
                id: 'nr-1',
                nozzleId: 'nz-1',
                openingReading: '100.000',
                closingReading: '100.000',
                volumeSold: '0.000',
                testingVolume: '0.000',
                unitPrice: '100.00',
              },
              nz: { id: 'nz-1', name: 'N1', duId: DU1_ID, productId: 'p-1' },
              prod: { name: 'Diesel', code: 'HSD', unit: 'L' },
              tnk: { name: 'Tank 1' },
              du: { name: 'Pump 1', code: 'DU1' },
              hasPriorClosedShift: false,
            },
            {
              nr: {
                id: 'nr-2',
                nozzleId: 'nz-2',
                openingReading: '200.000',
                closingReading: '200.000',
                volumeSold: '0.000',
                testingVolume: '0.000',
                unitPrice: '100.00',
              },
              nz: { id: 'nz-2', name: 'N2', duId: DU1_ID, productId: 'p-1' },
              prod: { name: 'Diesel', code: 'HSD', unit: 'L' },
              tnk: { name: 'Tank 1' },
              du: { name: 'Pump 1', code: 'DU1' },
            },
          ],
          attributed_sales: [],
          credit_lines: [],
          omc_lines: [],
          assignments: [],
          handovers: [],
          handover_entries: [],
          terminal_links: [],
          merch_handovers: [],
          merch_sales: [],
          merch_items: [],
          recon: { handover_cash: 0, handover_count: 0, sellers: [] },
          activity: {
            handovers: 0,
            sales: 0,
            customerTransactions: 0,
            ledgerEntries: 0,
            stockMovements: 0,
          },
          sales_counts_by_attendant: [],
          ct_counts_by_user_du: [],
        },
      ],
      [{ templates: [], nozzles: [], staff: [], dispensers: [], terminals: [] }],
    ];
    const db = {
      select: () => chainable(selectQueue.shift() ?? []),
      execute: async () => executeQueue.shift() ?? [],
    };
    const res = await makeTestApp({ role: 'Manager', db }).request(
      `/shifts/status?stationId=${STATION_ID}`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.data.activeShifts[0].nozzleReadings[0].hasPriorClosedShift).toBe(false);
    expect(body.data.activeShifts[0].nozzleReadings[1].hasPriorClosedShift).toBe(true);
  });
});

describe('PATCH /shifts/:id/setup openingReadings', () => {
  const NZ_ID = '00000000-0000-4000-8000-000000000060';

  it('rejects opening readings with more than 3 decimal places at the edge', async () => {
    const { db, getTxCount } = makePatchDb({});
    const res = await makeTestApp({ role: 'Manager', db }).request(`/shifts/${SHIFT_ID}/setup`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        openingReadings: [{ nozzleId: NZ_ID, openingReading: 100.1234 }],
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(getTxCount()).toBe(0);
  });

  it('updates first-shift opening readings and returns recalculated handover totals', async () => {
    const { db } = makePatchDb({
      activity: {
        handovers: 1,
        sales: 0,
        customerTransactions: 0,
        ledgerEntries: 0,
        stockMovements: 0,
      },
      handovers: [
        {
          id: 'ho-1',
          attendantId: USER1_ID,
          duId: DU1_ID,
          openingFloat: 2000,
          expectedSales: 1000,
          cardHandedOver: 0,
          upiHandedOver: 0,
          creditHandedOver: 0,
          cashDrops: 0,
          drawerExpenseTotal: 0,
          fuelOwnUseTotal: 0,
          cashHandedOver: 3000,
          expectedCash: 3000,
          varianceAmount: 0,
          omcCardSales: 0,
          creditSales: 0,
          merchandiseCash: 0,
        },
      ],
      nozzleReadings: [
        {
          id: 'nr-1',
          nozzleId: NZ_ID,
          duId: DU1_ID,
          nozzleName: 'N1',
          openingReading: 100,
          closingReading: 110,
          testingVolume: 0,
          unitPrice: 100,
          hasPriorClosedShift: false,
        },
      ],
      dirtyNozzleReadingDuIds: [DU1_ID],
      afterValidateSelects: [[{ id: SHIFT_ID }]],
    });
    const res = await makeTestApp({ role: 'Manager', db }).request(`/shifts/${SHIFT_ID}/setup`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reason: 'Fixed missing decimals on first shift',
        openingReadings: [{ nozzleId: NZ_ID, openingReading: 100.25 }],
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.updatedOpeningReadings).toEqual([
      {
        id: 'nr-1',
        nozzleId: NZ_ID,
        openingReading: '100.250',
        closingReading: '110.000',
        volumeSold: '9.750',
      },
    ]);
    expect(body.data.recalculatedHandovers).toEqual([
      {
        id: 'ho-1',
        openingFloat: '2000',
        expectedSales: '975',
        expectedCash: '2975',
        varianceAmount: '25',
      },
    ]);
  });

  it('refuses editing opening readings on a nozzle with a prior closed shift', async () => {
    const { db } = makePatchDb({
      nozzleReadings: [
        {
          id: 'nr-1',
          nozzleId: NZ_ID,
          duId: DU1_ID,
          nozzleName: 'N1',
          openingReading: 100,
          closingReading: 100,
          testingVolume: 0,
          unitPrice: 100,
          hasPriorClosedShift: true,
        },
      ],
      afterValidateSelects: [],
    });
    const res = await makeTestApp({ role: 'Owner', db }).request(`/shifts/${SHIFT_ID}/setup`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        openingReadings: [{ nozzleId: NZ_ID, openingReading: 99.5 }],
      }),
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as any;
    expect(body.error.code).toBe('INVARIANT_VIOLATION');
  });
});
