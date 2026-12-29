import { describe, expect, it, vi } from 'vite-plus/test';
import {
  BusinessEvents,
  FixedClock,
  InMemoryEventStore,
  InProcessEventDispatcher,
  SequentialIdGenerator,
} from '../../../kernel/index.js';
import type { ExecutionContext } from '../../../kernel/index.js';
import type { BusinessDay } from '../../station-ops/business-days/index.js';
import type { Tank, TankRepository } from '../../station-setup/tanks/index.js';
import type { Product } from '../../station-setup/products/index.js';
import type { StockMovement } from '../ports.js';
import { RecordStockCount } from '../record-stock-count.js';
import { DecantationMeasurementService } from './measurement.js';
import { RecordDecantation } from './record-decantation.js';
import type {
  Decantation,
  DecantationPurchaseLink,
  DecantationRepository,
  DensityReadingRepository,
} from './ports.js';
import { partialFake } from '../../../__tests__/partial-fake.js';
import { repositoryShiftWriteGate } from '../../station-ops/shifts/__tests__/repository-shift-write-gate.js';

const mkDay = (id: string, date: string, status: 'OPEN' | 'CLOSED'): BusinessDay => ({
  id,
  organizationId: 'org-1',
  stationId: 'st-1',
  businessDate: date,
  status,
  openedBy: 'u',
  openedAt: '',
  closedBy: null,
  closedAt: null,
  createdAt: '',
  updatedAt: '',
});
const tank: Tank = {
  id: 't-ms',
  organizationId: 'org-1',
  stationId: 'st-1',
  name: 'MS-1',
  productId: 'ms',
  capacity: '20000',
  status: 'ACTIVE',
  createdAt: '',
  updatedAt: '',
};

