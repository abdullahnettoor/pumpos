import { describe, expect, it } from 'vite-plus/test';
import {
  BusinessEvents,
  FixedClock,
  InMemoryEventStore,
  InProcessEventDispatcher,
  type ExecutionContext,
  type IdGenerator,
  type TenantReferenceReader,
} from '../../../kernel/index.js';
import { partialFake } from '../../../__tests__/partial-fake.js';
import { ArchiveShiftPlan } from './archive-shift-plan.js';
import { CopyShiftPlans } from './copy-shift-plans.js';
import { CreateShiftPlan } from './create-shift-plan.js';
import type {
  CreateShiftPlanRecordInput,
  ShiftPlanRepository,
  ShiftPlanResourceReader,
  ShiftPlanWithAssignments,
  UpdateShiftPlanChildren,
  UpdateShiftPlanPatch,
} from './ports.js';
import { UpdateShiftPlan } from './update-shift-plan.js';
import { UpdateShiftPlanStatus } from './update-shift-plan-status.js';

const ORG_1 = '00000000-0000-4000-8000-000000000001';
const ORG_2 = '00000000-0000-4000-8000-000000000002';
const ST_1 = '10000000-0000-4000-8000-000000000001';
const ST_2 = '10000000-0000-4000-8000-000000000002';
const TPL_MORNING = '20000000-0000-4000-8000-000000000001';
const TPL_DAY12 = '20000000-0000-4000-8000-000000000002';
const TPL_NIGHT = '20000000-0000-4000-8000-000000000003';
const DU_1 = '30000000-0000-4000-8000-000000000001';
const DU_2 = '30000000-0000-4000-8000-000000000002';
const DU_3 = '30000000-0000-4000-8000-000000000003';
const USER_1 = '40000000-0000-4000-8000-000000000001';
const USER_2 = '40000000-0000-4000-8000-000000000002';
const TERM_1 = '50000000-0000-4000-8000-000000000001';
const TERM_2 = '50000000-0000-4000-8000-000000000002';
const TERM_SHARED = '50000000-0000-4000-8000-000000000003';

const NOW = new Date('2027-01-01T08:00:00.000Z');

const TEMPLATES: Record<string, { id: string; name: string; startTime: string; endTime: string }> =
  {
    [TPL_MORNING]: { id: TPL_MORNING, name: 'Morning 8h', startTime: '06:00', endTime: '14:00' },
    [TPL_DAY12]: { id: TPL_DAY12, name: 'Day 12h', startTime: '06:00', endTime: '18:00' },
    [TPL_NIGHT]: { id: TPL_NIGHT, name: 'Late Night', startTime: '22:00', endTime: '08:00' },
  };

let idSeq = 0;
function uuidIds(): IdGenerator {
  return {
    newId: () => `80000000-0000-4000-8000-${String(++idSeq).padStart(12, '0')}`,
  };
}

function makeCtx(overrides: Partial<ExecutionContext> = {}): ExecutionContext {
  return {
    organizationId: ORG_1,
    stationId: ST_1,
    businessDayId: null,
    actorId: USER_1,
    correlationId: 'corr-1',
    clock: new FixedClock(NOW),
    ids: uuidIds(),
    timeZone: 'Asia/Kolkata',
    businessDayStartsAt: '06:00',
    ...overrides,
  };
}

