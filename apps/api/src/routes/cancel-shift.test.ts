import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { PgDialect } from 'drizzle-orm/pg-core';
import { shiftsRouter } from './shifts.js';
import { shiftSequenceSql } from '../infra/shift-sequence-sql.js';
import { DrizzleNozzleReadingRepository } from '../infra/repositories/station-ops-repositories.js';

const SHIFT_ID = '00000000-0000-0000-0000-000000000111';
const STATION_ID = '00000000-0000-0000-0000-000000000222';
const DAY_ID = '00000000-0000-0000-0000-000000000333';
const TEMPLATE_ID = '00000000-0000-0000-0000-000000000444';
const ORG_ID = '00000000-0000-0000-0000-000000000555';
const USER_ID = '00000000-0000-0000-0000-000000000666';

const dialect = new PgDialect();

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

function makeChain(rows: unknown[], onWhere?: (clause: unknown) => void) {
  const chain: any = {
    from: () => chain,
    innerJoin: () => chain,
    leftJoin: () => chain,
    where: (clause: unknown) => {
      onWhere?.(clause);
      return chain;
    },
    orderBy: () => chain,
    limit: () => chain,
    for: () => chain,
    then: (resolve: (v: unknown[]) => void, reject?: (e: unknown) => void) =>
      Promise.resolve(rows).then(resolve, reject),
  };
  return chain;
}

interface CancelFakeOptions {
  shiftLookup?: { stationId: string; businessDayId: string } | null;
  shiftStatus?: string;
  activityCounts?: {
    handovers?: number;
    sales?: number;
    customer_transactions?: number;
    ledger_entries?: number;
    stock_movements?: number;
  };
}

function makeCancelDb(opts: CancelFakeOptions = {}) {
  const accessReads = healthyAccessReads();
  const captured = {
    savedShift: null as Record<string, unknown> | null,
    insertedEvents: [] as Record<string, unknown>[],
  };

  const shiftRow = {
    id: SHIFT_ID,
    organizationId: ORG_ID,
    stationId: STATION_ID,
    businessDayId: DAY_ID,
    shiftTemplateId: TEMPLATE_ID,
    status: opts.shiftStatus ?? 'OPEN',
    openedBy: USER_ID,
    openedAt: new Date('2026-09-12T06:00:00Z'),
    closedBy: null,
    closedAt: null,
    lockedAt: null,
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
    closingCash: null,
    denominationCount: null,
    createdAt: new Date('2026-09-12T06:00:00Z'),
    updatedAt: new Date('2026-09-12T06:00:00Z'),
  };

  const dayRow = {
    id: DAY_ID,
    organizationId: ORG_ID,
    stationId: STATION_ID,
    businessDate: '2026-09-12',
    status: 'OPEN',
    openedBy: USER_ID,
    openedAt: new Date('2026-09-12T06:00:00Z'),
    closedBy: null,
    closedAt: null,
    createdAt: new Date('2026-09-12T06:00:00Z'),
    updatedAt: new Date('2026-09-12T06:00:00Z'),
  };

  let txSelectIdx = 0;
  let txExecIdx = 0;

  const tx: any = {
    delete: () => ({ where: async () => [] }),
    execute: async () => {
      txExecIdx += 1;
      // 1: advisory lock, 2: lockForWrite, 3: countActivity, 4: loadSetupSnapshot
      if (txExecIdx === 1) return [];
      if (txExecIdx === 2) return [{ business_day: dayRow, shift: shiftRow }];
      if (txExecIdx === 3) {
        return [
          {
            activity: {
              handovers: opts.activityCounts?.handovers ?? 0,
              sales: opts.activityCounts?.sales ?? 0,
              customerTransactions: opts.activityCounts?.customer_transactions ?? 0,
              ledgerEntries: opts.activityCounts?.ledger_entries ?? 0,
              stockMovements: opts.activityCounts?.stock_movements ?? 0,
            },
          },
        ];
      }
      if (txExecIdx === 4) {
        return [
          {
            staff_assignments: [{ userId: USER_ID, duId: 'du-1', openingFloat: 2000 }],
            terminal_links: [{ terminalId: 'term-1', duId: 'du-1' }],
          },
        ];
      }
      return [];
    },
    select: () => {
      txSelectIdx += 1;
      // 1: discover, 2: readOpeningCash
      if (txSelectIdx === 1) return makeChain([{ shift: shiftRow, businessDay: dayRow }]);
      return makeChain([{ openingCash: '2000' }]);
    },
    insert: () => ({
      values: (vals: Record<string, unknown> | Record<string, unknown>[]) => {
        if (Array.isArray(vals)) {
          captured.insertedEvents.push(...vals);
          return Promise.resolve();
        }
        captured.savedShift = vals;
        return {
          onConflictDoUpdate: () => Promise.resolve(),
        };
      },
    }),
    update: () => ({
      set: () => ({
        where: () => ({
          returning: () => Promise.resolve([]),
        }),
      }),
    }),
  };

  const lookupRows =
    opts.shiftLookup === null
      ? []
      : [opts.shiftLookup ?? { stationId: STATION_ID, businessDayId: DAY_ID }];

  const db: any = {
    select: () => {
      if (accessReads.length > 0) return makeChain(accessReads.shift()!);
      return makeChain(lookupRows);
    },
    transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
  };

  return { db, captured };
}