function setup(
  opts: {
    days?: BusinessDay[];
    openShift?: boolean;
    sold?: number;
    closedShiftAt?: string;
    tankOrganizationId?: string;
  } = {},
) {
  const days = opts.days ?? [mkDay('bd-1', '2026-03-15', 'OPEN')];
  const current = days.find((d) => d.status === 'OPEN') ?? days[0];
  const store = new InMemoryEventStore();
  const events = new InProcessEventDispatcher({ store });
  const rows = new Map<string, Decantation>();
  const movements: StockMovement[] = [
    {
      id: 'm0',
      shiftId: null,
      businessDayId: current.id,
      productId: 'ms',
      tankId: 't-ms',
      movementType: 'OpeningBalance',
      quantity: '4000',
      referenceType: null,
      referenceId: null,
      notes: null,
      createdAt: '2026-03-01T00:00:00Z',
    },
  ];
  const links: DecantationPurchaseLink[] = [];
  const product = { id: 'ms', organizationId: 'org-1', costBasis: '90' as string | null };
  const tankRow = { ...tank, organizationId: opts.tankOrganizationId ?? tank.organizationId };
  const products = {
    findById: vi.fn(async (id: string, organizationId: string) =>
      id === product.id && organizationId === product.organizationId
        ? partialFake<Product>(product)
        : null,
    ),
    updateCostBasis: vi.fn(async (id: string, c: string, organizationId: string) => {
      if (id === product.id && organizationId === product.organizationId) product.costBasis = c;
    }),
  };
  const tankLookup = vi.fn(async (id: string, organizationId: string) =>
    id === tankRow.id && organizationId === tankRow.organizationId ? tankRow : null,
  );
  const tanks = { findById: tankLookup, findByIdForUpdate: tankLookup };
  const variances: unknown[] = [];

  const decantations = partialFake<DecantationRepository>({
    findById: async (_o: string, id: string) => rows.get(id) ?? null,
    insert: async (d: Decantation) => void rows.set(d.id, structuredClone(d)),
    replace: async (d: Decantation) => void rows.set(d.id, structuredClone(d)),
    list: async () => [...rows.values()],
    findPendingForTank: async (_o: string, _s: string, tankId: string) =>
      [...rows.values()]
        .filter((d) => d.status !== 'DRAFT')
        .filter((d) =>
          d.lines.some((l) => l.tankId === tankId && l.status === 'PENDING_MEASUREMENT'),
        )
        .map((d) => structuredClone(d)),
    updateMeasurement: async (d: Decantation) => void rows.set(d.id, structuredClone(d)),
  });
  const movementsRepo = {
    save: async (m: StockMovement) => void movements.push(m),
    saveMany: async (ms: StockMovement[]) => void movements.push(...ms),
    currentQuantityForTank: async (id: string) =>
      movements.filter((m) => m.tankId === id).reduce((s, m) => s + Number(m.quantity), 0),
    currentQuantityForProduct: async (_o: string, id: string) =>
      movements.filter((m) => m.productId === id).reduce((s, m) => s + Number(m.quantity), 0),
  };
  const service = new DecantationMeasurementService({
    decantations,
    links: {
      listForPurchaseProduct: async (_o, p, prod) =>
        links.filter((l) => l.purchaseId === p && l.productId === prod),
      listForDecantation: async (_o, id) => links.filter((l) => l.decantationId === id),
      updateVariance: async (l) =>
        void Object.assign(
          links.find((x) => x.id === l.id)!,
          l,
        ),
      invoiceLine: async () => ({ quantity: 12000, value: 12000 * 100 }),
    },
    movements: movementsRepo,
    products,
    sales: { litresSoldBetween: async () => opts.sold ?? 0 },
    events,
  });
  const businessDays = {
    findById: async (id: string) => days.find((d) => d.id === id) ?? null,
    findByStationAndDate: async (_o: string, _s: string, date: string) =>
      days.find((d) => d.businessDate === date) ?? null,
    lockStation: async () => {},
    lockById: async () => {},
    lockByStationAndDate: async () => {},
    save: async () => {},
  } as never;
  const record = new RecordDecantation({
    decantations,
    densityReadings: partialFake<DensityReadingRepository>({ saveMany: async () => {} }),
    tanks: partialFake<TankRepository>(tanks),
    businessDays,
    docNumbers: { next: async () => 'DEC-000001' },
    events,
    measurement: service,
  });
  // The Shift a closing dip names: closed at `closedShiftAt`, on today's day.
  const closedShift = opts.closedShiftAt
    ? {
        id: 'sh-0',
        organizationId: 'org-1',
        stationId: 'st-1',
        businessDayId: current.id,
        status: 'CLOSED',
        closedAt: opts.closedShiftAt,
      }
    : null;
  const findShift = async (id: string) => (closedShift?.id === id ? closedShift : null) as never;
  const shifts = {
    listOpenByStation: async () => (opts.openShift ? [{ id: 'sh-1' }, { id: 'sh-2' }] : []),
    findById: findShift,
    findByIdWithoutLock: findShift,
  } as never;
  const count = new RecordStockCount({
    references: { exists: async () => true },
    movements: movementsRepo,
    variances: { save: async (v) => void variances.push(v), existsForShift: async () => false },
    tanks: partialFake<TankRepository>(tanks),
    shifts,
    businessDays,
    shiftWriteGate: repositoryShiftWriteGate({ shifts, businessDays }),
    events,
    decantationMeasurement: service,
  });
  const ctx = (now = '2026-03-15T10:00:00Z'): ExecutionContext => ({
    organizationId: 'org-1',
    stationId: 'st-1',
    businessDayId: null,
    actorId: 'u',
    correlationId: null,
    timeZone: 'UTC',
    businessDayStartsAt: '00:00',
    clock: new FixedClock(new Date(now)),
    ids: new SequentialIdGenerator('i'),
  });
  const stock = () => movementsRepo.currentQuantityForTank('t-ms');
  return {
    record,
    count,
    service,
    ctx,
    rows,
    movements,
    links,
    product,
    products,
    tanks,
    store,
    stock,
    variances,
  };
}

const cmd = (line: Record<string, unknown> = {}) => ({
  stationId: 'st-1',
  tankerNumber: 'KA01',
  lines: [{ tankId: 't-ms', beforeDip: 4000, ...line }],
});

