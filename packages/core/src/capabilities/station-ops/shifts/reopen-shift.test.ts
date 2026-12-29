import { describe, expect, it } from 'vite-plus/test';
import {
  FixedClock,
  InMemoryEventStore,
  InProcessEventDispatcher,
  SequentialIdGenerator,
} from '../../../kernel/index.js';
import type { ExecutionContext } from '../../../kernel/index.js';
import type {
  BusinessDay,
  BusinessDayLock,
  BusinessDayRepository,
} from '../business-days/index.js';
import { ReopenShift } from './reopen-shift.js';
import type { OpenShiftLock, Shift, ShiftRepository, ShiftSummaryWriter } from './ports.js';
import type { ShiftWriteGateReader, ShiftWriteLockTarget } from './resolve-shift-write.js';
import { withRepositoryShiftWriteGate } from './__tests__/repository-shift-write-gate.js';

class ShiftRepo implements ShiftRepository {
  async listOpenByStation() {
    const open = await this.findOpenByStation();
    return open ? [open] : [];
  }
  saved: Shift | null = null;
  hasNewerShiftForDus = async () => false;

  constructor(
    readonly row: Shift,
    private readonly openShift: Shift | null = null,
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
  async findOpenByStation() {
    return this.openShift;
  }
  async addStaffAssignments() {}
  async addTerminalLinks() {}
}

class BusinessDayRepo implements BusinessDayRepository, BusinessDayLock {
  constructor(
    readonly row: BusinessDay,
    private readonly calls?: string[],
  ) {}
  async findById(id: string) {
    this.calls?.push('day-read');
    return id === this.row.id ? this.row : null;
  }
  async save() {}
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

class SummaryWriter implements ShiftSummaryWriter {
  deleted = false;
  async save() {}
  async deleteForShift() {
    this.deleted = true;
  }
}

const shift: Shift = {
  id: 'shift-1',
  organizationId: 'org-1',
  stationId: 'station-1',
  businessDayId: 'day-1',
  shiftTemplateId: 'template-1',
  status: 'CLOSED',
  openedBy: 'user-1',
  openedAt: '',
  closedBy: 'user-1',
  closedAt: '2026-09-12T09:00:00Z',
  lockedAt: null,
  openingCash: '0',
  closingCash: '100',
  createdAt: '',
  updatedAt: '',
};

const openDay: BusinessDay = {
  id: 'day-1',
  organizationId: 'org-1',
  stationId: 'station-1',
  businessDate: '2026-09-12',
  status: 'OPEN',
  openedBy: 'user-1',
  openedAt: '',
  closedBy: null,
  closedAt: null,
  createdAt: '',
  updatedAt: '',
};

const context: ExecutionContext = {
  organizationId: 'org-1',
  stationId: 'station-1',
  businessDayId: 'day-1',
  actorId: 'user-1',
  correlationId: null,
  clock: new FixedClock(new Date('2026-09-12T10:00:00Z')),
  ids: new SequentialIdGenerator('id'),
};

function dependencies(
  shifts = new ShiftRepo(shift),
  day = openDay,
  calls?: string[],
  hasTankDip = false,
) {
  const businessDays = new BusinessDayRepo(day, calls);
  const summaries = new SummaryWriter();
  return {
    deps: {
      shifts,
      businessDays,
      summaries,
      setup: {
        loadSetupSnapshot: async () => ({
          staffAssignments: [{ duId: 'du-1', userId: 'user-1', openingFloat: 0 }],
          terminalLinks: [{ terminalId: 'pos-1', duId: null }],
        }),
      },
      openShiftLocks: {
        listByStation: async (): Promise<OpenShiftLock[]> => [],
        acquire: async () => {},
      },
      stockVariances: {
        async existsForShift() {
          return hasTankDip;
        },
      } as any,
      events: new InProcessEventDispatcher({ store: new InMemoryEventStore() }),
    },
    summaries,
  };
}

describe('ReopenShift', () => {
  it('reopens a closed Shift while its Business Day is open', async () => {
    const shifts = new ShiftRepo(shift);
    const { deps, summaries } = dependencies(shifts);

    const result = await new ReopenShift(withRepositoryShiftWriteGate(deps)).execute(
      { shiftId: shift.id },
      context,
    );

    expect(result.success).toBe(true);
    expect(shifts.saved).toMatchObject({
      status: 'OPEN',
      closedAt: null,
      closedBy: null,
      closingCash: null,
    });
    expect(summaries.deleted).toBe(true);
  });

  it('rejects reopening after the parent Business Day is closed', async () => {
    const closedDay: BusinessDay = {
      ...openDay,
      status: 'CLOSED',
      closedAt: '2026-09-12T09:30:00Z',
    };
    const { deps } = dependencies(new ShiftRepo(shift), closedDay);

    const result = await new ReopenShift(withRepositoryShiftWriteGate(deps)).execute(
      { shiftId: shift.id },
      context,
    );

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe('INVARIANT_VIOLATION');
      expect(result.error.message).toContain('Business Day is closed');
    }
  });

  it('allows reopening while another Shift is open on disjoint resources', async () => {
    const otherOpenShift: Shift = {
      ...shift,
      id: 'shift-2',
      status: 'OPEN',
      closedAt: null,
      closedBy: null,
      closingCash: null,
    };
    const { deps } = dependencies(new ShiftRepo(shift, otherOpenShift));
    deps.openShiftLocks.listByStation = async () => [
      {
        resourceType: 'DU',
        resourceId: 'du-2',
        resourceName: 'DU2',
        shiftId: otherOpenShift.id,
        shiftLabel: '20260912-2',
      },
    ];

    const result = await new ReopenShift(withRepositoryShiftWriteGate(deps)).execute(
      { shiftId: shift.id },
      context,
    );

    expect(result.success).toBe(true);
  });

  it.each([
    ['DU', 'du-1'],
    ['ATTENDANT', 'user-1'],
    ['TERMINAL', 'pos-1'],
  ] as const)(
    'rejects reopening when another Shift owns its %s',
    async (resourceType, resourceId) => {
      const { deps, summaries } = dependencies();
      deps.openShiftLocks.listByStation = async () => [
        {
          resourceType,
          resourceId,
          resourceName: resourceId,
          shiftId: 'shift-2',
          shiftLabel: '20260912-2',
        },
      ];
      const result = await new ReopenShift(withRepositoryShiftWriteGate(deps)).execute(
        { shiftId: shift.id },
        context,
      );
      expect(result).toMatchObject({ success: false, error: { code: 'INVARIANT_VIOLATION' } });
      expect(summaries.deleted).toBe(false);
      expect(deps.shifts.saved).toBeNull();
    },
  );

  it('rejects reopening when a newer Shift has already used the Dispenser', async () => {
    const { deps } = dependencies();
    deps.shifts.hasNewerShiftForDus = async () => true;

    const result = await new ReopenShift(withRepositoryShiftWriteGate(deps)).execute(
      { shiftId: shift.id },
      context,
    );

    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.message).toContain('a newer shift');
  });

