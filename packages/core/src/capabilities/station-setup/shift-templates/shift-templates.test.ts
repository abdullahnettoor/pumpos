import { describe, expect, it } from 'vite-plus/test';
import {
  BusinessEvents,
  FixedClock,
  InMemoryEventStore,
  InProcessEventDispatcher,
  SequentialIdGenerator,
} from '../../../kernel/index.js';
import type { ExecutionContext } from '../../../kernel/index.js';
import {
  CreateShiftTemplates,
  DeleteShiftTemplate,
  MAX_SHIFT_TEMPLATES_PER_REQUEST,
  UpdateShiftTemplate,
  type ShiftTemplate,
  type ShiftTemplateRepository,
} from './index.js';

class InMemoryTemplates implements ShiftTemplateRepository {
  readonly rows: ShiftTemplate[] = [];
  readonly referencedIds = new Set<string>();
  async findById(id: string, organizationId: string) {
    return this.rows.find((r) => r.id === id && r.organizationId === organizationId) ?? null;
  }
  async findByIdForUpdate(id: string, organizationId: string) {
    return this.findById(id, organizationId);
  }
  async save(t: ShiftTemplate) {
    const idx = this.rows.findIndex((r) => r.id === t.id && r.organizationId === t.organizationId);
    if (idx >= 0) this.rows[idx] = t;
    else this.rows.push(t);
  }
  async deleteById(id: string, organizationId: string) {
    const idx = this.rows.findIndex((r) => r.id === id && r.organizationId === organizationId);
    if (idx < 0) return false;
    this.rows.splice(idx, 1);
    return true;
  }
  async isReferencedByShifts(id: string, organizationId: string) {
    const found = this.rows.find((r) => r.id === id && r.organizationId === organizationId);
    return Boolean(found && this.referencedIds.has(id));
  }
  async listByOrganization(organizationId: string) {
    return this.rows.filter((r) => r.organizationId === organizationId);
  }
}

function makeContext(): ExecutionContext {
  return {
    organizationId: 'org-1',
    stationId: null,
    businessDayId: null,
    actorId: 'user-1',
    correlationId: null,
    groupingRole: 'primary',
    clock: new FixedClock(new Date('2026-01-01T00:00:00.000Z')),
    ids: new SequentialIdGenerator('tpl'),
  };
}

function setup() {
  const repository = new InMemoryTemplates();
  const store = new InMemoryEventStore();
  const useCase = new CreateShiftTemplates({
    repository,
    events: new InProcessEventDispatcher({ store }),
  });
  return { repository, store, useCase };
}

const THREE_SHIFTS = [
  { name: 'Morning Shift', startTime: '06:00', endTime: '14:00', isActive: true },
  { name: 'Evening Shift', startTime: '14:00', endTime: '22:00', isActive: true },
  { name: 'Night Shift', startTime: '22:00', endTime: '06:00', isActive: true },
];

describe('CreateShiftTemplates', () => {
  it('creates every template with one event each', async () => {
    const { repository, store, useCase } = setup();

    const result = await useCase.execute({ templates: THREE_SHIFTS }, makeContext());

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.map((t) => t.name)).toEqual([
      'Morning Shift',
      'Evening Shift',
      'Night Shift',
    ]);
    expect(repository.rows).toEqual(result.data);
    expect(store.events.map((e) => e.eventType)).toEqual(
      THREE_SHIFTS.map(() => BusinessEvents.SHIFT_TEMPLATE_CREATED),
    );
  });

  it('writes nothing when any template is invalid', async () => {
    const { repository, store, useCase } = setup();

    const result = await useCase.execute(
      { templates: [THREE_SHIFTS[0], { ...THREE_SHIFTS[1], endTime: '25:00' }] },
      makeContext(),
    );

    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.code).toBe('VALIDATION_ERROR');
    expect(repository.rows).toHaveLength(0);
    expect(store.events).toHaveLength(0);
  });

  it('refuses an empty or oversized batch', async () => {
    const { repository, useCase } = setup();

    const empty = await useCase.execute({ templates: [] }, makeContext());
    const oversized = await useCase.execute(
      {
        templates: Array.from(
          { length: MAX_SHIFT_TEMPLATES_PER_REQUEST + 1 },
          () => THREE_SHIFTS[0],
        ),
      },
      makeContext(),
    );

    expect(empty.success).toBe(false);
    expect(oversized.success).toBe(false);
    expect(repository.rows).toHaveLength(0);
  });
});

