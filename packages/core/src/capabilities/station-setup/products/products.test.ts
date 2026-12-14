import { describe, expect, it } from 'vite-plus/test';
import {
  FixedClock,
  InMemoryEventStore,
  InProcessEventDispatcher,
  SequentialIdGenerator,
  BusinessEvents,
} from '../../../kernel/index.js';
import type { ExecutionContext } from '../../../kernel/index.js';
import { RESERVED_FUEL_CATEGORY_ERROR } from '@pump/shared';
import { CreateProduct } from './create-product.js';
import { UpdateProduct } from './update-product.js';
import type { Product, ProductRepository } from './ports.js';

class InMemoryProductRepo implements ProductRepository {
  readonly rows: Product[] = [];
  async findById(id: string, organizationId: string) {
    return this.rows.find((r) => r.id === id && r.organizationId === organizationId) ?? null;
  }
  async save(p: Product) {
    const idx = this.rows.findIndex((r) => r.id === p.id);
    if (idx >= 0) this.rows[idx] = p;
    else this.rows.push(p);
  }
  async existsByCode(orgId: string, code: string, excludeId?: string) {
    return this.rows.some(
      (r) => r.organizationId === orgId && r.code === code && r.id !== excludeId,
    );
  }
  async listByOrganization(orgId: string) {
    return this.rows.filter((r) => r.organizationId === orgId);
  }
  async listCategories(orgId: string, excludeProductId?: string): Promise<string[]> {
    const set = new Set<string>();
    for (const r of this.rows) {
      if (r.organizationId === orgId && r.id !== excludeProductId && r.category) {
        set.add(r.category);
      }
    }
    return Array.from(set).sort();
  }
  async updateCostBasis(productId: string, costBasis: string, organizationId: string) {
    const r = this.rows.find((x) => x.id === productId && x.organizationId === organizationId);
    if (r) r.costBasis = costBasis;
  }
}

function makeContext(): ExecutionContext {
  return {
    organizationId: 'org-1',
    stationId: null,
    businessDayId: null,
    actorId: 'user-1',
    correlationId: null,
    clock: new FixedClock(new Date('2026-01-01T00:00:00.000Z')),
    ids: new SequentialIdGenerator('prod'),
  };
}