  it('rejects reopening when the Shift has an attributed Tank Dip', async () => {
    const { deps } = dependencies(new ShiftRepo(shift), openDay, undefined, true);

    const result = await new ReopenShift(withRepositoryShiftWriteGate(deps)).execute(
      { shiftId: shift.id },
      context,
    );

    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.message).toContain('attributed Tank Dip');
  });

  it('locks Station, Business Day, then Shift after the unlocked discovery read', async () => {
    const calls: string[] = [];
    const shifts = new ShiftRepo(shift, null, calls);
    const { deps } = dependencies(shifts, openDay, calls);

    const result = await new ReopenShift(withRepositoryShiftWriteGate(deps)).execute(
      { shiftId: shift.id },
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

  it('takes its locks through a wired ShiftWriteGateReader (#248)', async () => {
    const calls: string[] = [];
    const shifts = new ShiftRepo(shift, null, calls);
    const { deps } = dependencies(shifts, openDay, calls);
    const targets: ShiftWriteLockTarget[] = [];
    const gate: ShiftWriteGateReader = {
      async discover() {
        calls.push('gate-discover');
        return { shift, businessDay: openDay };
      },
      async lockForWrite(target) {
        calls.push('gate-lock');
        targets.push(target);
        return { shift, businessDay: openDay };
      },
      async readOpeningCash() {
        calls.push('gate-opening-cash');
        return shift.openingCash;
      },
    };

    const result = await new ReopenShift(
      withRepositoryShiftWriteGate({ ...deps, shiftWriteGate: gate }),
    ).execute({ shiftId: shift.id }, context);

    expect(result.success).toBe(true);
    expect(calls).toEqual(['gate-discover', 'gate-lock', 'gate-opening-cash']);
    expect(targets).toEqual([
      {
        organizationId: 'org-1',
        stationId: shift.stationId,
        businessDayId: shift.businessDayId,
        shiftId: shift.id,
        // The Shift is locked whatever the day's status, as before #248; the
        // closed-day refusal is ReopenShift's own check.
        writableDayStatuses: ['OPEN', 'CLOSED'],
      },
    ]);
  });

  it('returns the Opening Floats read after the gate took its locks (#248)', async () => {
    const { openingCash: _stale, ...gatedShift } = shift;
    const { deps } = dependencies();
    const result = await new ReopenShift(
      withRepositoryShiftWriteGate({
        ...deps,
        shiftWriteGate: {
          async discover() {
            return { shift: gatedShift, businessDay: openDay };
          },
          async lockForWrite() {
            return { shift: gatedShift, businessDay: openDay };
          },
          async readOpeningCash() {
            return '750.00';
          },
        },
      }),
    ).execute({ shiftId: shift.id }, context);

    expect(result.success).toBe(true);
    if (result.success) expect(result.data.openingCash).toBe('750.00');
  });

  it('reopens a legacy locked Shift while its Business Day is open', async () => {
    const locked = { ...shift, status: 'LOCKED' as const, lockedAt: '2026-09-12T09:30:00Z' };
    const shifts = new ShiftRepo(locked);
    const { deps } = dependencies(shifts);

    const result = await new ReopenShift(withRepositoryShiftWriteGate(deps)).execute(
      { shiftId: locked.id },
      context,
    );

    expect(result.success).toBe(true);
    expect(shifts.saved).toMatchObject({ status: 'OPEN', lockedAt: null });
  });

  it('reverses handover postings through its port and aborts if reversal fails', async () => {
    const calls: string[] = [];
    const okStore = new InMemoryEventStore();
    const { deps } = dependencies();
    const okResult = await new ReopenShift({
      ...withRepositoryShiftWriteGate(deps),
      events: new InProcessEventDispatcher({ store: okStore }),
      handoverPosting: {
        async reverseForShift(reopened) {
          calls.push(reopened.id);
          return { success: true, data: undefined };
        },
      },
    }).execute({ shiftId: shift.id }, context);
    expect(okResult.success).toBe(true);
    expect(calls).toEqual([shift.id]);
    expect(okStore.events).toHaveLength(1);

    const failStore = new InMemoryEventStore();
    const failing = dependencies();
    const failResult = await new ReopenShift({
      ...withRepositoryShiftWriteGate(failing.deps),
      events: new InProcessEventDispatcher({ store: failStore }),
      handoverPosting: {
        async reverseForShift() {
          return {
            success: false,
            error: { code: 'INVARIANT_VIOLATION', message: 'Cannot void posted expense' },
          };
        },
      },
    }).execute({ shiftId: shift.id }, context);
    expect(failResult).toMatchObject({
      success: false,
      error: { code: 'INVARIANT_VIOLATION', message: 'Cannot void posted expense' },
    });
    expect(failStore.events).toHaveLength(0);
  });
});