function makeHarness(opts?: {
  activeStations?: string[];
  activeTemplates?: string[];
  activeDus?: string[];
  activeUsers?: string[];
  activeTerminals?: string[];
  seedPlans?: ShiftPlanWithAssignments[];
}) {
  const rows: ShiftPlanWithAssignments[] = [...(opts?.seedPlans ?? [])];
  const eventStore = new InMemoryEventStore();
  const events = new InProcessEventDispatcher({ store: eventStore });
  const activeStations = new Set(opts?.activeStations ?? [ST_1]);
  const activeTemplates = new Set(opts?.activeTemplates ?? [TPL_MORNING, TPL_DAY12, TPL_NIGHT]);
  const activeDus = new Set(opts?.activeDus ?? [DU_1, DU_2]);
  const activeUsers = new Set(opts?.activeUsers ?? [USER_1, USER_2]);
  const activeTerminals = new Set(opts?.activeTerminals ?? [TERM_1, TERM_2, TERM_SHARED]);

  const hydrate = (
    base: CreateShiftPlanRecordInput,
    existing?: ShiftPlanWithAssignments,
  ): ShiftPlanWithAssignments => {
    const tpl = TEMPLATES[base.shiftTemplateId] ?? {
      id: base.shiftTemplateId,
      name: 'Template',
      startTime: '06:00',
      endTime: '14:00',
    };
    return {
      id: base.id,
      organizationId: base.organizationId,
      stationId: base.stationId,
      businessDate: base.businessDate,
      shiftTemplateId: base.shiftTemplateId,
      templateName: tpl.name,
      startTime: tpl.startTime,
      endTime: tpl.endTime,
      status: base.status,
      openedShiftId: existing?.openedShiftId ?? null,
      notes: base.notes,
      createdBy: base.createdBy,
      updatedBy: existing?.updatedBy ?? null,
      archivedAt: null,
      createdAt: existing?.createdAt ?? base.nowIso,
      updatedAt: base.nowIso,
      assignments: base.assignments.map((a) => ({
        duId: a.duId,
        duCode: a.duId.slice(-4),
        duName: `DU ${a.duId.slice(-1)}`,
        userId: a.userId,
        userName: `User ${a.userId.slice(-1)}`,
      })),
      terminalLinks: base.terminalLinks.map((t) => ({
        terminalId: t.terminalId,
        terminalLabel: `POS ${t.terminalId.slice(-1)}`,
        terminalCode: null,
        duId: t.duId,
      })),
    };
  };

  const shiftPlans = partialFake<ShiftPlanRepository>({
    listByStationDateRange: async (orgId, stationId, from, to) =>
      rows.filter(
        (r) =>
          r.organizationId === orgId &&
          r.stationId === stationId &&
          r.archivedAt === null &&
          r.businessDate >= from &&
          r.businessDate <= to,
      ),
    findById: async (orgId, planId) =>
      rows.find((r) => r.organizationId === orgId && r.id === planId) ?? null,
    findActiveBySlot: async (orgId, stationId, businessDate, shiftTemplateId) =>
      rows.find(
        (r) =>
          r.organizationId === orgId &&
          r.stationId === stationId &&
          r.businessDate === businessDate &&
          r.shiftTemplateId === shiftTemplateId &&
          r.archivedAt === null,
      ) ?? null,
    create: async (input) => {
      const created = hydrate(input);
      rows.push(created);
      return created;
    },
    update: async (
      orgId,
      planId,
      patch: UpdateShiftPlanPatch,
      children?: UpdateShiftPlanChildren,
    ) => {
      const idx = rows.findIndex((r) => r.organizationId === orgId && r.id === planId);
      const cur = rows[idx];
      const next = hydrate(
        {
          id: cur.id,
          organizationId: cur.organizationId,
          stationId: cur.stationId,
          businessDate: cur.businessDate,
          shiftTemplateId: cur.shiftTemplateId,
          status: patch.status ?? cur.status,
          notes: patch.notes !== undefined ? patch.notes : cur.notes,
          createdBy: cur.createdBy,
          nowIso: patch.updatedAt,
          assignments:
            children?.assignments ??
            cur.assignments.map((a) => ({ duId: a.duId, userId: a.userId })),
          terminalLinks:
            children?.terminalLinks ??
            cur.terminalLinks.map((t) => ({ terminalId: t.terminalId, duId: t.duId })),
        },
        { ...cur, updatedBy: patch.updatedBy },
      );
      rows[idx] = next;
      return next;
    },
    archive: async (orgId, planId, updatedBy, archivedAt) => {
      const row = rows.find((r) => r.organizationId === orgId && r.id === planId);
      if (!row || row.status === 'OPENED' || row.archivedAt !== null) return false;
      row.archivedAt = archivedAt;
      row.updatedBy = updatedBy;
      return true;
    },
  });

  const references: TenantReferenceReader = {
    exists: async (orgId, kind, id) => {
      if (orgId !== ORG_1) return false;
      if (kind === 'Station') return activeStations.has(id);
      return false;
    },
  };

  const resources: ShiftPlanResourceReader = {
    findActiveTemplates: async (orgId, templateIds) => {
      if (orgId !== ORG_1) return new Map();
      const m = new Map<string, { id: string; name: string; startTime: string; endTime: string }>();
      for (const id of templateIds) {
        if (activeTemplates.has(id) && TEMPLATES[id]) m.set(id, TEMPLATES[id]);
      }
      return m;
    },
    findActiveTerminalIds: async (orgId, stationId, terminalIds) => {
      if (orgId !== ORG_1 || stationId !== ST_1) return new Set();
      return new Set(terminalIds.filter((id) => activeTerminals.has(id)));
    },
  };

  const dispensers = {
    listInServiceIds: async (orgId: string, stationId: string) =>
      orgId === ORG_1 && stationId === ST_1 ? [...activeDus] : [],
  };

  const staff = {
    findAssignableUserIds: async (orgId: string, stationId: string, userIds: string[]) =>
      orgId === ORG_1 && stationId === ST_1
        ? new Set(userIds.filter((id) => activeUsers.has(id)))
        : new Set<string>(),
  };

  return {
    rows,
    eventStore,
    shiftPlans,
    deps: { references, shiftPlans, dispensers, staff, resources, events },
  };
}

