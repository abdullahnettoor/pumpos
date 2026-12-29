import { describe, expect, it } from 'vite-plus/test';
import {
  BusinessEvents,
  FixedClock,
  InMemoryEventStore,
  InProcessEventDispatcher,
  SequentialIdGenerator,
} from '../../../kernel/index.js';
import type { ExecutionContext } from '../../../kernel/index.js';
import type { Role } from '@pump/shared';
import type { BusinessDay } from '../business-days/index.js';
import type { OpenShiftLock, OpenShiftLockRepository } from './ports.js';
import type {
  GatedShift,
  ShiftWriteGateReader,
  ShiftWriteGateRows,
  ShiftWriteLockTarget,
} from './resolve-shift-write.js';
import {
  UpdateOpenShiftSetup,
  type OpenShiftSetupRepository,
  type UpdateOpenShiftSetupCommand,
  type ReattributionCounts,
  type ShiftSetupHandoverUpdate,
  type ShiftSetupReattribution,
  type ShiftSetupSnapshot,
} from './update-open-shift-setup.js';

const NOW = new Date('2026-08-22T09:00:00.000Z');
const emptyLocks: Pick<OpenShiftLockRepository, 'listByStation' | 'replaceForShift'> = {
  listByStation: async () => [],
  replaceForShift: async () => {},
};

function makeDay(overrides: Partial<BusinessDay> = {}): BusinessDay {
  return {
    id: 'bd-1',
    organizationId: 'org-1',
    stationId: 'st-1',
    businessDate: '2026-08-22',
    status: 'OPEN',
    openedBy: 'owner-1',
    openedAt: '2026-08-22T06:00:00.000Z',
    closedBy: null,
    closedAt: null,
    createdAt: '2026-08-22T06:00:00.000Z',
    updatedAt: '2026-08-22T06:00:00.000Z',
    ...overrides,
  };
}

function makeShift(overrides: Partial<GatedShift> = {}): GatedShift {
  return {
    id: 'sh-1',
    organizationId: 'org-1',
    stationId: 'st-1',
    businessDayId: 'bd-1',
    shiftTemplateId: 'tpl-1',
    status: 'OPEN',
    openedBy: 'owner-1',
    openedAt: '2026-08-22T06:00:00.000Z',
    closedBy: null,
    closedAt: null,
    lockedAt: null,
    closingCash: null,
    createdAt: '2026-08-22T06:00:00.000Z',
    updatedAt: '2026-08-22T06:00:00.000Z',
    ...overrides,
  };
}

function makeCtx(
  role: Role = 'Manager',
  permissions?: ReadonlySet<string>,
  overrides: Partial<ExecutionContext> = {},
): ExecutionContext {
  return {
    organizationId: 'org-1',
    stationId: 'st-1',
    businessDayId: 'bd-1',
    actorId: 'actor-1',
    correlationId: 'corr-1',
    actorSnapshot: {
      kind: 'tenant_user',
      displayName: `${role} User`,
      role,
      subjectId: 'actor-1',
    },
    ...(permissions ? { permissions } : {}),
    clock: new FixedClock(NOW),
    ids: new SequentialIdGenerator('ev'),
    ...overrides,
  };
}

class FakeGate implements ShiftWriteGateReader {
  readonly calls: string[] = [];
  constructor(
    private readonly shift: GatedShift | null,
    private readonly businessDay: BusinessDay | null,
  ) {}

  async discover(_shiftId: string): Promise<ShiftWriteGateRows> {
    this.calls.push('discover');
    return { shift: this.shift, businessDay: this.businessDay };
  }

  async lockForWrite(target: ShiftWriteLockTarget): Promise<ShiftWriteGateRows> {
    this.calls.push(`lockForWrite:${target.writableDayStatuses.join(',')}`);
    if (this.businessDay && !target.writableDayStatuses.includes(this.businessDay.status)) {
      return { shift: null, businessDay: this.businessDay };
    }
    return { shift: this.shift, businessDay: this.businessDay };
  }

  async readOpeningCash(): Promise<string> {
    return '0';
  }
}

class FakeReferences {
  constructor(
    private readonly refs: { terminals?: string[]; dispensers?: string[] } = {
      terminals: ['term-1', 'term-2'],
      dispensers: ['du-1', 'du-2'],
    },
  ) {}

  async exists(
    organizationId: string,
    kind: string,
    id: string,
    scope?: { stationId?: string },
  ): Promise<boolean> {
    if (organizationId !== 'org-1') return false;
    if (scope?.stationId && scope.stationId !== 'st-1') return false;
    if (kind === 'Payment Terminal') return (this.refs.terminals ?? []).includes(id);
    if (kind === 'Dispenser') return (this.refs.dispensers ?? []).includes(id);
    return true;
  }
}

