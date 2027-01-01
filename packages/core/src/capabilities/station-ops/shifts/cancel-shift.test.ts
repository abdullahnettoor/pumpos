import { describe, expect, it } from 'vite-plus/test';
import {
  BusinessEvents,
  FixedClock,
  InMemoryEventStore,
  InProcessEventDispatcher,
  SequentialIdGenerator,
  renderEventActivity,
} from '../../../kernel/index.js';
import type { ExecutionContext } from '../../../kernel/index.js';
import type {
  BusinessDay,
  BusinessDayLock,
  BusinessDayRepository,
} from '../business-days/index.js';
import { CancelShift } from './cancel-shift.js';
import type {
  CancelShiftStateReader,
  Shift,
  ShiftActivityCounts,
  ShiftRepository,
} from './ports.js';
import { withRepositoryShiftWriteGate } from './__tests__/repository-shift-write-gate.js';

const ZERO_COUNTS: ShiftActivityCounts = {
  handovers: 0,
  sales: 0,
  customerTransactions: 0,
  ledgerEntries: 0,
  stockMovements: 0,
};

const DEFAULT_SETUP = {
  staffAssignments: [{ userId: 'att-1', duId: 'du-1', openingFloat: 2000 }],
  terminalLinks: [{ terminalId: 'term-1', duId: 'du-1' }],
};

class ShiftRepo implements ShiftRepository {
  async listOpenByStation() {
    return this.row.status === 'OPEN' ? [this.row] : [];
  }
  saved: Shift | null = null;

  constructor(
    readonly row: Shift,
    private readonly calls?: string[],
  ) {}

  async findByIdWithoutLock(id: string) {
    this.calls?.push('shift-discovery');
    return id === this.row.id ? this.row : null;
  }

  async findById(id: string) {
    this.calls?.push('shift-lock');
    return id === this.row.id ? this.row : null;
  }

  async save(shift: Shift) {
    this.saved = shift;
  }
  async addStaffAssignments() {}
  async addTerminalLinks() {}
}

class BusinessDayRepo implements BusinessDayRepository, BusinessDayLock {
  saved = false;
  constructor(
    readonly row: BusinessDay,
    private readonly calls?: string[],
  ) {}
  async findById(id: string) {
    this.calls?.push('day-read');
    return id === this.row.id ? this.row : null;
  }
  async save() {
    this.saved = true;
  }
  async findOpenByStation() {
    return this.row.status === 'OPEN' ? this.row : null;
  }
  async findByStationAndDate() {
    return this.row;
  }
  async lockStation() {
    this.calls?.push('station-lock');
  }
  async lockById() {
    this.calls?.push('day-lock');
  }
  async lockByStationAndDate() {}
}

const openShift: Shift = {
  id: 'shift-1',
  organizationId: 'org-1',
  stationId: 'station-1',
  businessDayId: 'day-1',
  shiftTemplateId: 'tpl-1',
  status: 'OPEN',
  openedBy: 'user-1',
  openedAt: '2026-09-12T06:00:00Z',
  closedBy: null,
  closedAt: null,
  lockedAt: null,
  openingCash: '2000',
  closingCash: null,
  createdAt: '2026-09-12T06:00:00Z',
  updatedAt: '2026-09-12T06:00:00Z',
};

const openDay: BusinessDay = {
  id: 'day-1',
  organizationId: 'org-1',
  stationId: 'station-1',
  businessDate: '2026-09-12',
  status: 'OPEN',
  openedBy: 'user-1',
  openedAt: '2026-09-12T06:00:00Z',
  closedBy: null,
  closedAt: null,
  createdAt: '2026-09-12T06:00:00Z',
  updatedAt: '2026-09-12T06:00:00Z',
};

const context: ExecutionContext = {
  organizationId: 'org-1',
  stationId: 'station-1',
  businessDayId: 'day-1',
  actorId: 'mgr-1',
  correlationId: 'corr-1',
  clock: new FixedClock(new Date('2026-09-12T06:10:00Z')),
  ids: new SequentialIdGenerator('ev'),
};