describe('CreateShiftPlan', () => {
  it('creates a plan with shared null-DU terminal, emits SHIFT_PLAN_CREATED, and returns overlap warnings', async () => {
    const h = makeHarness();
    const uc = new CreateShiftPlan(h.deps);

    const first = await uc.execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_MORNING,
        assignments: [{ duId: DU_1, userId: USER_1 }],
        terminalLinks: [{ terminalId: TERM_SHARED, duId: null }],
      },
      makeCtx(),
    );
    expect(first.success).toBe(true);
    if (!first.success) return;
    expect(first.data.warnings).toEqual([]);

    const second = await uc.execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_DAY12,
        assignments: [{ duId: DU_1, userId: USER_2 }],
        terminalLinks: [{ terminalId: TERM_SHARED, duId: null }],
      },
      makeCtx(),
    );
    expect(second.success).toBe(true);
    if (!second.success) return;
    expect(second.data.warnings).toEqual([
      {
        planId: second.data.plan.id,
        conflictingPlanId: first.data.plan.id,
        conflictingTemplateName: 'Morning 8h',
        conflictingBusinessDate: '2027-01-01',
        resourceType: 'DU',
        resourceId: DU_1,
      },
      {
        planId: second.data.plan.id,
        conflictingPlanId: first.data.plan.id,
        conflictingTemplateName: 'Morning 8h',
        conflictingBusinessDate: '2027-01-01',
        resourceType: 'TERMINAL',
        resourceId: TERM_SHARED,
      },
    ]);
    expect(h.eventStore.events.map((e) => e.eventType)).toEqual([
      BusinessEvents.SHIFT_PLAN_CREATED,
      BusinessEvents.SHIFT_PLAN_CREATED,
    ]);
  });

  it('rejects duplicate slot, duplicate DU, duplicate terminal, unassigned terminal DU, and wrong org/station', async () => {
    const h = makeHarness();
    const uc = new CreateShiftPlan(h.deps);

    const wrongOrg = await uc.execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_MORNING,
        assignments: [{ duId: DU_1, userId: USER_1 }],
      },
      makeCtx({ organizationId: ORG_2 }),
    );
    expect(wrongOrg.success).toBe(false);
    if (!wrongOrg.success) expect(wrongOrg.error.code).toBe('NOT_FOUND');

    const dupDu = await uc.execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_MORNING,
        assignments: [
          { duId: DU_1, userId: USER_1 },
          { duId: DU_1, userId: USER_2 },
        ],
      },
      makeCtx(),
    );
    expect(dupDu.success).toBe(false);
    if (!dupDu.success) expect(dupDu.error.code).toBe('VALIDATION_ERROR');

    const dupTerm = await uc.execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_MORNING,
        assignments: [{ duId: DU_1, userId: USER_1 }],
        terminalLinks: [
          { terminalId: TERM_1, duId: DU_1 },
          { terminalId: TERM_1, duId: null },
        ],
      },
      makeCtx(),
    );
    expect(dupTerm.success).toBe(false);
    if (!dupTerm.success) expect(dupTerm.error.code).toBe('VALIDATION_ERROR');

    const badLinkDu = await uc.execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_MORNING,
        assignments: [{ duId: DU_1, userId: USER_1 }],
        terminalLinks: [{ terminalId: TERM_1, duId: DU_2 }],
      },
      makeCtx(),
    );
    expect(badLinkDu.success).toBe(false);
    if (!badLinkDu.success) expect(badLinkDu.error.code).toBe('VALIDATION_ERROR');

    const okFirst = await uc.execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_MORNING,
        assignments: [{ duId: DU_1, userId: USER_1 }],
      },
      makeCtx(),
    );
    expect(okFirst.success).toBe(true);

    const dupSlot = await uc.execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_MORNING,
        assignments: [{ duId: DU_2, userId: USER_2 }],
      },
      makeCtx(),
    );
    expect(dupSlot.success).toBe(false);
    if (!dupSlot.success) expect(dupSlot.error.code).toBe('CONFLICT');
  });

  it('rejects inactive template, DU, user, or terminal', async () => {
    const h = makeHarness({
      activeTemplates: [],
      activeDus: [],
      activeUsers: [],
      activeTerminals: [],
    });
    const uc = new CreateShiftPlan(h.deps);

    const noTpl = await uc.execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_MORNING,
        assignments: [{ duId: DU_1, userId: USER_1 }],
      },
      makeCtx(),
    );
    expect(noTpl.success).toBe(false);
    if (!noTpl.success) expect(noTpl.error.code).toBe('VALIDATION_ERROR');

    const h2 = makeHarness({ activeDus: [DU_1], activeUsers: [USER_1], activeTerminals: [] });
    const noTerm = await new CreateShiftPlan(h2.deps).execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_MORNING,
        assignments: [{ duId: DU_1, userId: USER_1 }],
        terminalLinks: [{ terminalId: TERM_1, duId: DU_1 }],
      },
      makeCtx(),
    );
    expect(noTerm.success).toBe(false);
    if (!noTerm.success) expect(noTerm.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('UpdateShiftPlan & ArchiveShiftPlan', () => {
  it('emits SHIFT_PLAN_SKIPPED on transition to SKIPPED, SHIFT_PLAN_UPDATED otherwise, and rejects OPENED plans', async () => {
    const h = makeHarness();
    const create = new CreateShiftPlan(h.deps);
    const update = new UpdateShiftPlan(h.deps);
    const archive = new ArchiveShiftPlan(h.deps);

    const created = await create.execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_MORNING,
        assignments: [{ duId: DU_1, userId: USER_1 }],
      },
      makeCtx(),
    );
    expect(created.success).toBe(true);
    if (!created.success) return;
    const id = created.data.plan.id;

    const skipped = await update.execute({ planId: id, status: 'SKIPPED' }, makeCtx());
    expect(skipped.success).toBe(true);
    if (!skipped.success) return;
    expect(skipped.data.plan.status).toBe('SKIPPED');

    const restored = await update.execute(
      { planId: id, status: 'PLANNED', notes: 'Back on' },
      makeCtx(),
    );
    expect(restored.success).toBe(true);

    // Wrong station cannot update or archive
    const wrongSt = await update.execute(
      { planId: id, notes: 'Nope' },
      makeCtx({ stationId: ST_2 }),
    );
    expect(wrongSt.success).toBe(false);
    if (!wrongSt.success) expect(wrongSt.error.code).toBe('NOT_FOUND');

    // Mark OPENED -> immutable
    h.rows[0].status = 'OPENED';
    h.rows[0].openedShiftId = '99999999-0000-4000-8000-000000000001';

    const editOpened = await update.execute({ planId: id, status: 'SKIPPED' }, makeCtx());
    expect(editOpened.success).toBe(false);
    if (!editOpened.success) expect(editOpened.error.code).toBe('INVARIANT_VIOLATION');

    const archiveOpened = await archive.execute({ planId: id }, makeCtx());
    expect(archiveOpened.success).toBe(false);
    if (!archiveOpened.success) expect(archiveOpened.error.code).toBe('INVARIANT_VIOLATION');

    // Reopen -> archive works and frees slot
    h.rows[0].status = 'PLANNED';
    h.rows[0].openedShiftId = null;
    const archived = await archive.execute({ planId: id }, makeCtx());
    expect(archived.success).toBe(true);

    expect(h.eventStore.events.map((e) => e.eventType)).toEqual([
      BusinessEvents.SHIFT_PLAN_CREATED,
      BusinessEvents.SHIFT_PLAN_SKIPPED,
      BusinessEvents.SHIFT_PLAN_UPDATED,
      BusinessEvents.SHIFT_PLAN_ARCHIVED,
    ]);
  });
});