describe('measurement: after dip path', () => {
  it.each(['Decantation', 'Tank Dip'])(
    '%s refuses a foreign Tank through the tenant-aware lookup, without recording anything (#716)',
    async (path) => {
      const t = setup({ tankOrganizationId: 'org-2' });
      const before = structuredClone({
        movements: t.movements,
        links: t.links,
        product: t.product,
        variances: t.variances,
      });
      const result =
        path === 'Decantation'
          ? await t.record.execute(cmd({ afterDip: 15900 }), t.ctx())
          : await t.count.execute(
              { stationId: 'st-1', tankId: 't-ms', actualQuantity: 15900 },
              t.ctx(),
            );
      expect(result).toMatchObject({ success: false, error: { code: 'NOT_FOUND' } });
      expect(t.tanks.findById).toHaveBeenCalledWith('t-ms', 'org-1');
      expect(await t.tanks.findById.mock.results[0]!.value).toBeNull();
      expect({
        movements: t.movements,
        links: t.links,
        product: t.product,
        variances: t.variances,
      }).toEqual(before);
      expect([...t.rows.values()]).toEqual([]);
      expect(t.store.events).toEqual([]);
      expect(t.products.updateCostBasis).not.toHaveBeenCalled();
    },
  );
  it('posts a Decantation movement on the current day and marks MEASURED', async () => {
    const t = setup();
    const r = await t.record.execute(cmd({ afterDip: 15500, salesDuring: 500 }), t.ctx());
    if (!r.success) throw new Error(JSON.stringify(r.error));
    const d = r.data.decantation;
    expect(d.status).toBe('MEASURED');
    expect(d.lines[0]).toMatchObject({
      status: 'MEASURED',
      receivedQty: 12000,
      measuredBy: 'AFTER_DIP',
    });
    const m = t.movements.find((x) => x.movementType === 'Decantation')!;
    expect(m).toMatchObject({
      quantity: '12000',
      tankId: 't-ms',
      businessDayId: 'bd-1',
      referenceType: 'decantation_tank_line',
      referenceId: d.lines[0].id,
    });
    expect(await t.stock()).toBe(16000);
    const types = t.store.events.map((e) => e.eventType);
    expect(types).toContain(BusinessEvents.STOCK_MOVEMENT_RECORDED);
    expect(t.rows.get(d.id)!.status).toBe('MEASURED');
  });

  it('a pending line adds no stock', async () => {
    const t = setup();
    const r = await t.record.execute(cmd(), t.ctx());
    expect(r.success && r.data.decantation.status).toBe('PENDING_MEASUREMENT');
    expect(t.movements.some((x) => x.movementType === 'Decantation')).toBe(false);
    expect(await t.stock()).toBe(4000);
  });

  it('an after dip below the before dip saves and leaves the line pending (never blocks)', async () => {
    const t = setup();
    const r = await t.record.execute(cmd({ afterDip: 3000 }), t.ctx());
    if (!r.success) throw new Error(JSON.stringify(r.error));
    expect(r.data.decantation.lines[0].status).toBe('PENDING_MEASUREMENT');
    expect(t.movements.some((x) => x.movementType === 'Decantation')).toBe(false);
    expect(r.data.warnings).toContainEqual(
      expect.objectContaining({
        code: 'AFTER_DIP_BELOW_BEFORE',
        tankLineId: r.data.decantation.lines[0].id,
      }),
    );
  });

  it('a draft never measures', async () => {
    const t = setup();
    await t.record.execute({ ...cmd({ afterDip: 9000 }), draft: true }, t.ctx());
    expect(t.movements).toHaveLength(1);
  });

  it('adds an after dip to a Decantation on a sealed day, booking on the open day', async () => {
    const t = setup({
      days: [mkDay('bd-1', '2026-03-15', 'OPEN')],
    });
    const created = await t.record.execute(cmd(), t.ctx());
    if (!created.success) throw new Error('create');
    const d = created.data.decantation;
    // Day 1 is sealed and day 2 opens.
    const days = [mkDay('bd-1', '2026-03-15', 'CLOSED'), mkDay('bd-2', '2026-03-16', 'OPEN')];
    const t2 = setup({ days });
    t2.rows.set(d.id, structuredClone(d));
    const r = await t2.record.execute(
      {
        ...cmd({ afterDip: 9000, beforeDip: 1, tankId: 't-ms' }),
        decantationId: d.id,
        tankerNumber: 'CHANGED',
      },
      t2.ctx('2026-03-16T08:00:00Z'),
    );
    if (!r.success) throw new Error(JSON.stringify(r.error));
    expect(r.data.decantation.tankerNumber).toBe('KA01'); // sealed fields untouched
    expect(r.data.decantation.lines[0].beforeDip).toBe(4000);
    expect(r.data.decantation.lines[0].receivedQty).toBe(5000);
    const m = t2.movements.find((x) => x.movementType === 'Decantation')!;
    expect(m.businessDayId).toBe('bd-2');
    expect(r.data.decantation.businessDayId).toBe('bd-1');

    // Nothing but an after dip may change on a sealed day.
    const again = await t2.record.execute(
      { ...cmd(), decantationId: d.id },
      t2.ctx('2026-03-16T08:00:00Z'),
    );
    expect(again.success).toBe(false);
  });
});