function makeApp(db: unknown, user: Record<string, unknown> = {}) {
  const app = new Hono<{ Variables: { db: any; user: any } }>();
  app.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', {
      id: USER_ID,
      email: 'owner@example.com',
      fullName: 'Owner',
      organizationId: ORG_ID,
      role: 'Owner',
      assignedStationIds: [STATION_ID],
      ...user,
    });
    await next();
  });
  app.route('/shifts', shiftsRouter);
  return app;
}

describe('POST /shifts/:id/cancel', () => {
  it.each(['Owner', 'Manager', 'Staff'] as const)(
    'allows %s to cancel an empty OPEN shift and returns setupSnapshot',
    async (role) => {
      const { db, captured } = makeCancelDb();
      const res = await makeApp(db, { role }).request(`/shifts/${SHIFT_ID}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Wrong shift template' }),
      });

      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body.success).toBe(true);
      expect(body.data.shift).toMatchObject({
        id: SHIFT_ID,
        status: 'CANCELLED',
        cancelledBy: USER_ID,
        cancelReason: 'Wrong shift template',
      });
      expect(body.data.setupSnapshot).toEqual({
        shiftTemplateId: TEMPLATE_ID,
        businessDate: '2026-09-12',
        staffAssignments: [{ userId: USER_ID, duId: 'du-1', openingFloat: 2000 }],
        terminalLinks: [{ terminalId: 'term-1', duId: 'du-1' }],
      });
      expect(captured.savedShift).toMatchObject({
        status: 'CANCELLED',
        cancelledBy: USER_ID,
        cancelReason: 'Wrong shift template',
      });
      expect(captured.insertedEvents).toHaveLength(1);
      expect(captured.insertedEvents[0]).toMatchObject({
        eventType: 'SHIFT_CANCELLED',
      });
    },
  );

  it.each(['Accountant', 'Attendant'] as const)('rejects %s with 403 FORBIDDEN', async (role) => {
    const { db } = makeCancelDb();
    const res = await makeApp(db, { role }).request(`/shifts/${SHIFT_ID}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Not allowed' }),
    });

    expect(res.status).toBe(403);
    expect(((await res.json()) as any).error.code).toBe('FORBIDDEN');
  });

  it('rejects a Manager without access to the shift station', async () => {
    const { db } = makeCancelDb();
    const res = await makeApp(db, {
      role: 'Manager',
      assignedStationIds: ['00000000-0000-0000-0000-000000009999'],
    }).request(`/shifts/${SHIFT_ID}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Wrong station' }),
    });

    expect(res.status).toBe(403);
    expect(((await res.json()) as any).error.code).toBe('FORBIDDEN');
  });

  it('validates that reason is non-empty', async () => {
    const { db } = makeCancelDb();
    const res = await makeApp(db).request(`/shifts/${SHIFT_ID}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: '   ' }),
    });

    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 404 for malformed shift id without hitting the DB shift lookup', async () => {
    const { db } = makeCancelDb();
    const res = await makeApp(db).request('/shifts/not-a-uuid/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Mistake' }),
    });

    expect(res.status).toBe(404);
    expect(((await res.json()) as any).error.code).toBe('NOT_FOUND');
  });

  it('rejects cancelling a shift with recorded activity', async () => {
    const { db, captured } = makeCancelDb({ activityCounts: { handovers: 1 } });
    const res = await makeApp(db).request(`/shifts/${SHIFT_ID}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Wrong float' }),
    });

    expect(res.status).toBe(409);
    const body = (await res.json()) as any;
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('INVARIANT_VIOLATION');
    expect(body.error.message).toContain('Edit Shift Setup');
    expect(captured.savedShift).toBeNull();
  });
});

describe('CANCELLED shift exclusions in SQL helpers', () => {
  it('excludes CANCELLED shifts from shiftSequenceSql', () => {
    const compiled = dialect.sqlToQuery(shiftSequenceSql('s'));
    expect(compiled.sql).toContain("seq.status <> 'CANCELLED'");
  });

  it('requires a CLOSED or LOCKED shift in lastClosingByNozzleIds', async () => {
    let compiled: { sql: string; params: unknown[] } = { sql: '', params: [] };
    const db: any = {
      select: () =>
        makeChain([], (clause) => {
          compiled = dialect.sqlToQuery(clause as any);
        }),
    };
    const repo = new DrizzleNozzleReadingRepository(db);
    await repo.lastClosingByNozzleIds(['nz-1'], 'org-1');
    expect(compiled.sql).toContain('"shifts"."organization_id" =');
    expect(compiled.sql).toContain('"shifts"."status" in (');
    expect(compiled.params).toEqual(['nz-1', 'org-1', 'CLOSED', 'LOCKED']);
  });
});