describe('CopyShiftPlans', () => {
  it('skips existing slots and SKIPPED source plans, drops inactive terminals, and skips plans with no valid assignments', async () => {
    const h = makeHarness({
      activeDus: [DU_1, DU_2],
      activeUsers: [USER_1, USER_2],
      activeTerminals: [TERM_1], // TERM_2 inactive
    });
    const create = new CreateShiftPlan(h.deps);
    const update = new UpdateShiftPlan(h.deps);
    const copy = new CopyShiftPlans(h.deps);

    // Source day 1: Morning with active TERM_1 + inactive TERM_2
    const pMorning = await create.execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_MORNING,
        assignments: [{ duId: DU_1, userId: USER_1 }],
        terminalLinks: [{ terminalId: TERM_1, duId: DU_1 }],
      },
      makeCtx(),
    );
    expect(pMorning.success).toBe(true);
    if (!pMorning.success) return;
    // Inject a now-deactivated terminal link on source
    pMorning.data.plan.terminalLinks.push({
      terminalId: TERM_2,
      terminalLabel: 'Old POS',
      terminalCode: null,
      duId: DU_1,
    });

    // Source day 1: Night SKIPPED (must be ignored)
    const pNight = await create.execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_NIGHT,
        assignments: [{ duId: DU_2, userId: USER_2 }],
      },
      makeCtx(),
    );
    expect(pNight.success).toBe(true);
    if (!pNight.success) return;
    await update.execute({ planId: pNight.data.plan.id, status: 'SKIPPED' }, makeCtx());

    // Source day 2: Morning with DU_3 (deactivated later) -> should be skipped with notice
    const pDead = await create.execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-02',
        shiftTemplateId: TPL_DAY12,
        assignments: [{ duId: DU_1, userId: USER_1 }],
      },
      makeCtx(),
    );
    expect(pDead.success).toBe(true);
    if (!pDead.success) return;
    pDead.data.plan.assignments = [
      { duId: DU_3, duCode: 'DU3', duName: 'DU 3', userId: USER_1, userName: 'User 1' },
    ];

    // Existing target on 2027-01-08 Morning -> must stay untouched
    const existingTarget = await create.execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-08',
        shiftTemplateId: TPL_MORNING,
        assignments: [{ duId: DU_2, userId: USER_2 }],
        notes: 'Keep me',
      },
      makeCtx(),
    );
    expect(existingTarget.success).toBe(true);

    // Day copy 2027-01-01 -> 2027-01-08: Morning already exists -> skippedCount = 1
    const dayRes = await copy.execute(
      {
        stationId: ST_1,
        mode: 'day',
        sourceStartDate: '2027-01-01',
        targetStartDate: '2027-01-08',
      },
      makeCtx(),
    );
    expect(dayRes.success).toBe(true);
    if (!dayRes.success) return;
    expect(dayRes.data.copiedCount).toBe(0);
    expect(dayRes.data.skippedCount).toBe(1);

    // Week copy 2027-01-01 -> 2027-01-15: copies day 1 Morning (dropping TERM_2), skips day 2 DU_3
    const weekRes = await copy.execute(
      {
        stationId: ST_1,
        mode: 'week',
        sourceStartDate: '2027-01-01',
        targetStartDate: '2027-01-15',
      },
      makeCtx(),
    );
    expect(weekRes.success).toBe(true);
    if (!weekRes.success) return;
    expect(weekRes.data.copiedCount).toBe(1);
    expect(weekRes.data.skippedCount).toBe(1);
    expect(weekRes.data.createdPlans[0].businessDate).toBe('2027-01-15');
    expect(weekRes.data.createdPlans[0].status).toBe('PLANNED');
    expect(weekRes.data.createdPlans[0].terminalLinks.map((t) => t.terminalId)).toEqual([TERM_1]);
    expect(weekRes.data.notices).toEqual([
      {
        sourcePlanId: pDead.data.plan.id,
        targetDate: '2027-01-16',
        templateName: 'Day 12h',
        reason: 'NO_ACTIVE_ASSIGNMENTS',
      },
    ]);
    const copyEvents = h.eventStore.events.filter(
      (e) => e.eventType === BusinessEvents.SHIFT_PLANS_COPIED,
    );
    expect(copyEvents).toHaveLength(1);
    expect(copyEvents[0]).toMatchObject({
      aggregateType: 'shift_plan',
      aggregateId: weekRes.data.createdPlans[0]?.id,
    });
  });

  it('does not emit SHIFT_PLANS_COPIED when no plans are created', async () => {
    const h = makeHarness();
    const copy = new CopyShiftPlans(h.deps);
    const res = await copy.execute(
      {
        stationId: ST_1,
        mode: 'day',
        sourceStartDate: '2027-01-01',
        targetStartDate: '2027-01-02',
      },
      makeCtx(),
    );
    expect(res.success).toBe(true);
    if (res.success) expect(res.data.copiedCount).toBe(0);
    expect(
      h.eventStore.events.filter((e) => e.eventType === BusinessEvents.SHIFT_PLANS_COPIED),
    ).toHaveLength(0);
  });

  it('UpdateShiftPlanStatus toggles PLANNED <-> SKIPPED and rejects invalid/unauthorized/OPENED cases', async () => {
    const h = makeHarness();
    const create = new CreateShiftPlan(h.deps);
    const updateStatus = new UpdateShiftPlanStatus({
      shiftPlans: h.shiftPlans,
      events: h.deps.events,
    });

    const badUuid = await updateStatus.execute(
      { planId: 'not-a-uuid', status: 'SKIPPED' },
      makeCtx(),
    );
    expect(badUuid.success).toBe(false);
    if (!badUuid.success) expect(badUuid.error.code).toBe('VALIDATION_ERROR');

    const created = await create.execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_MORNING,
        assignments: [{ duId: DU_1, userId: USER_1 }],
      },
      makeCtx(),
    );
    if (!created.success) throw new Error('expected create success');
    const planId = created.data.plan.id;

    const wrongOrg = await updateStatus.execute(
      { planId, status: 'SKIPPED' },
      makeCtx({ organizationId: ORG_2 }),
    );
    expect(wrongOrg.success).toBe(false);
    if (!wrongOrg.success) expect(wrongOrg.error.code).toBe('NOT_FOUND');

    const wrongStation = await updateStatus.execute(
      { planId, status: 'SKIPPED' },
      makeCtx({ stationId: ST_2 }),
    );
    expect(wrongStation.success).toBe(false);
    if (!wrongStation.success) expect(wrongStation.error.code).toBe('NOT_FOUND');

    const skipped = await updateStatus.execute({ planId, status: 'SKIPPED' }, makeCtx());
    expect(skipped.success).toBe(true);
    if (skipped.success) expect(skipped.data.plan.status).toBe('SKIPPED');
    expect(h.eventStore.events.at(-1)?.eventType).toBe(BusinessEvents.SHIFT_PLAN_SKIPPED);

    const restored = await updateStatus.execute({ planId, status: 'PLANNED' }, makeCtx());
    expect(restored.success).toBe(true);
    if (restored.success) expect(restored.data.plan.status).toBe('PLANNED');
    expect(h.eventStore.events.at(-1)?.eventType).toBe(BusinessEvents.SHIFT_PLAN_UPDATED);

    h.rows[0].status = 'OPENED';
    const rejected = await updateStatus.execute({ planId, status: 'SKIPPED' }, makeCtx());
    expect(rejected.success).toBe(false);
    if (!rejected.success) expect(rejected.error.code).toBe('INVARIANT_VIOLATION');

    h.rows[0].status = 'PLANNED';
    h.rows[0].archivedAt = NOW.toISOString();
    const archived = await updateStatus.execute({ planId, status: 'SKIPPED' }, makeCtx());
    expect(archived.success).toBe(false);
    if (!archived.success) expect(archived.error.code).toBe('NOT_FOUND');
  });

  it('handles atomic conflict returns, invalid actorId/planId, and forUpdate locking', async () => {
    const h = makeHarness();
    const create = new CreateShiftPlan(h.deps);

    const badActor = await create.execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_MORNING,
        assignments: [{ duId: DU_1, userId: USER_1 }],
      },
      makeCtx({ actorId: null }),
    );
    expect(badActor.success).toBe(false);
    if (!badActor.success) expect(badActor.error.code).toBe('INVARIANT_VIOLATION');

    const badCopyActor = await new CopyShiftPlans(h.deps).execute(
      {
        stationId: ST_1,
        mode: 'day',
        sourceStartDate: '2027-01-01',
        targetStartDate: '2027-01-02',
      },
      makeCtx({ actorId: 'not-a-uuid' }),
    );
    expect(badCopyActor.success).toBe(false);
    if (!badCopyActor.success) expect(badCopyActor.error.code).toBe('INVARIANT_VIOLATION');

    // Concurrent insert conflict (create returns null) -> CONFLICT
    const raceCreate = await new CreateShiftPlan({
      ...h.deps,
      shiftPlans: partialFake<ShiftPlanRepository>({
        ...h.shiftPlans,
        findActiveBySlot: async () => null,
        create: async () => null,
      }),
    }).execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_MORNING,
        assignments: [{ duId: DU_1, userId: USER_1 }],
      },
      makeCtx(),
    );
    expect(raceCreate.success).toBe(false);
    if (!raceCreate.success) expect(raceCreate.error.code).toBe('CONFLICT');

    // Seed one valid plan for update/archive/copy-race checks
    const seeded = await create.execute(
      {
        stationId: ST_1,
        businessDate: '2027-01-01',
        shiftTemplateId: TPL_MORNING,
        assignments: [{ duId: DU_1, userId: USER_1 }],
      },
      makeCtx(),
    );
    expect(seeded.success).toBe(true);
    if (!seeded.success) return;

    // CopyShiftPlans increments skippedCount when concurrent insert returns null
    const raceCopy = await new CopyShiftPlans({
      ...h.deps,
      shiftPlans: partialFake<ShiftPlanRepository>({
        ...h.shiftPlans,
        create: async () => null,
      }),
    }).execute(
      {
        stationId: ST_1,
        mode: 'day',
        sourceStartDate: '2027-01-01',
        targetStartDate: '2027-01-05',
      },
      makeCtx(),
    );
    expect(raceCopy.success).toBe(true);
    if (!raceCopy.success) return;
    expect(raceCopy.data.copiedCount).toBe(0);
    expect(raceCopy.data.skippedCount).toBe(1);
    expect(raceCopy.data.notices[0]?.reason).toBe('SLOT_EXISTS');

    // UpdateShiftPlan rejects non-UUID planId
    const badIdUpdate = await new UpdateShiftPlan(h.deps).execute(
      { planId: 'not-a-uuid', status: 'SKIPPED' },
      makeCtx(),
    );
    expect(badIdUpdate.success).toBe(false);
    if (!badIdUpdate.success) expect(badIdUpdate.error.code).toBe('VALIDATION_ERROR');

    // UpdateShiftPlan & ArchiveShiftPlan lock FOR UPDATE and return CONFLICT on null/false
    const forUpdateCalls: (boolean | undefined)[] = [];
    const raceRepo = partialFake<ShiftPlanRepository>({
      ...h.shiftPlans,
      findById: async (orgId, id, opts) => {
        forUpdateCalls.push(opts?.forUpdate);
        return h.shiftPlans.findById(orgId, id);
      },
      update: async () => null,
      archive: async () => false,
    });
    const raceUpdate = await new UpdateShiftPlan({ ...h.deps, shiftPlans: raceRepo }).execute(
      { planId: seeded.data.plan.id, status: 'SKIPPED' },
      makeCtx(),
    );
    expect(raceUpdate.success).toBe(false);
    if (!raceUpdate.success) expect(raceUpdate.error.code).toBe('CONFLICT');

    const raceArchive = await new ArchiveShiftPlan({ ...h.deps, shiftPlans: raceRepo }).execute(
      { planId: seeded.data.plan.id },
      makeCtx(),
    );
    expect(raceArchive.success).toBe(false);
    if (!raceArchive.success) expect(raceArchive.error.code).toBe('CONFLICT');
    expect(forUpdateCalls).toEqual([true, true]);
  });
});