describe('measurement: tank dip path', () => {
  it('resolves the pending line before expected is read: no double count', async () => {
    const t = setup({ sold: 300 });
    const created = await t.record.execute(cmd(), t.ctx());
    if (!created.success) throw new Error('create');
    // Book 4000; tanker brought 12000, 300 sold since: tank now holds 15700.
    const r = await t.count.execute(
      { stationId: 'st-1', tankId: 't-ms', actualQuantity: 15700 },
      t.ctx('2026-03-15T18:00:00Z'),
    );
    if (!r.success) throw new Error(JSON.stringify(r.error));
    expect(r.data.expectedQuantity).toBe(16000); // 4000 + 12000 received
    expect(r.data.varianceQuantity).toBe(-300); // only the unbooked sales remain
    const line = t.rows.get(created.data.decantation.id)!.lines[0];
    expect(line).toMatchObject({ status: 'MEASURED', receivedQty: 12000, measuredBy: 'TANK_DIP' });
    expect(t.rows.get(created.data.decantation.id)!.status).toBe('MEASURED');
    expect(line.measurementRefId).toBe(r.data.variance.id);
    expect(t.movements.filter((m) => m.movementType === 'Decantation')).toHaveLength(1);
  });

  it('leaves the line pending while a shift is open', async () => {
    const t = setup({ openShift: true });
    const created = await t.record.execute(cmd(), t.ctx());
    if (!created.success) throw new Error('create');
    await t.count.execute({ stationId: 'st-1', tankId: 't-ms', actualQuantity: 15700 }, t.ctx());
    expect(t.rows.get(created.data.decantation.id)!.lines[0].status).toBe('PENDING_MEASUREMENT');
    expect(t.movements.some((m) => m.movementType === 'Decantation')).toBe(false);
  });

  it('warns (never blocks) when a dip is taken with a shift open and lines pending', async () => {
    const t = setup({ openShift: true });
    const created = await t.record.execute(cmd(), t.ctx());
    if (!created.success) throw new Error('create');
    const r = await t.count.execute(
      { stationId: 'st-1', tankId: 't-ms', actualQuantity: 15700 },
      t.ctx(),
    );
    if (!r.success) throw new Error('count');
    expect(r.data.warnings).toEqual([
      expect.objectContaining({
        code: 'DECANTATION_PENDING_OPEN_SHIFT',
        documentNumbers: [created.data.decantation.documentNumber],
      }),
    ]);
  });

  // #494: at a station running back-to-back shifts the next Shift is often
  // open by the time the closing dip is saved.
  describe('closing dip of a closed Shift, next Shift already open', () => {
    const closingDip = (actualQuantity: number) => ({
      stationId: 'st-1',
      tankId: 't-ms',
      actualQuantity,
      shiftId: 'sh-0',
    });

    it('measures a tanker unloaded before that Shift closed', async () => {
      const t = setup({ openShift: true, closedShiftAt: '2026-03-15T14:00:00Z', sold: 300 });
      const created = await t.record.execute(cmd(), t.ctx('2026-03-15T09:00:00Z'));
      if (!created.success) throw new Error('create');
      const r = await t.count.execute(closingDip(15700), t.ctx('2026-03-15T14:05:00Z'));
      if (!r.success) throw new Error(JSON.stringify(r.error));
      const line = t.rows.get(created.data.decantation.id)!.lines[0];
      // 15,700 − 4,000 + 300 sold up to the close
      expect(line).toMatchObject({
        status: 'MEASURED',
        receivedQty: 12000,
        measuredBy: 'TANK_DIP',
      });
      expect(r.data.warnings).toEqual([]);
    });

    it('leaves a tanker unloaded after that Shift closed pending, with the warning', async () => {
      const t = setup({ openShift: true, closedShiftAt: '2026-03-15T14:00:00Z' });
      const created = await t.record.execute(cmd(), t.ctx('2026-03-15T15:00:00Z'));
      if (!created.success) throw new Error('create');
      const r = await t.count.execute(closingDip(15700), t.ctx('2026-03-15T16:00:00Z'));
      if (!r.success) throw new Error('count');
      expect(t.rows.get(created.data.decantation.id)!.lines[0].status).toBe('PENDING_MEASUREMENT');
      expect(r.data.warnings).toEqual([
        expect.objectContaining({
          code: 'DECANTATION_PENDING_OPEN_SHIFT',
          documentNumbers: [created.data.decantation.documentNumber],
        }),
      ]);
    });

    it('ends the earlier tanker where the later one began, never at the dip', async () => {
      const t = setup({ openShift: true, closedShiftAt: '2026-03-15T14:00:00Z' });
      const early = await t.record.execute(cmd(), t.ctx('2026-03-15T09:00:00Z'));
      const late = await t.record.execute(cmd({ beforeDip: 15000 }), {
        ...t.ctx('2026-03-15T15:00:00Z'),
        ids: new SequentialIdGenerator('late'),
      });
      if (!early.success || !late.success) throw new Error('create');
      await t.count.execute(closingDip(26000), t.ctx('2026-03-15T16:00:00Z'));
      const earlyLine = t.rows.get(early.data.decantation.id)!.lines[0];
      // 15,000 (the later tanker's before dip) − 4,000, not 26,000 − 4,000
      expect(earlyLine).toMatchObject({ status: 'MEASURED', receivedQty: 11000 });
      expect(t.rows.get(late.data.decantation.id)!.lines[0].status).toBe('PENDING_MEASUREMENT');
    });
  });

  it('has no warning when nothing is pending', async () => {
    const t = setup({ openShift: true });
    const r = await t.count.execute(
      { stationId: 'st-1', tankId: 't-ms', actualQuantity: 15700 },
      t.ctx(),
    );
    if (!r.success) throw new Error('count');
    expect(r.data.warnings).toEqual([]);
  });
});