describe('CreateProduct', () => {
  it('defaults inventoryType=BULK and isTaxable=false for FUEL', async () => {
    const repo = new InMemoryProductRepo();
    const store = new InMemoryEventStore();
    const useCase = new CreateProduct({
      repository: repo,
      events: new InProcessEventDispatcher({ store }),
    });

    const result = await useCase.execute(
      { name: 'Petrol XP95', code: 'FUEL-PET', productType: 'FUEL', unit: 'L' },
      makeContext(),
    );

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.inventoryType).toBe('BULK');
      expect(result.data.isTaxable).toBe(false);
    }
    expect(store.events[0].eventType).toBe(BusinessEvents.PRODUCT_CREATED);
  });

  it('defaults inventoryType=ITEM for merchandise', async () => {
    const repo = new InMemoryProductRepo();
    const useCase = new CreateProduct({
      repository: repo,
      events: new InProcessEventDispatcher({ store: new InMemoryEventStore() }),
    });
    const result = await useCase.execute(
      { name: 'Servo 20W40', code: 'LUB-2040', productType: 'LUBRICANT', unit: 'pc' },
      makeContext(),
    );
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.inventoryType).toBe('ITEM');
  });

  it('rejects a duplicate code', async () => {
    const repo = new InMemoryProductRepo();
    const useCase = new CreateProduct({
      repository: repo,
      events: new InProcessEventDispatcher({ store: new InMemoryEventStore() }),
    });
    const ctx = makeContext();
    const cmd = { name: 'Diesel', code: 'FUEL-DSL', productType: 'FUEL' as const, unit: 'L' };
    await useCase.execute(cmd, ctx);
    const second = await useCase.execute(cmd, ctx);
    expect(second.success).toBe(false);
    if (!second.success) expect(second.error.code).toBe('CONFLICT');
  });

  it('posts an OpeningBalance movement for merchandise when opening stock is provided', async () => {
    const repo = new InMemoryProductRepo();
    const movements: any[] = [];
    const stock: any = {
      save: async (m: any) => {
        movements.push(m);
      },
      saveMany: async () => {},
      currentQuantityForTank: async () => 0,
      currentQuantityForProduct: async () => 0,
    };
    const businessDays: any = {
      findById: async () => null,
      save: async () => {},
      findOpenByStation: async () => null,
      // Pretend a day already exists so ensureBusinessDayForDate returns it.
      findByStationAndDate: async () => ({
        id: 'bd-1',
        organizationId: 'org-1',
        stationId: 'st-1',
        businessDate: '2026-01-01',
        status: 'OPEN',
        openedBy: 'u',
        openedAt: '',
        closedBy: null,
        closedAt: null,
        createdAt: '',
        updatedAt: '',
      }),
      lockStation: async () => {},
      lockById: async () => {},
      lockByStationAndDate: async () => {},
    };
    const useCase = new CreateProduct({
      repository: repo,
      events: new InProcessEventDispatcher({ store: new InMemoryEventStore() }),
      stock,
      businessDays,
    });
    const result = await useCase.execute(
      {
        name: 'Engine Oil',
        code: 'LUB-EO',
        productType: 'LUBRICANT',
        unit: 'pc',
        openingStock: 20,
        stationId: 'st-1',
      },
      makeContext(),
    );
    expect(result.success).toBe(true);
    expect(movements).toHaveLength(1);
    expect(movements[0].movementType).toBe('OpeningBalance');
    expect(movements[0].quantity).toBe('20');
    expect(movements[0].tankId).toBeNull();
    expect(movements[0].businessDayId).toBe('bd-1');
  });

  it('does not post opening stock for fuel products', async () => {
    const repo = new InMemoryProductRepo();
    const movements: any[] = [];
    const stock: any = {
      save: async (m: any) => {
        movements.push(m);
      },
      saveMany: async () => {},
      currentQuantityForTank: async () => 0,
      currentQuantityForProduct: async () => 0,
    };
    const businessDays: any = {
      findById: async () => null,
      save: async () => {},
      findOpenByStation: async () => null,
      findByStationAndDate: async () => ({
        id: 'bd-1',
        organizationId: 'org-1',
        stationId: 'st-1',
        businessDate: '2026-01-01',
        status: 'OPEN',
        openedBy: 'u',
        openedAt: '',
        closedBy: null,
        closedAt: null,
        createdAt: '',
        updatedAt: '',
      }),
      lockStation: async () => {},
      lockById: async () => {},
      lockByStationAndDate: async () => {},
    };
    const useCase = new CreateProduct({
      repository: repo,
      events: new InProcessEventDispatcher({ store: new InMemoryEventStore() }),
      stock,
      businessDays,
    });
    const result = await useCase.execute(
      {
        name: 'Petrol',
        code: 'FUEL-MS',
        productType: 'FUEL',
        unit: 'L',
        openingStock: 5000,
        stationId: 'st-1',
      },
      makeContext(),
    );
    expect(result.success).toBe(true);
    expect(movements).toHaveLength(0); // fuel opening stock is seeded via tanks, not here
  });

  it('canonicalises category: reuses existing spelling ignoring case', async () => {
    const repo = new InMemoryProductRepo();
    const events = new InProcessEventDispatcher({ store: new InMemoryEventStore() });
    const ctx = makeContext();
    await new CreateProduct({ repository: repo, events }).execute(
      {
        name: 'Engine Oil 5W30',
        code: 'OIL-1',
        productType: 'LUBRICANT',
        unit: 'L',
        category: 'Engine Oil',
      },
      ctx,
    );

    const result = await new CreateProduct({ repository: repo, events }).execute(
      {
        name: 'Engine Oil 10W40',
        code: 'OIL-2',
        productType: 'LUBRICANT',
        unit: 'L',
        category: 'engine oil',
      },
      ctx,
    );
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.category).toBe('Engine Oil');
  });

  it('stores a new category trimmed, as typed', async () => {
    const repo = new InMemoryProductRepo();
    const events = new InProcessEventDispatcher({ store: new InMemoryEventStore() });
    const ctx = makeContext();
    const result = await new CreateProduct({ repository: repo, events }).execute(
      {
        name: 'Coolant Green',
        code: 'COOL-1',
        productType: 'LUBRICANT',
        unit: 'L',
        category: '  Coolant  ',
      },
      ctx,
    );
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.category).toBe('Coolant');
  });

  it('converts blank or whitespace category to null', async () => {
    const repo = new InMemoryProductRepo();
    const events = new InProcessEventDispatcher({ store: new InMemoryEventStore() });
    const ctx = makeContext();
    const result = await new CreateProduct({ repository: repo, events }).execute(
      { name: 'Grease', code: 'GR-1', productType: 'LUBRICANT', unit: 'kg', category: '   ' },
      ctx,
    );
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.category).toBeNull();
  });

  it('ignores categories from other organizations', async () => {
    const repo = new InMemoryProductRepo();
    const events = new InProcessEventDispatcher({ store: new InMemoryEventStore() });
    const ctxOrg1 = makeContext();
    const ctxOrg2: ExecutionContext = { ...makeContext(), organizationId: 'org-2' };

    await new CreateProduct({ repository: repo, events }).execute(
      {
        name: 'Grease Org2',
        code: 'GR-2',
        productType: 'LUBRICANT',
        unit: 'kg',
        category: 'Heavy Grease',
      },
      ctxOrg2,
    );

    const result = await new CreateProduct({ repository: repo, events }).execute(
      {
        name: 'Grease Org1',
        code: 'GR-1',
        productType: 'LUBRICANT',
        unit: 'kg',
        category: 'heavy grease',
      },
      ctxOrg1,
    );
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.category).toBe('heavy grease');
  });

  it('import path: 3 sequential creates with different cases resolve to the first spelling', async () => {
    const repo = new InMemoryProductRepo();
    const events = new InProcessEventDispatcher({ store: new InMemoryEventStore() });
    const ctx = makeContext();

    const r1 = await new CreateProduct({ repository: repo, events }).execute(
      { name: 'P1', code: 'P1', productType: 'LUBRICANT', unit: 'L', category: 'engine oil' },
      ctx,
    );
    const r2 = await new CreateProduct({ repository: repo, events }).execute(
      { name: 'P2', code: 'P2', productType: 'LUBRICANT', unit: 'L', category: 'ENGINE OIL' },
      ctx,
    );
    const r3 = await new CreateProduct({ repository: repo, events }).execute(
      { name: 'P3', code: 'P3', productType: 'LUBRICANT', unit: 'L', category: 'Engine Oil' },
      ctx,
    );

    expect(r1.success && r2.success && r3.success).toBe(true);
    if (r1.success && r2.success && r3.success) {
      expect(r1.data.category).toBe('engine oil');
      expect(r2.data.category).toBe('engine oil');
      expect(r3.data.category).toBe('engine oil');
    }
  });
});