function makeDeps(opts?: {
  shift?: Shift;
  day?: BusinessDay;
  counts?: Partial<ShiftActivityCounts>;
  calls?: string[];
}) {
  const shifts = new ShiftRepo(opts?.shift ?? openShift, opts?.calls);
  const businessDays = new BusinessDayRepo(opts?.day ?? openDay, opts?.calls);
  const store = new InMemoryEventStore();
  const events = new InProcessEventDispatcher({ store });
  const released: [string, string, string][] = [];
  const cancelState: CancelShiftStateReader = {
    async countActivity() {
      return { ...ZERO_COUNTS, ...opts?.counts };
    },
    async loadSetupSnapshot() {
      return DEFAULT_SETUP;
    },
  };
  return {
    deps: withRepositoryShiftWriteGate({
      shifts,
      businessDays,
      cancelState,
      openShiftLocks: {
        releaseForShift: async (organizationId: string, stationId: string, shiftId: string) => {
          released.push([organizationId, stationId, shiftId]);
        },
      },
      events,
    }),
    shifts,
    businessDays,
    store,
    released,
  };
}

describe('CancelShift', () => {
  it('cancels an empty OPEN shift, records audit fields, emits SHIFT_CANCELLED, and returns setupSnapshot', async () => {
    const { deps, shifts, businessDays, store, released } = makeDeps();

    const result = await new CancelShift(deps).execute(
      { shiftId: 'shift-1', reason: '  Wrong template selected  ' },
      context,
    );

    expect(result.success).toBe(true);
    expect(released).toEqual([['org-1', 'station-1', 'shift-1']]);
    if (!result.success) return;

    expect(shifts.saved).toMatchObject({
      id: 'shift-1',
      status: 'CANCELLED',
      cancelledAt: '2026-09-12T06:10:00.000Z',
      cancelledBy: 'mgr-1',
      cancelReason: 'Wrong template selected',
    });
    // Parent business day is left untouched even when it was the only shift.
    expect(businessDays.saved).toBe(false);
    expect(result.data.setupSnapshot).toEqual({
      shiftTemplateId: 'tpl-1',
      businessDate: '2026-09-12',
      staffAssignments: DEFAULT_SETUP.staffAssignments,
      terminalLinks: DEFAULT_SETUP.terminalLinks,
    });

    expect(store.events).toHaveLength(1);
    const ev = store.events[0];
    expect(ev.eventType).toBe(BusinessEvents.SHIFT_CANCELLED);
    expect(ev.payload).toEqual({
      shiftId: 'shift-1',
      businessDayId: 'day-1',
      reason: 'Wrong template selected',
    });
    expect(renderEventActivity(ev)).toMatchObject({
      title: 'Shift cancelled',
      description: 'Cancelled an empty shift: Wrong template selected.',
      tone: 'warning',
      renderStatus: 'rendered',
    });
  });

  it('locks Station, Business Day, then Shift after the unlocked discovery read', async () => {
    const calls: string[] = [];
    const { deps } = makeDeps({ calls });

    const result = await new CancelShift(deps).execute(
      { shiftId: 'shift-1', reason: 'Accidental open' },
      context,
    );

    expect(result.success).toBe(true);
    expect(calls.slice(0, 6)).toEqual([
      'shift-discovery',
      'day-read',
      'station-lock',
      'day-lock',
      'day-read',
      'shift-lock',
    ]);
  });

  it('rejects a missing or blank reason', async () => {
    const { deps, shifts } = makeDeps();

    const result = await new CancelShift(deps).execute(
      { shiftId: 'shift-1', reason: '   ' },
      context,
    );

    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.code).toBe('VALIDATION_ERROR');
    expect(shifts.saved).toBeNull();
  });

  it.each(['CLOSED', 'LOCKED', 'CANCELLED'] as const)(
    'rejects cancelling a %s shift',
    async (status) => {
      const { deps, shifts } = makeDeps({
        shift: { ...openShift, status },
      });

      const result = await new CancelShift(deps).execute(
        { shiftId: 'shift-1', reason: 'Should fail' },
        context,
      );

      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.code).toBe('INVARIANT_VIOLATION');
      expect(shifts.saved).toBeNull();
    },
  );

  it.each([
    ['handovers', { handovers: 1 }, /handover/],
    ['sales', { sales: 2 }, /sale/],
    ['customerTransactions', { customerTransactions: 3 }, /customer transaction/],
    ['ledgerEntries', { ledgerEntries: 1 }, /ledger entry/],
    ['stockMovements', { stockMovements: 4 }, /stock movement/],
  ] as const)(
    'rejects cancelling when %s exist and points operator to Edit Shift Setup',
    async (_label, counts, pattern) => {
      const { deps, shifts, store } = makeDeps({ counts });

      const result = await new CancelShift(deps).execute(
        { shiftId: 'shift-1', reason: 'Wrong float' },
        context,
      );

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.code).toBe('INVARIANT_VIOLATION');
        expect(result.error.message).toMatch(pattern);
        expect(result.error.message).toContain('Edit Shift Setup');
      }
      expect(shifts.saved).toBeNull();
      expect(store.events).toHaveLength(0);
    },
  );

  it('rejects cancelling a shift belonging to another organization', async () => {
    const { deps } = makeDeps({
      shift: { ...openShift, organizationId: 'org-other' },
    });

    const result = await new CancelShift(deps).execute(
      { shiftId: 'shift-1', reason: 'Cross-tenant attempt' },
      context,
    );

    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.code).toBe('NOT_FOUND');
  });

  it('rejects callers without shifts.open permission directly in the use-case', async () => {
    const { deps, shifts, store } = makeDeps();

    const result = await new CancelShift(deps).execute(
      { shiftId: 'shift-1', reason: 'Accidental open' },
      {
        ...context,
        actorSnapshot: {
          kind: 'tenant_user',
          displayName: 'Accountant User',
          role: 'Accountant',
          subjectId: 'mgr-1',
        },
      },
    );

    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.code).toBe('FORBIDDEN');
    expect(shifts.saved).toBeNull();
    expect(store.events).toHaveLength(0);
  });

  it('reopens any linked shift plan and emits SHIFT_PLAN_UPDATED when cancelling a shift', async () => {
    const reopened: { orgId: string; shiftId: string; updatedBy: string | null }[] = [];
    const { deps, store } = makeDeps();
    const result = await new CancelShift({
      ...deps,
      shiftPlans: {
        reopenFromCancelledShift: async (orgId, shiftId, updatedBy) => {
          reopened.push({ orgId, shiftId, updatedBy });
          return { id: 'plan-1', stationId: 'station-1' };
        },
      },
    }).execute({ shiftId: 'shift-1', reason: 'Opened wrong template' }, context);

    expect(result.success).toBe(true);
    expect(reopened).toEqual([{ orgId: 'org-1', shiftId: 'shift-1', updatedBy: 'mgr-1' }]);
    const planEvent = store.events.find((e) => e.eventType === BusinessEvents.SHIFT_PLAN_UPDATED);
    expect(planEvent).toMatchObject({
      aggregateType: 'shift_plan',
      aggregateId: 'plan-1',
      stationId: 'station-1',
      payload: {
        planId: 'plan-1',
        previousStatus: 'OPENED',
        status: 'PLANNED',
        reason: 'shift_cancelled',
        cancelledShiftId: 'shift-1',
      },
    });
  });

  it('does not emit SHIFT_PLAN_UPDATED when no shift plan was linked to the cancelled shift', async () => {
    const { deps, store } = makeDeps();
    const result = await new CancelShift({
      ...deps,
      shiftPlans: {
        reopenFromCancelledShift: async () => null,
      },
    }).execute({ shiftId: 'shift-1', reason: 'Ad-hoc shift mistake' }, context);

    expect(result.success).toBe(true);
    expect(store.events.map((e) => e.eventType)).toEqual([BusinessEvents.SHIFT_CANCELLED]);
  });
});