describe('UpdateShiftTemplate', () => {
  it('updates fields, preserves omitted ones, and emits SHIFT_TEMPLATE_UPDATED', async () => {
    const repository = new InMemoryTemplates();
    const store = new InMemoryEventStore();
    const events = new InProcessEventDispatcher({ store });
    repository.rows.push({
      id: 'tpl-1',
      organizationId: 'org-1',
      name: 'Morning',
      startTime: '06:00',
      endTime: '14:00',
      isActive: true,
    });

    const result = await new UpdateShiftTemplate({ repository, events }).execute(
      { id: 'tpl-1', endTime: '18:00', isActive: false },
      makeContext(),
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toEqual({
      id: 'tpl-1',
      organizationId: 'org-1',
      name: 'Morning',
      startTime: '06:00',
      endTime: '18:00',
      isActive: false,
    });
    expect(store.events.map((e) => e.eventType)).toEqual([BusinessEvents.SHIFT_TEMPLATE_UPDATED]);
  });

  it('returns NOT_FOUND for another organization template', async () => {
    const repository = new InMemoryTemplates();
    const store = new InMemoryEventStore();
    const events = new InProcessEventDispatcher({ store });
    repository.rows.push({
      id: 'tpl-other',
      organizationId: 'org-2',
      name: 'Foreign',
      startTime: '06:00',
      endTime: '14:00',
      isActive: true,
    });

    const result = await new UpdateShiftTemplate({ repository, events }).execute(
      { id: 'tpl-other', name: 'Hijacked' },
      makeContext(),
    );

    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.code).toBe('NOT_FOUND');
    expect(store.events).toHaveLength(0);
  });
});

describe('DeleteShiftTemplate', () => {
  it('refuses deletion with CONFLICT when referenced by existing shifts', async () => {
    const repository = new InMemoryTemplates();
    const store = new InMemoryEventStore();
    const events = new InProcessEventDispatcher({ store });
    repository.rows.push({
      id: 'tpl-used',
      organizationId: 'org-1',
      name: 'Morning Shift',
      startTime: '06:00',
      endTime: '14:00',
      isActive: true,
    });
    repository.referencedIds.add('tpl-used');

    const result = await new DeleteShiftTemplate({ repository, events }).execute(
      { id: 'tpl-used' },
      makeContext(),
    );

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe('CONFLICT');
      expect(result.error.message).toMatch(/deactivate/i);
    }
    expect(repository.rows).toHaveLength(1);
    expect(store.events).toHaveLength(0);
  });

  it('deletes an unreferenced template and emits SHIFT_TEMPLATE_DELETED', async () => {
    const repository = new InMemoryTemplates();
    const store = new InMemoryEventStore();
    const events = new InProcessEventDispatcher({ store });
    repository.rows.push({
      id: 'tpl-free',
      organizationId: 'org-1',
      name: 'Unused Shift',
      startTime: '06:00',
      endTime: '14:00',
      isActive: true,
    });

    const result = await new DeleteShiftTemplate({ repository, events }).execute(
      { id: 'tpl-free' },
      makeContext(),
    );

    expect(result.success).toBe(true);
    expect(repository.rows).toHaveLength(0);
    expect(store.events.map((e) => e.eventType)).toEqual([BusinessEvents.SHIFT_TEMPLATE_DELETED]);
  });
});