describe('invoice variance and WAC', () => {
  const link = (d: Decantation): DecantationPurchaseLink => ({
    id: 'lk-1',
    organizationId: 'org-1',
    stationId: 'st-1',
    decantationId: d.id,
    purchaseId: 'p-1',
    productId: 'ms',
    receivedQty: null,
    invoiceQty: null,
    varianceQty: null,
    varianceComputedAt: null,
  });

  it('settlement refuses a foreign Product lookup without a cost write (#716)', async () => {
    const t = setup();
    const created = await t.record.execute(cmd({ afterDip: 15900 }), t.ctx());
    if (!created.success) throw new Error('create');
    t.links.push(link(created.data.decantation));
    t.product.organizationId = 'org-2';
    const before = structuredClone({
      product: t.product,
      movements: t.movements,
      events: t.store.events,
    });
    await t.service.settleInvoice(t.ctx(), { purchaseId: 'p-1', productId: 'ms' });
    expect(t.products.findById).toHaveBeenLastCalledWith('ms', 'org-1');
    expect(await t.products.findById.mock.results.at(-1)!.value).toBeNull();
    expect(t.products.updateCostBasis).not.toHaveBeenCalled();
    expect({ product: t.product, movements: t.movements, events: t.store.events }).toEqual(before);
  });

  it('the Product cost port refuses a foreign write even when called directly (#716)', async () => {
    const t = setup();
    const before = { ...t.product };
    await t.products.updateCostBasis('ms', '999', 'org-2');
    expect(t.product).toEqual(before);
    expect(await t.products.findById('ms', 'org-2')).toBeNull();
    expect(await t.products.findById('missing', 'org-1')).toBeNull();
  });

  it('shows a short variance and moves WAC once the invoice lines are measured', async () => {
    const t = setup();
    const created = await t.record.execute(cmd(), t.ctx());
    if (!created.success) throw new Error('create');
    t.links.push(link(created.data.decantation));
    // pending: nothing settled
    await t.service.settleInvoice(t.ctx(), { purchaseId: 'p-1', productId: 'ms' });
    expect(t.links[0].varianceComputedAt).toBeNull();

    await t.record.execute(
      {
        ...cmd({ id: created.data.decantation.lines[0].id, afterDip: 15900 }),
        decantationId: created.data.decantation.id,
      },
      t.ctx(),
    );
    expect(t.links[0]).toMatchObject({ receivedQty: 11900, invoiceQty: 12000, varianceQty: -100 });
    expect(t.links[0].varianceComputedAt).not.toBeNull();
    // on hand before receipt 4000 @90 + 1,200,000 over 15,900 L
    expect(Number(t.product.costBasis)).toBeCloseTo((4000 * 90 + 1_200_000) / 15900, 3);

    // idempotent: a second settle does not re-blend cost
    const cost = t.product.costBasis;
    await t.service.settleInvoice(t.ctx(), { purchaseId: 'p-1', productId: 'ms' });
    expect(t.product.costBasis).toBe(cost);
  });

  it('split delivery: a later-linked Decantation adds its litres at 0 value, once', async () => {
    const t = setup();
    const a = await t.record.execute(cmd(), t.ctx());
    if (!a.success) throw new Error('a');
    t.links.push(link(a.data.decantation));
    await t.record.execute(
      {
        ...cmd({ id: a.data.decantation.lines[0].id, afterDip: 10000 }),
        decantationId: a.data.decantation.id,
      },
      t.ctx(),
    );
    // first: (4000*90 + 1,200,000) / 10,000 L
    expect(Number(t.product.costBasis)).toBeCloseTo(156, 3);

    // second tanker measured while not yet linked
    const b = await t.record.execute(cmd({ beforeDip: 10000, afterDip: 16000 }), t.ctx());
    if (!b.success) throw new Error('b');
    expect(Number(t.product.costBasis)).toBeCloseTo(156, 3);
    t.links.push({ ...link(b.data.decantation), id: 'lk-2' });
    await t.service.settleInvoice(t.ctx(), { purchaseId: 'p-1', productId: 'ms' });
    // total cost = invoice value over all received: (4000*90 + 1,200,000) / 16,000
    expect(Number(t.product.costBasis)).toBeCloseTo((4000 * 90 + 1_200_000) / 16000, 3);
    expect(t.links.every((l) => l.varianceQty === 0)).toBe(true);

    const cost = t.product.costBasis;
    await t.service.settleInvoice(t.ctx(), { purchaseId: 'p-1', productId: 'ms' });
    expect(t.product.costBasis).toBe(cost);
  });

  describe('reversal on unlink / replace', () => {
    const settledFixture = async () => {
      const t = setup();
      const a = await t.record.execute(cmd(), t.ctx());
      if (!a.success) throw new Error('a');
      t.links.push(link(a.data.decantation));
      await t.record.execute(
        {
          ...cmd({ id: a.data.decantation.lines[0].id, afterDip: 15900 }),
          decantationId: a.data.decantation.id,
        },
        t.ctx(),
      );
      return { t, a: a.data.decantation };
    };
    const removeLink = (t: ReturnType<typeof setup>, id: string) =>
      void t.links.splice(
        t.links.findIndex((l) => l.id === id),
        1,
      );

    it('reversal refuses a foreign Product lookup without a cost write (#716)', async () => {
      const { t, a } = await settledFixture();
      t.product.organizationId = 'org-2';
      t.products.updateCostBasis.mockClear();
      const before = structuredClone({
        product: t.product,
        movements: t.movements,
        links: t.links,
        events: t.store.events,
      });
      await t.service.reverseLinkContribution(t.ctx(), {
        purchaseId: 'p-1',
        productId: 'ms',
        decantationId: a.id,
      });
      expect(t.products.findById).toHaveBeenLastCalledWith('ms', 'org-1');
      expect(await t.products.findById.mock.results.at(-1)!.value).toBeNull();
      expect(t.products.updateCostBasis).not.toHaveBeenCalled();
      expect({
        product: t.product,
        movements: t.movements,
        links: t.links,
        events: t.store.events,
      }).toEqual(before);
    });

    it('unlink then relink the same purchase leaves cost unchanged', async () => {
      const { t, a } = await settledFixture();
      const settledCost = Number(t.product.costBasis);
      await t.service.reverseLinkContribution(t.ctx(), {
        purchaseId: 'p-1',
        productId: 'ms',
        decantationId: a.id,
      });
      removeLink(t, 'lk-1');
      expect(Number(t.product.costBasis)).toBeCloseTo(90, 3);
      t.links.push(link(a));
      await t.service.settleInvoice(t.ctx(), { purchaseId: 'p-1', productId: 'ms' });
      expect(Number(t.product.costBasis)).toBeCloseTo(settledCost, 3);
    });

    it('replace A to B: cost reflects B only', async () => {
      const { t, a } = await settledFixture();
      await t.service.reverseLinkContribution(t.ctx(), {
        purchaseId: 'p-1',
        productId: 'ms',
        decantationId: a.id,
      });
      removeLink(t, 'lk-1');
      t.links.push({ ...link(a), id: 'lk-b', purchaseId: 'p-2' });
      await t.service.settleInvoice(t.ctx(), { purchaseId: 'p-2', productId: 'ms' });
      expect(Number(t.product.costBasis)).toBeCloseTo((4000 * 90 + 1_200_000) / 15900, 3);
    });

    it('split invoice: removing one link gives back only its share of the value', async () => {
      const t = setup();
      const a = await t.record.execute(cmd(), t.ctx());
      if (!a.success) throw new Error('a');
      t.links.push(link(a.data.decantation));
      await t.record.execute(
        {
          ...cmd({ id: a.data.decantation.lines[0].id, afterDip: 10000 }),
          decantationId: a.data.decantation.id,
        },
        t.ctx(),
      );
      const b = await t.record.execute(cmd({ beforeDip: 10000, afterDip: 16000 }), t.ctx());
      if (!b.success) throw new Error('b');
      t.links.push({ ...link(b.data.decantation), id: 'lk-2' });
      await t.service.settleInvoice(t.ctx(), { purchaseId: 'p-1', productId: 'ms' });
      await t.service.reverseLinkContribution(t.ctx(), {
        purchaseId: 'p-1',
        productId: 'ms',
        decantationId: b.data.decantation.id,
      });
      removeLink(t, 'lk-2');
      // 16,000 L total; b gives back 6,000 L and 6/12 of the invoice value
      expect(Number(t.product.costBasis)).toBeCloseTo((4000 * 90 + 1_200_000 / 2) / 10000, 3);
    });

    it('never drives cost negative', async () => {
      const { t, a } = await settledFixture();
      t.product.costBasis = '1';
      await t.service.reverseLinkContribution(t.ctx(), {
        purchaseId: 'p-1',
        productId: 'ms',
        decantationId: a.id,
      });
      expect(Number(t.product.costBasis)).toBe(0);
    });
  });

  it('a pending sibling clears stale variance so the invoice shows Settling', async () => {
    const { t, a } = await settledFixtureForPending();
    expect(a).toBeDefined();
    expect(t.links.find((l) => l.id === 'lk-1')).toMatchObject({
      receivedQty: null,
      varianceQty: null,
    });
    expect(t.links.find((l) => l.id === 'lk-1')?.varianceComputedAt).not.toBeNull();
  });
});

async function settledFixtureForPending() {
  const t = setup();
  const mk = (id: string, d: Decantation): DecantationPurchaseLink => ({
    id,
    organizationId: 'org-1',
    stationId: 'st-1',
    decantationId: d.id,
    purchaseId: 'p-1',
    productId: 'ms',
    receivedQty: null,
    invoiceQty: null,
    varianceQty: null,
    varianceComputedAt: null,
  });
  const a = await t.record.execute(cmd(), t.ctx());
  if (!a.success) throw new Error('a');
  t.links.push(mk('lk-1', a.data.decantation));
  await t.record.execute(
    {
      ...cmd({ id: a.data.decantation.lines[0].id, afterDip: 10000 }),
      decantationId: a.data.decantation.id,
    },
    t.ctx(),
  );
  const b = await t.record.execute(cmd({ beforeDip: 10000 }), t.ctx());
  if (!b.success) throw new Error('b');
  t.links.push(mk('lk-2', b.data.decantation));
  await t.service.settleInvoice(t.ctx(), { purchaseId: 'p-1', productId: 'ms' });
  return { t, a };
}