describe('UpdateProduct', () => {
  it('archives a product via isActive=false and emits PRODUCT_UPDATED', async () => {
    const repo = new InMemoryProductRepo();
    const store = new InMemoryEventStore();
    const events = new InProcessEventDispatcher({ store });
    const ctx = makeContext();
    const created = await new CreateProduct({ repository: repo, events }).execute(
      { name: 'Coolant', code: 'LUB-COOL', productType: 'LUBRICANT', unit: 'pc' },
      ctx,
    );
    const id = created.success ? created.data.id : '';

    const result = await new UpdateProduct({ repository: repo, events }).execute(
      { id, isActive: false },
      ctx,
    );

    expect(result.success).toBe(true);
    if (result.success) expect(result.data.isActive).toBe(false);
    expect(store.events.some((e) => e.eventType === BusinessEvents.PRODUCT_UPDATED)).toBe(true);
  });

  it('canonicalises category to existing spelling when another product holds it', async () => {
    const repo = new InMemoryProductRepo();
    const events = new InProcessEventDispatcher({ store: new InMemoryEventStore() });
    const ctx = makeContext();
    await new CreateProduct({ repository: repo, events }).execute(
      { name: 'P1', code: 'P1', productType: 'LUBRICANT', unit: 'L', category: 'Engine Oil' },
      ctx,
    );
    const p2 = await new CreateProduct({ repository: repo, events }).execute(
      { name: 'P2', code: 'P2', productType: 'LUBRICANT', unit: 'L', category: 'Coolant' },
      ctx,
    );
    const p2Id = p2.success ? p2.data.id : '';

    const result = await new UpdateProduct({ repository: repo, events }).execute(
      { id: p2Id, category: 'engine oil' },
      ctx,
    );
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.category).toBe('Engine Oil');
  });

  it('allows a product that is the sole holder of a spelling to re-case itself', async () => {
    const repo = new InMemoryProductRepo();
    const events = new InProcessEventDispatcher({ store: new InMemoryEventStore() });
    const ctx = makeContext();
    const p1 = await new CreateProduct({ repository: repo, events }).execute(
      { name: 'P1', code: 'P1', productType: 'LUBRICANT', unit: 'L', category: 'Engine Oil' },
      ctx,
    );
    const p1Id = p1.success ? p1.data.id : '';

    const result = await new UpdateProduct({ repository: repo, events }).execute(
      { id: p1Id, category: 'engine oil' },
      ctx,
    );
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.category).toBe('engine oil');
  });

  it('clears category when updated with null or blank string', async () => {
    const repo = new InMemoryProductRepo();
    const events = new InProcessEventDispatcher({ store: new InMemoryEventStore() });
    const ctx = makeContext();
    const p1 = await new CreateProduct({ repository: repo, events }).execute(
      { name: 'P1', code: 'P1', productType: 'LUBRICANT', unit: 'L', category: 'Engine Oil' },
      ctx,
    );
    const p1Id = p1.success ? p1.data.id : '';

    const resNull = await new UpdateProduct({ repository: repo, events }).execute(
      { id: p1Id, category: null },
      ctx,
    );
    expect(resNull.success).toBe(true);
    if (resNull.success) expect(resNull.data.category).toBeNull();

    // Reset to category
    await new UpdateProduct({ repository: repo, events }).execute(
      { id: p1Id, category: 'Engine Oil' },
      ctx,
    );

    const resBlank = await new UpdateProduct({ repository: repo, events }).execute(
      { id: p1Id, category: '   ' },
      ctx,
    );
    expect(resBlank.success).toBe(true);
    if (resBlank.success) expect(resBlank.data.category).toBeNull();
  });

  it('leaves category untouched when omitted (undefined)', async () => {
    const repo = new InMemoryProductRepo();
    const events = new InProcessEventDispatcher({ store: new InMemoryEventStore() });
    const ctx = makeContext();
    const p1 = await new CreateProduct({ repository: repo, events }).execute(
      { name: 'P1', code: 'P1', productType: 'LUBRICANT', unit: 'L', category: 'Engine Oil' },
      ctx,
    );
    const p1Id = p1.success ? p1.data.id : '';

    const result = await new UpdateProduct({ repository: repo, events }).execute(
      { id: p1Id, name: 'P1 Renamed' },
      ctx,
    );
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe('P1 Renamed');
      expect(result.data.category).toBe('Engine Oil');
    }
  });
});