class FakeSetupRepo implements OpenShiftSetupRepository {
  replacedAssignments: Array<{ userId: string; duId: string; openingFloat: string }> | null = null;
  replacedTerminals: Array<{ terminalId: string; duId: string | null }> | null = null;
  handoverUpdates: ShiftSetupHandoverUpdate[] = [];
  reattributionMoves: ShiftSetupReattribution[] = [];
  deletedReadingDus: string[][] = [];

  constructor(
    private readonly snapshot: ShiftSetupSnapshot,
    private readonly reattributeResult?: ReattributionCounts,
  ) {}

  async loadSnapshot(): Promise<ShiftSetupSnapshot> {
    return this.snapshot;
  }

  async replaceStaffAssignments(
    _orgId: string,
    _shiftId: string,
    assignments: Array<{ userId: string; duId: string; openingFloat: string }>,
  ): Promise<void> {
    this.replacedAssignments = assignments;
  }

  async replaceTerminalLinks(
    _orgId: string,
    _shiftId: string,
    links: Array<{ terminalId: string; duId: string | null }>,
  ): Promise<void> {
    this.replacedTerminals = links;
  }

  async updateHandoverReconciliations(
    _orgId: string,
    _stationId: string,
    updates: ShiftSetupHandoverUpdate[],
  ): Promise<void> {
    this.handoverUpdates.push(...updates);
  }

  async reattributeRecords(
    _orgId: string,
    _stationId: string,
    _shiftId: string,
    moves: ShiftSetupReattribution[],
  ): Promise<ReattributionCounts> {
    this.reattributionMoves.push(...moves);
    if (this.reattributeResult) return this.reattributeResult;
    let handovers = 0;
    let sales = 0;
    let customerTransactions = 0;
    for (const m of moves) {
      handovers += this.snapshot.handovers.filter(
        (h) => h.duId === m.duId && h.attendantId === m.fromUserId,
      ).length;
      customerTransactions +=
        this.snapshot.customerTxnCountsByUserDu.get(`${m.fromUserId}::${m.duId}`) ?? 0;
      if (m.reattributeSales) {
        sales += this.snapshot.salesCountsByAttendant.get(m.fromUserId) ?? 0;
      }
    }
    return { handovers, sales, customerTransactions };
  }

  async deleteUntouchedNozzleReadingsForDus(
    _orgId: string,
    _stationId: string,
    _shiftId: string,
    duIds: string[],
  ): Promise<void> {
    this.deletedReadingDus.push(duIds);
  }
}

function zeroStateSnapshot(overrides: Partial<ShiftSetupSnapshot> = {}): ShiftSetupSnapshot {
  return {
    activity: {
      handovers: 0,
      sales: 0,
      customerTransactions: 0,
      ledgerEntries: 0,
      stockMovements: 0,
    },
    staffAssignments: [
      {
        id: 'sa-1',
        userId: 'u-1',
        duId: 'du-1',
        openingFloat: 2000,
        duCode: 'DU1',
        duName: 'Pump 1',
      },
      {
        id: 'sa-2',
        userId: 'u-2',
        duId: 'du-2',
        openingFloat: 1000,
        duCode: 'DU2',
        duName: 'Pump 2',
      },
    ],
    terminalLinks: [{ id: 'tl-1', terminalId: 'term-1', duId: 'du-1' }],
    handovers: [],
    nonZeroTerminalEntries: [],
    salesCountsByAttendant: new Map(),
    customerTxnCountsByUserDu: new Map(),
    customerTxnDuIds: new Set(),
    dirtyNozzleReadingDuIds: new Set(),
    ...overrides,
  };
}

function defaultNozzleDeps() {
  return {
    nozzles: {
      findById: async () => null,
      save: async () => {},
      deleteById: async () => true,
      listByStation: async () => [],
    },
    nozzleReadings: {
      lastClosingByNozzleIds: async () => new Map<string, number>(),
      saveMany: async () => {},
      listByShift: async () => [],
      updateClosingMany: async () => {},
    },
    fuelPrices: {
      save: async () => {},
      listByStation: async () => [],
    },
    fuels: {
      findNames: async () => new Map<string, string>(),
    },
  };
}

function buildUseCase(
  opts: {
    shift?: GatedShift | null;
    businessDay?: BusinessDay | null;
    snapshot?: ShiftSetupSnapshot;
    inServiceDuIds?: string[];
    assignableUserIds?: string[];
    refs?: { terminals?: string[]; dispensers?: string[] };
    locks?: OpenShiftLock[];
  } = {},
) {
  const gate = new FakeGate(
    opts.shift === undefined ? makeShift() : opts.shift,
    opts.businessDay === undefined ? makeDay() : opts.businessDay,
  );
  const setup = new FakeSetupRepo(opts.snapshot ?? zeroStateSnapshot());
  const store = new InMemoryEventStore();
  const events = new InProcessEventDispatcher({ store });
  const useCase = new UpdateOpenShiftSetup({
    references: new FakeReferences(opts.refs),
    shiftWriteGate: gate,
    setup,
    openShiftLocks: { ...emptyLocks, listByStation: async () => opts.locks ?? [] },
    dispensers: {
      listInServiceIds: async () => opts.inServiceDuIds ?? ['du-1', 'du-2'],
    },
    staff: {
      findAssignableUserIds: async (_orgId, _stationId, userIds) => {
        const allowed = opts.assignableUserIds ?? ['u-1', 'u-2', 'u-3'];
        return new Set(userIds.filter((id) => allowed.includes(id)));
      },
    },
    ...defaultNozzleDeps(),
    events,
  });
  return { useCase, gate, setup, store };
}

