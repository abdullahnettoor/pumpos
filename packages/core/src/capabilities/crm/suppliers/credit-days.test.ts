import { describe, expect, it } from 'vite-plus/test';
import {
  FixedClock,
  InMemoryEventStore,
  InProcessEventDispatcher,
  SequentialIdGenerator,
} from '../../../kernel/index.js';
import type { ExecutionContext } from '../../../kernel/index.js';
import { CreateSupplier, UpdateSupplier } from './index.js';
import type { Supplier, SupplierRepository } from './index.js';

class Repo implements SupplierRepository {
  saved: Supplier[] = [];
  constructor(readonly rows: Supplier[] = []) {}
  async findById(id: string, organizationId: string) {
    return this.rows.find((r) => r.id === id && r.organizationId === organizationId) ?? null;
  }
  async save(supplier: Supplier) {
    this.saved.push(supplier);
  }
  async existsByName() {
    return false;
  }
  async listByOrganization() {
    return this.rows;
  }
}

const supplier = (over: Partial<Supplier> = {}): Supplier => ({
  id: 'sup-1',
  organizationId: 'org-1',
  stationId: null,
  name: 'OMC',
  phone: null,
  creditDays: null,
  metadata: null,
  isActive: true,
  createdAt: '',
  updatedAt: '',
  ...over,
});

const ctx = (): ExecutionContext => ({
  organizationId: 'org-1',
  stationId: null,
  businessDayId: null,
  actorId: null,
  timeZone: 'UTC',
  businessDayStartsAt: '00:00',
  correlationId: null,
  clock: new FixedClock(new Date('2026-03-15T10:00:00Z')),
  ids: new SequentialIdGenerator('sup'),
});

describe('Supplier credit days', () => {
  it('creates and clears credit days', async () => {
    const repo = new Repo();
    const store = new InMemoryEventStore();
    const create = new CreateSupplier({
      repository: repo,
      events: new InProcessEventDispatcher({ store }),
    });
    const created = await create.execute({ name: 'OMC', creditDays: 45 }, ctx());
    expect(created.success).toBe(true);
    if (created.success) expect(created.data.creditDays).toBe(45);

    const existing = new Repo([supplier({ creditDays: 45 })]);
    const update = new UpdateSupplier({
      repository: existing,
      events: new InProcessEventDispatcher({ store }),
    });
    const cleared = await update.execute({ id: 'sup-1', creditDays: null }, ctx());
    expect(cleared.success).toBe(true);
    if (cleared.success) expect(cleared.data.creditDays).toBeNull();
  });

  it.each([-1, 1.5, 3651])('rejects invalid credit days %s', async (creditDays) => {
    const repo = new Repo([supplier()]);
    const update = new UpdateSupplier({
      repository: repo,
      events: new InProcessEventDispatcher({ store: new InMemoryEventStore() }),
    });
    const result = await update.execute({ id: 'sup-1', creditDays }, ctx());
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.code).toBe('VALIDATION_ERROR');
    expect(repo.saved).toHaveLength(0);
  });
});