describe('ProductRepository.listCategories', () => {
  it('returns distinct non-null categories scoped to organization including archived products', async () => {
    const repo = new InMemoryProductRepo();
    await repo.save({
      id: 'p1',
      organizationId: 'org-1',
      name: 'P1',
      code: 'C1',
      productType: 'LUBRICANT',
      inventoryType: 'ITEM',
      stockTracked: true,
      isTaxable: true,
      taxCategory: 'GST',
      unit: 'L',
      brand: null,
      category: 'Engine Oil',
      sellingPrice: null,
      reorderLevel: null,
      varianceTolerancePct: '0.5',
      costBasis: null,
      taxConfig: {},
      isActive: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    await repo.save({
      id: 'p2',
      organizationId: 'org-1',
      name: 'P2',
      code: 'C2',
      productType: 'LUBRICANT',
      inventoryType: 'ITEM',
      stockTracked: true,
      isTaxable: true,
      taxCategory: 'GST',
      unit: 'L',
      brand: null,
      category: 'Coolant',
      sellingPrice: null,
      reorderLevel: null,
      varianceTolerancePct: '0.5',
      costBasis: null,
      taxConfig: {},
      isActive: false, // archived product
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    await repo.save({
      id: 'p3',
      organizationId: 'org-1',
      name: 'P3',
      code: 'C3',
      productType: 'LUBRICANT',
      inventoryType: 'ITEM',
      stockTracked: true,
      isTaxable: true,
      taxCategory: 'GST',
      unit: 'L',
      brand: null,
      category: null, // null category ignored
      sellingPrice: null,
      reorderLevel: null,
      varianceTolerancePct: '0.5',
      costBasis: null,
      taxConfig: {},
      isActive: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    await repo.save({
      id: 'p4',
      organizationId: 'org-2', // other org ignored
      name: 'P4',
      code: 'C4',
      productType: 'LUBRICANT',
      inventoryType: 'ITEM',
      stockTracked: true,
      isTaxable: true,
      taxCategory: 'GST',
      unit: 'L',
      brand: null,
      category: 'Grease',
      sellingPrice: null,
      reorderLevel: null,
      varianceTolerancePct: '0.5',
      costBasis: null,
      taxConfig: {},
      isActive: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    const categories = await repo.listCategories('org-1');
    expect(categories).toEqual(['Coolant', 'Engine Oil']);
  });
});

describe('Fuel category and reorder level (#727)', () => {
  const setup = () => {
    const repo = new InMemoryProductRepo();
    const events = new InProcessEventDispatcher({ store: new InMemoryEventStore() });
    return { repo, events, ctx: makeContext() };
  };
  const adBlue = {
    name: 'AdBlue 10 L',
    code: 'ADB-10',
    productType: 'ADDITIVE',
    unit: 'Nos',
  } as const;

  it('refuses Fuel as the category of a non-fuel product', async () => {
    const { repo, events, ctx } = setup();
    const result = await new CreateProduct({ repository: repo, events }).execute(
      { ...adBlue, category: ' fuel ' },
      ctx,
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe('VALIDATION_ERROR');
      expect(result.error.details).toMatchObject({ field: 'category' });
      expect(result.error.message).toBe(RESERVED_FUEL_CATEGORY_ERROR);
    }
  });

  it('lets a tank fuel carry the Fuel category', async () => {
    const { repo, events, ctx } = setup();
    const result = await new CreateProduct({ repository: repo, events }).execute(
      { name: 'Petrol', code: 'MS', productType: 'FUEL', unit: 'L', category: 'Fuel' },
      ctx,
    );
    expect(result.success).toBe(true);
  });

  it('refuses renaming a product to Fuel but still edits a legacy Fuel row', async () => {
    const { repo, events, ctx } = setup();
    const created = await new CreateProduct({ repository: repo, events }).execute(adBlue, ctx);
    const id = created.success ? created.data.id : '';
    const update = new UpdateProduct({ repository: repo, events });

    const refused = await update.execute({ id, category: 'Fuel' }, ctx);
    expect(refused.success).toBe(false);
    if (!refused.success) {
      expect(refused.error.code).toBe('VALIDATION_ERROR');
      expect(refused.error.details).toMatchObject({ field: 'category' });
      expect(refused.error.message).toBe(RESERVED_FUEL_CATEGORY_ERROR);
    }

    const legacy = await repo.findById(id, ctx.organizationId);
    await repo.save({ ...legacy!, category: 'Fuel' });
    expect((await update.execute({ id, sellingPrice: 450 }, ctx)).success).toBe(true);
  });

  it('stores, changes and clears the reorder level', async () => {
    const { repo, events, ctx } = setup();
    const created = await new CreateProduct({ repository: repo, events }).execute(
      { ...adBlue, reorderLevel: 6 },
      ctx,
    );
    expect(created.success && created.data.reorderLevel).toBe('6');
    const id = created.success ? created.data.id : '';
    const update = new UpdateProduct({ repository: repo, events });

    const changed = await update.execute({ id, reorderLevel: '12.5' }, ctx);
    expect(changed.success && changed.data.reorderLevel).toBe('12.5');
    const cleared = await update.execute({ id, reorderLevel: null }, ctx);
    expect(cleared.success && cleared.data.reorderLevel).toBeNull();
    const negative = await update.execute({ id, reorderLevel: -1 }, ctx);
    expect(negative.success).toBe(false);
    if (!negative.success) {
      expect(negative.error.code).toBe('VALIDATION_ERROR');
      expect(negative.error.details).toMatchObject({
        issues: { fieldErrors: { reorderLevel: expect.any(Array) } },
      });
    }
  });

  it('defaults, updates and validates varianceTolerancePct', async () => {
    const { repo, events, ctx } = setup();
    const created = await new CreateProduct({ repository: repo, events }).execute(adBlue, ctx);
    expect(created.success && created.data.varianceTolerancePct).toBe('0.5');
    const id = created.success ? created.data.id : '';

    const explicit = await new CreateProduct({ repository: repo, events }).execute(
      { ...adBlue, code: 'ADB-2', varianceTolerancePct: 1.5 },
      ctx,
    );
    expect(explicit.success && explicit.data.varianceTolerancePct).toBe('1.5');

    const fromString = await new CreateProduct({ repository: repo, events }).execute(
      { ...adBlue, code: 'ADB-3', varianceTolerancePct: '0.25' },
      ctx,
    );
    expect(fromString.success && fromString.data.varianceTolerancePct).toBe('0.25');

    const badCreate = await new CreateProduct({ repository: repo, events }).execute(
      { ...adBlue, code: 'ADB-4', varianceTolerancePct: 6 },
      ctx,
    );
    expect(badCreate.success).toBe(false);
    if (!badCreate.success) expect(badCreate.error.code).toBe('VALIDATION_ERROR');

    const update = new UpdateProduct({ repository: repo, events });

    const changed = await update.execute({ id, varianceTolerancePct: 1.25 }, ctx);
    expect(changed.success && changed.data.varianceTolerancePct).toBe('1.25');

    const reset = await update.execute({ id, varianceTolerancePct: null }, ctx);
    expect(reset.success && reset.data.varianceTolerancePct).toBe('0.5');

    for (const bad of [-0.1, 5.01, 0.005, 'abc']) {
      const invalid = await update.execute({ id, varianceTolerancePct: bad }, ctx);
      expect(invalid.success).toBe(false);
      if (!invalid.success) {
        expect(invalid.error.code).toBe('VALIDATION_ERROR');
      }
    }
  });
});