describe('UpdateOpenShiftSetup', () => {
  it.each([
    ['DU', 'du-2', { staffAssignments: [{ duId: 'du-2', userId: 'u-1', openingFloat: 0 }] }],
    ['ATTENDANT', 'u-2', { staffAssignments: [{ duId: 'du-1', userId: 'u-2', openingFloat: 0 }] }],
    ['TERMINAL', 't-1', { terminalLinks: [{ terminalId: 't-1' }] }],
  ] satisfies [
    OpenShiftLock['resourceType'],
    string,
    Omit<UpdateOpenShiftSetupCommand, 'shiftId'>,
  ][])(
    'rejects a claim on a %s owned by another open Shift',
    async (resourceType, resourceId, edit) => {
      const lock = {
        resourceType,
        resourceId,
        shiftId: 'sh-other',
        shiftLabel: '20260822-2',
        resourceName: resourceId,
      };
      const { useCase, store } = buildUseCase({
        locks: [lock],
        refs: { terminals: ['t-1'] },
      });
      const result = await useCase.execute({ shiftId: 'sh-1', ...edit }, makeCtx('Owner'));
      expect(result).toMatchObject({
        success: false,
        error: { code: 'CONFLICT', details: { conflicts: [lock] } },
      });
      expect(store.events).toEqual([]);
    },
  );
  it('rejects edits to a non-OPEN shift', async () => {
    const { useCase } = buildUseCase({ shift: makeShift({ status: 'CLOSED' }) });
    const res = await useCase.execute(
      {
        shiftId: 'sh-1',
        staffAssignments: [
          { duId: 'du-1', userId: 'u-1', openingFloat: 2000 },
          { duId: 'du-2', userId: 'u-2', openingFloat: 1000 },
        ],
      },
      makeCtx('Owner'),
    );
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error.code).toBe('INVARIANT_VIOLATION');
  });

  it('allows Staff to edit a zero-state shift without a reason and emits SHIFT_SETUP_UPDATED', async () => {
    const { useCase, gate, setup, store } = buildUseCase();
    const res = await useCase.execute(
      {
        shiftId: 'sh-1',
        staffAssignments: [
          { duId: 'du-1', userId: 'u-1', openingFloat: 3000 },
          { duId: 'du-2', userId: 'u-2', openingFloat: 1000 },
        ],
      },
      makeCtx('Staff'),
    );

    expect(res.success).toBe(true);
    expect(gate.calls).toEqual(['discover', 'lockForWrite:OPEN']);
    expect(setup.replacedAssignments).toEqual([
      { duId: 'du-1', userId: 'u-1', openingFloat: '3000' },
      { duId: 'du-2', userId: 'u-2', openingFloat: '1000' },
    ]);
    expect(store.events).toHaveLength(1);
    expect(store.events[0]?.eventType).toBe(BusinessEvents.SHIFT_SETUP_UPDATED);
    expect(store.events[0]?.payload).toEqual({
      shiftId: 'sh-1',
      before: {
        staffAssignments: [
          { duId: 'du-1', userId: 'u-1', openingFloat: 2000 },
          { duId: 'du-2', userId: 'u-2', openingFloat: 1000 },
        ],
        terminalLinks: [{ terminalId: 'term-1', duId: 'du-1' }],
      },
      after: {
        staffAssignments: [
          { duId: 'du-1', userId: 'u-1', openingFloat: 3000 },
          { duId: 'du-2', userId: 'u-2', openingFloat: 1000 },
        ],
        terminalLinks: [{ terminalId: 'term-1', duId: 'du-1' }],
      },
      reason: null,
      isZeroState: true,
      reattributedCounts: { handovers: 0, sales: 0, customerTransactions: 0 },
      activatedDuIds: [],
      deactivatedDuIds: [],
    });
  });

  it('rejects Staff on an active shift (requires shifts.editActive)', async () => {
    const { useCase, setup } = buildUseCase({
      snapshot: zeroStateSnapshot({
        activity: {
          handovers: 0,
          sales: 1,
          customerTransactions: 0,
          ledgerEntries: 0,
          stockMovements: 0,
        },
      }),
    });
    const res = await useCase.execute(
      {
        shiftId: 'sh-1',
        reason: 'Fixed typo',
        staffAssignments: [
          { duId: 'du-1', userId: 'u-1', openingFloat: 3000 },
          { duId: 'du-2', userId: 'u-2', openingFloat: 1000 },
        ],
      },
      makeCtx('Staff'),
    );
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error.code).toBe('FORBIDDEN');
    expect(setup.replacedAssignments).toBeNull();
  });

  it('allows Staff with delegated shifts.editActive on an active shift', async () => {
    const { useCase } = buildUseCase({
      snapshot: zeroStateSnapshot({
        activity: {
          handovers: 0,
          sales: 1,
          customerTransactions: 0,
          ledgerEntries: 0,
          stockMovements: 0,
        },
      }),
    });
    const res = await useCase.execute(
      {
        shiftId: 'sh-1',
        reason: 'Delegated fix',
        staffAssignments: [
          { duId: 'du-1', userId: 'u-1', openingFloat: 3000 },
          { duId: 'du-2', userId: 'u-2', openingFloat: 1000 },
        ],
      },
      makeCtx('Staff', new Set(['pages.shifts', 'shifts.open', 'shifts.editActive'])),
    );
    expect(res.success).toBe(true);
  });

  it('requires a non-empty reason when editing an active shift', async () => {
    const { useCase, setup } = buildUseCase({
      snapshot: zeroStateSnapshot({
        activity: {
          handovers: 0,
          sales: 0,
          customerTransactions: 1,
          ledgerEntries: 0,
          stockMovements: 0,
        },
      }),
    });
    const res = await useCase.execute(
      {
        shiftId: 'sh-1',
        reason: '   ',
        staffAssignments: [
          { duId: 'du-1', userId: 'u-1', openingFloat: 2500 },
          { duId: 'du-2', userId: 'u-2', openingFloat: 1000 },
        ],
      },
      makeCtx('Manager'),
    );
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error.code).toBe('VALIDATION_ERROR');
    expect(setup.replacedAssignments).toBeNull();
  });

  it('deducts drawer spending and metered fuel own use when correcting a handed-over DU float', async () => {
    const { useCase, setup } = buildUseCase({
      snapshot: zeroStateSnapshot({
        activity: {
          handovers: 1,
          sales: 0,
          customerTransactions: 0,
          ledgerEntries: 0,
          stockMovements: 0,
        },
        staffAssignments: [
          {
            id: 'sa-1',
            userId: 'u-1',
            duId: 'du-1',
            openingFloat: 20000,
            duCode: 'DU1',
            duName: 'Pump 1',
          },
          {
            id: 'sa-2',
            userId: 'u-2',
            duId: 'du-2',
            openingFloat: 1000,
            duCode: 'DU2',
            duName: 'Pump 2',
          },
        ],
        handovers: [
          {
            id: 'ho-1',
            attendantId: 'u-1',
            duId: 'du-1',
            openingFloat: 20000,
            expectedSales: 10000,
            cardHandedOver: 2000,
            upiHandedOver: 1000,
            creditHandedOver: 500,
            cashDrops: 500,
            drawerExpenseTotal: 50,
            fuelOwnUseTotal: 200,
            cashHandedOver: 8350,
            expectedCash: 26350,
            varianceAmount: -18000,
            omcCardSales: 400,
            creditSales: 500,
            merchandiseCash: 1000,
          },
        ],
      }),
    });

    const res = await useCase.execute(
      {
        shiftId: 'sh-1',
        reason: 'Float typo 20000 -> 2000',
        staffAssignments: [
          { duId: 'du-1', userId: 'u-1', openingFloat: 2000 },
          { duId: 'du-2', userId: 'u-2', openingFloat: 1000 },
        ],
      },
      makeCtx('Manager'),
    );

    expect(res.success).toBe(true);
    // expectedTotal = 10000 + 1000 = 11000
    // nonCash = 2000 + 1000 + 500 + 400 = 3900
    // expectedCash = 2000 + 11000 - 3900 - 500 - 50 - 200 = 8350
    expect(setup.handoverUpdates).toEqual([
      {
        id: 'ho-1',
        openingFloat: '2000',
        expectedCash: '8350',
        varianceAmount: '0',
      },
    ]);
  });

  it('rejects negative openingFloat', async () => {
    const { useCase } = buildUseCase();
    const res = await useCase.execute(
      {
        shiftId: 'sh-1',
        staffAssignments: [
          { duId: 'du-1', userId: 'u-1', openingFloat: -100 },
          { duId: 'du-2', userId: 'u-2', openingFloat: 1000 },
        ],
      },
      makeCtx('Owner'),
    );
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error.code).toBe('VALIDATION_ERROR');
  });

  it('allows adding a terminal and moving a terminal between a DU and shared when no non-zero entries exist', async () => {
    const { useCase, setup } = buildUseCase({
      snapshot: zeroStateSnapshot({
        nonZeroTerminalEntries: [],
      }),
    });
    const res = await useCase.execute(
      {
        shiftId: 'sh-1',
        terminalLinks: [
          { terminalId: 'term-1', duId: null },
          { terminalId: 'term-2', duId: 'du-2' },
        ],
      },
      makeCtx('Staff'),
    );
    expect(res.success).toBe(true);
    expect(setup.replacedTerminals).toEqual([
      { terminalId: 'term-1', duId: null },
      { terminalId: 'term-2', duId: 'du-2' },
    ]);
  });

  it('refuses detaching or moving a terminal with non-zero handover card/UPI entries', async () => {
    const { useCase, setup } = buildUseCase({
      snapshot: zeroStateSnapshot({
        activity: {
          handovers: 1,
          sales: 0,
          customerTransactions: 0,
          ledgerEntries: 0,
          stockMovements: 0,
        },
        nonZeroTerminalEntries: [
          { terminalId: 'term-1', duId: 'du-1', cardAmount: 1500, upiAmount: 0 },
        ],
      }),
    });

    const moveRes = await useCase.execute(
      {
        shiftId: 'sh-1',
        reason: 'Wrong machine',
        terminalLinks: [{ terminalId: 'term-1', duId: 'du-2' }],
      },
      makeCtx('Manager'),
    );
    expect(moveRes.success).toBe(false);
    if (!moveRes.success) {
      expect(moveRes.error.code).toBe('CONFLICT');
      expect(moveRes.error.message).toMatch(/clear/i);
    }
    expect(setup.replacedTerminals).toBeNull();

    const detachRes = await useCase.execute(
      {
        shiftId: 'sh-1',
        reason: 'Remove machine',
        terminalLinks: [],
      },
      makeCtx('Manager'),
    );
    expect(detachRes.success).toBe(false);
    if (!detachRes.success) expect(detachRes.error.code).toBe('CONFLICT');
    expect(setup.replacedTerminals).toBeNull();
  });

  it('refuses moving a shared terminal when a DU has non-zero handover entries on it', async () => {
    const { useCase, setup } = buildUseCase({
      snapshot: zeroStateSnapshot({
        activity: {
          handovers: 1,
          sales: 0,
          customerTransactions: 0,
          ledgerEntries: 0,
          stockMovements: 0,
        },
        terminalLinks: [{ id: 'tl-1', terminalId: 'term-1', duId: null }],
        nonZeroTerminalEntries: [
          { terminalId: 'term-1', duId: 'du-1', cardAmount: 0, upiAmount: 500 },
        ],
      }),
    });
    const res = await useCase.execute(
      {
        shiftId: 'sh-1',
        reason: 'Assign to DU2',
        terminalLinks: [{ terminalId: 'term-1', duId: 'du-2' }],
      },
      makeCtx('Manager'),
    );
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error.code).toBe('CONFLICT');
    expect(setup.replacedTerminals).toBeNull();
  });

  it('swaps attendant directly when the DU has no existing records', async () => {
    const { useCase, setup } = buildUseCase();
    const res = await useCase.execute(
      {
        shiftId: 'sh-1',
        staffAssignments: [
          { duId: 'du-1', userId: 'u-3', openingFloat: 2000 },
          { duId: 'du-2', userId: 'u-2', openingFloat: 1000 },
        ],
      },
      makeCtx('Staff'),
    );
    expect(res.success).toBe(true);
    expect(setup.reattributionMoves).toEqual([]);
    expect(setup.replacedAssignments).toEqual([
      { duId: 'du-1', userId: 'u-3', openingFloat: '2000' },
      { duId: 'du-2', userId: 'u-2', openingFloat: '1000' },
    ]);
  });

  it('requires explicit reattributeRecords: true when attendant records exist, returning exact counts', async () => {
    const snapshot = zeroStateSnapshot({
      activity: {
        handovers: 1,
        sales: 2,
        customerTransactions: 3,
        ledgerEntries: 0,
        stockMovements: 0,
      },
      handovers: [
        {
          id: 'ho-1',
          attendantId: 'u-1',
          duId: 'du-1',
          openingFloat: 2000,
          expectedSales: 5000,
          cardHandedOver: 0,
          upiHandedOver: 0,
          creditHandedOver: 0,
          cashDrops: 0,
          cashHandedOver: 7000,
          expectedCash: 7000,
          varianceAmount: 0,
          omcCardSales: 0,
          creditSales: 0,
          merchandiseCash: 0,
        },
      ],
      salesCountsByAttendant: new Map([['u-1', 2]]),
      customerTxnCountsByUserDu: new Map([['u-1::du-1', 3]]),
    });

    const { useCase, setup, store } = buildUseCase({ snapshot });
    const refused = await useCase.execute(
      {
        shiftId: 'sh-1',
        reason: 'Wrong attendant selected at open',
        staffAssignments: [
          { duId: 'du-1', userId: 'u-3', openingFloat: 2000 },
          { duId: 'du-2', userId: 'u-2', openingFloat: 1000 },
        ],
      },
      makeCtx('Manager'),
    );
    expect(refused.success).toBe(false);
    if (!refused.success) {
      expect(refused.error.code).toBe('CONFLICT');
      expect(refused.error.details?.counts).toEqual({
        handovers: 1,
        sales: 2,
        customerTransactions: 3,
      });
    }
    expect(setup.reattributionMoves).toEqual([]);

    const confirmed = await useCase.execute(
      {
        shiftId: 'sh-1',
        reason: 'Wrong attendant selected at open',
        reattributeRecords: true,
        staffAssignments: [
          { duId: 'du-1', userId: 'u-3', openingFloat: 2000 },
          { duId: 'du-2', userId: 'u-2', openingFloat: 1000 },
        ],
      },
      makeCtx('Manager'),
    );
    expect(confirmed.success).toBe(true);
    expect(setup.reattributionMoves).toEqual([
      { duId: 'du-1', fromUserId: 'u-1', toUserId: 'u-3', reattributeSales: true },
    ]);
    expect(store.events).toHaveLength(1);
    expect(store.events[0]?.payload).toMatchObject({
      shiftId: 'sh-1',
      reason: 'Wrong attendant selected at open',
      isZeroState: false,
      reattributedCounts: { handovers: 1, sales: 2, customerTransactions: 3 },
    });
  });

  it('validates that at least one in-service DU remains active and every assigned user is assignable', async () => {
    const { useCase } = buildUseCase({ assignableUserIds: ['u-1', 'u-2'] });

    const noDus = await useCase.execute(
      {
        shiftId: 'sh-1',
        staffAssignments: [],
      },
      makeCtx('Owner'),
    );
    expect(noDus.success).toBe(false);
    if (!noDus.success) expect(noDus.error.code).toBe('VALIDATION_ERROR');

    const badUser = await useCase.execute(
      {
        shiftId: 'sh-1',
        staffAssignments: [
          { duId: 'du-1', userId: 'inactive-user', openingFloat: 2000 },
          { duId: 'du-2', userId: 'u-2', openingFloat: 1000 },
        ],
      },
      makeCtx('Owner'),
    );
    expect(badUser.success).toBe(false);
    if (!badUser.success) expect(badUser.error.code).toBe('VALIDATION_ERROR');
  });

  it('validates terminal and dispenser tenant ownership', async () => {
    const { useCase } = buildUseCase({
      refs: { terminals: ['term-1'], dispensers: ['du-1', 'du-2'] },
    });
    const res = await useCase.execute(
      {
        shiftId: 'sh-1',
        terminalLinks: [{ terminalId: 'foreign-term', duId: 'du-1' }],
      },
      makeCtx('Owner'),
    );
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error.code).toBe('NOT_FOUND');
  });

  it('rejects a terminal linked to an in-service Dispenser outside the Shift', async () => {
    const snapshot = zeroStateSnapshot();
    const { useCase, setup, store } = buildUseCase({
      snapshot: { ...snapshot, staffAssignments: snapshot.staffAssignments.slice(0, 1) },
      refs: { terminals: ['term-1'], dispensers: ['du-1', 'du-2'] },
    });

    const result = await useCase.execute(
      { shiftId: 'sh-1', terminalLinks: [{ terminalId: 'term-1', duId: 'du-2' }] },
      makeCtx('Owner'),
    );

    expect(result).toMatchObject({
      success: false,
      error: { code: 'VALIDATION_ERROR', details: { terminalId: 'term-1', duId: 'du-2' } },
    });
    expect(setup.replacedTerminals).toBeNull();
    expect(store.events).toEqual([]);
  });

  it('requires at least one of staffAssignments or terminalLinks', async () => {
    const { useCase } = buildUseCase();
    const res = await useCase.execute({ shiftId: 'sh-1' }, makeCtx('Owner'));
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects edits when the parent business day is CLOSED', async () => {
    const { useCase, setup } = buildUseCase({ businessDay: makeDay({ status: 'CLOSED' }) });
    const res = await useCase.execute(
      {
        shiftId: 'sh-1',
        staffAssignments: [
          { duId: 'du-1', userId: 'u-1', openingFloat: 3000 },
          { duId: 'du-2', userId: 'u-2', openingFloat: 1000 },
        ],
      },
      makeCtx('Owner'),
    );
    expect(res.success).toBe(false);
    if (!res.success) expect(res.error.code).toBe('INVARIANT_VIOLATION');
    expect(setup.replacedAssignments).toBeNull();
  });

  it('treats ledger_entries and stock_movements as active (not zero-state)', async () => {
    for (const key of ['ledgerEntries', 'stockMovements'] as const) {
      const { useCase } = buildUseCase({
        snapshot: zeroStateSnapshot({
          activity: {
            handovers: 0,
            sales: 0,
            customerTransactions: 0,
            ledgerEntries: 0,
            stockMovements: 0,
            [key]: 1,
          },
        }),
      });
      const res = await useCase.execute(
        {
          shiftId: 'sh-1',
          reason: 'Fix float',
          staffAssignments: [
            { duId: 'du-1', userId: 'u-1', openingFloat: 3000 },
            { duId: 'du-2', userId: 'u-2', openingFloat: 1000 },
          ],
        },
        makeCtx('Staff'),
      );
      expect(res.success).toBe(false);
      if (!res.success) expect(res.error.code).toBe('FORBIDDEN');
    }
  });

  it('re-attributes sales only on the attendant productCashDrawer when they hold multiple DUs', async () => {
    const snapshot = zeroStateSnapshot({
      activity: {
        handovers: 0,
        sales: 2,
        customerTransactions: 0,
        ledgerEntries: 0,
        stockMovements: 0,
      },
      staffAssignments: [
        {
          id: 'sa-1',
          userId: 'u-1',
          duId: 'du-1',
          openingFloat: 1000,
          duCode: 'DU1',
          duName: 'Pump 1',
        },
        {
          id: 'sa-2',
          userId: 'u-1',
          duId: 'du-2',
          openingFloat: 1000,
          duCode: 'DU2',
          duName: 'Pump 2',
        },
      ],
      salesCountsByAttendant: new Map([['u-1', 2]]),
    });

    const { useCase, setup } = buildUseCase({ snapshot });
    // Swapping DU2 (not productCashDrawer) does not touch sales.
    const swapSecond = await useCase.execute(
      {
        shiftId: 'sh-1',
        reason: 'Move DU2 to u-2',
        staffAssignments: [
          { duId: 'du-1', userId: 'u-1', openingFloat: 1000 },
          { duId: 'du-2', userId: 'u-2', openingFloat: 1000 },
        ],
      },
      makeCtx('Manager'),
    );
    expect(swapSecond.success).toBe(true);
    expect(setup.reattributionMoves).toEqual([]);

    // Swapping DU1 (productCashDrawer) requires reattributeRecords confirmation.
    const swapFirst = await useCase.execute(
      {
        shiftId: 'sh-1',
        reason: 'Move DU1 to u-3',
        staffAssignments: [
          { duId: 'du-1', userId: 'u-3', openingFloat: 1000 },
          { duId: 'du-2', userId: 'u-1', openingFloat: 1000 },
        ],
      },
      makeCtx('Manager'),
    );
    expect(swapFirst.success).toBe(false);
    if (!swapFirst.success) {
      expect(swapFirst.error.code).toBe('CONFLICT');
      expect(swapFirst.error.details?.counts).toEqual({
        handovers: 0,
        sales: 2,
        customerTransactions: 0,
      });
    }
  });

  describe('mid-shift DU activation & deactivation (#848)', () => {
    it('activates a skipped DU mid-shift, seeding its nozzle readings from last closing', async () => {
      const savedReadings: any[] = [];
      const gate = new FakeGate(makeShift(), makeDay());
      const setup = new FakeSetupRepo(
        zeroStateSnapshot({
          staffAssignments: [
            {
              id: 'sa-1',
              userId: 'u-1',
              duId: 'du-1',
              openingFloat: 2000,
              duCode: 'DU1',
              duName: 'Pump 1',
            },
          ],
          terminalLinks: [],
        }),
      );
      const store = new InMemoryEventStore();
      const events = new InProcessEventDispatcher({ store });
      const useCase = new UpdateOpenShiftSetup({
        openShiftLocks: emptyLocks,
        references: new FakeReferences(),
        shiftWriteGate: gate,
        setup,
        dispensers: { listInServiceIds: async () => ['du-1', 'du-2'] },
        staff: {
          findAssignableUserIds: async (_org, _st, ids) => new Set(ids),
        },
        nozzles: {
          findById: async () => null,
          save: async () => {},
          deleteById: async () => true,
          listByStation: async () => [
            {
              id: 'n-1',
              organizationId: 'org-1',
              stationId: 'st-1',
              duId: 'du-1',
              tankId: 'tk-1',
              productId: 'pet',
              name: 'N1',
              currentReading: '100',
              createdAt: '',
              updatedAt: '',
            },
            {
              id: 'n-2',
              organizationId: 'org-1',
              stationId: 'st-1',
              duId: 'du-2',
              tankId: 'tk-2',
              productId: 'dsl',
              name: 'N2',
              currentReading: '500',
              createdAt: '',
              updatedAt: '',
            },
          ],
        },
        nozzleReadings: {
          lastClosingByNozzleIds: async () => new Map([['n-2', 640]]),
          saveMany: async (rows) => {
            savedReadings.push(...rows);
          },
          listByShift: async () => [],
          updateClosingMany: async () => {},
        },
        fuelPrices: {
          save: async () => {},
          listByStation: async () => [
            {
              id: 'p-dsl',
              organizationId: 'org-1',
              stationId: 'st-1',
              productId: 'dsl',
              price: '90.5',
              effectiveFrom: '2026-08-01',
              createdAt: '2026-08-01',
            },
          ],
        },
        fuels: {
          findNames: async () => new Map([['dsl', 'Diesel']]),
        },
        events,
      });

      const res = await useCase.execute(
        {
          shiftId: 'sh-1',
          staffAssignments: [
            { duId: 'du-1', userId: 'u-1', openingFloat: 2000 },
            { duId: 'du-2', userId: 'u-2', openingFloat: 500 },
          ],
        },
        makeCtx('Manager'),
      );

      expect(res.success).toBe(true);
      expect(savedReadings).toHaveLength(1);
      expect(savedReadings[0]).toMatchObject({
        shiftId: 'sh-1',
        nozzleId: 'n-2',
        openingReading: '640',
        closingReading: '640',
        unitPrice: '90.5',
      });
      const ev = store.events.find((e) => e.eventType === BusinessEvents.SHIFT_SETUP_UPDATED);
      expect(ev?.payload).toMatchObject({ activatedDuIds: ['du-2'], deactivatedDuIds: [] });
    });

    it('deactivates an untouched DU mid-shift and deletes its untouched readings', async () => {
      const setup = new FakeSetupRepo(zeroStateSnapshot({ terminalLinks: [] }));
      const store = new InMemoryEventStore();
      const events = new InProcessEventDispatcher({ store });
      const useCase = new UpdateOpenShiftSetup({
        openShiftLocks: emptyLocks,
        references: new FakeReferences(),
        shiftWriteGate: new FakeGate(makeShift(), makeDay()),
        setup,
        dispensers: { listInServiceIds: async () => ['du-1', 'du-2'] },
        staff: { findAssignableUserIds: async (_org, _st, ids) => new Set(ids) },
        ...defaultNozzleDeps(),
        events,
      });

      const res = await useCase.execute(
        {
          shiftId: 'sh-1',
          staffAssignments: [{ duId: 'du-1', userId: 'u-1', openingFloat: 2000 }],
        },
        makeCtx('Manager'),
      );

      expect(res.success).toBe(true);
      expect(setup.deletedReadingDus).toEqual([['du-2']]);
      expect(setup.replacedAssignments).toEqual([
        { userId: 'u-1', duId: 'du-1', openingFloat: '2000' },
      ]);
      const ev = store.events.find((e) => e.eventType === BusinessEvents.SHIFT_SETUP_UPDATED);
      expect(ev?.payload).toMatchObject({ activatedDuIds: [], deactivatedDuIds: ['du-2'] });
    });

    it('refuses to deactivate the last remaining active DU', async () => {
      const { useCase } = buildUseCase();
      const res = await useCase.execute(
        {
          shiftId: 'sh-1',
          staffAssignments: [],
        },
        makeCtx('Manager'),
      );
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.code).toBe('VALIDATION_ERROR');
        expect(res.error.message).toMatch(/at least one dispenser/i);
      }
    });

    it('refuses to deactivate a DU with dirty nozzle readings or recorded activity', async () => {
      const snapshot = zeroStateSnapshot({
        activity: {
          handovers: 0,
          sales: 0,
          customerTransactions: 0,
          ledgerEntries: 0,
          stockMovements: 0,
        },
        terminalLinks: [],
        dirtyNozzleReadingDuIds: new Set(['du-2']),
      });
      const { useCase } = buildUseCase({ snapshot });
      const res = await useCase.execute(
        {
          shiftId: 'sh-1',
          staffAssignments: [{ duId: 'du-1', userId: 'u-1', openingFloat: 2000 }],
        },
        makeCtx('Manager'),
      );
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.code).toBe('CONFLICT');
        expect(res.error.message).toMatch(/nozzle readings/i);
      }
    });

    it('refuses to deactivate a DU with customer_transactions even when attendant_id is null', async () => {
      const snapshot = zeroStateSnapshot({
        terminalLinks: [],
        customerTxnCountsByUserDu: new Map(),
        customerTxnDuIds: new Set(['du-2']),
      });
      const { useCase } = buildUseCase({ snapshot });
      const res = await useCase.execute(
        {
          shiftId: 'sh-1',
          staffAssignments: [{ duId: 'du-1', userId: 'u-1', openingFloat: 2000 }],
        },
        makeCtx('Manager'),
      );
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.code).toBe('CONFLICT');
        expect(res.error.message).toMatch(/credit\/OMC sales/i);
      }
    });
  });
});
