import { describe, expect, it } from 'vite-plus/test';
import {
  FixedClock,
  InMemoryEventStore,
  InProcessEventDispatcher,
  SequentialIdGenerator,
  BusinessEvents,
} from '../../kernel/index.js';
import type { DocumentNumberGenerator, ExecutionContext } from '../../kernel/index.js';
import { AccountRepo, eventBus, officeCtx } from '../finance/__tests__/office.js';
import { RecordPurchase, RecordSupplierPayment } from './index.js';
import type {
  Purchase,
  PurchaseItem,
  PurchaseItemRepository,
  PurchaseRepository,
  SupplierTransaction,
  SupplierTransactionRepository,
  PurchaseStationLegalReader,
} from './index.js';
import type { StockMovement, StockMovementRepository } from '../inventory/index.js';
import type { Supplier, SupplierRepository } from '../crm/suppliers/index.js';
import type { Product, ProductRepository } from '../station-setup/products/index.js';
import type { Station } from '../station-setup/stations/index.js';
import type { Shift, ShiftRepository } from '../station-ops/shifts/index.js';
import type {
  BusinessDay,
  BusinessDayWriteRepository,
} from '../station-ops/business-days/index.js';
import { withRepositoryShiftWriteGate } from '../station-ops/shifts/__tests__/repository-shift-write-gate.js';

class PurchaseRepo implements PurchaseRepository {
  readonly rows: Purchase[] = [];
  async save(p: Purchase) {
    this.rows.push(p);
  }
}
class PurchaseItemRepo implements PurchaseItemRepository {
  readonly rows: PurchaseItem[] = [];
  async saveMany(items: PurchaseItem[]) {
    this.rows.push(...items);
  }
}
class SupplierTxnRepo implements SupplierTransactionRepository {
  readonly rows: SupplierTransaction[] = [];
  async save(t: SupplierTransaction) {
    this.rows.push(t);
  }
}
class StockRepo implements StockMovementRepository {
  readonly movements: StockMovement[] = [];
  constructor(private readonly onHand = 0) {}
  async save(m: StockMovement) {
    this.movements.push(m);
  }
  async saveMany(m: StockMovement[]) {
    this.movements.push(...m);
  }
  async currentQuantityForTank() {
    return 0;
  }
  async currentQuantityForProduct() {
    return this.onHand;
  }
}
class SupplierRepo implements SupplierRepository {
  constructor(readonly rows: Supplier[]) {}
  async findById(id: string, organizationId: string) {
    return this.rows.find((r) => r.id === id && r.organizationId === organizationId) ?? null;
  }
  async save() {}
  async existsByName() {
    return false;
  }
  async listByOrganization() {
    return this.rows;
  }
}
class ProductRepo implements ProductRepository {
  constructor(readonly rows: Product[]) {}
  async findById(id: string, organizationId: string) {
    return this.rows.find((r) => r.id === id && r.organizationId === organizationId) ?? null;
  }
  async save() {}
  async existsByCode() {
    return false;
  }
  async listByOrganization() {
    return this.rows;
  }
  async listCategories(orgId?: string, excludeProductId?: string): Promise<string[]> {
    const set = new Set<string>();
    for (const r of this.rows) {
      if ((!orgId || r.organizationId === orgId) && r.id !== excludeProductId && r.category) {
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
class StationLegalReader implements PurchaseStationLegalReader {
  constructor(readonly rows: Station[]) {}
  async findStateCode(organizationId: string, id: string) {
    const station = this.rows.find((r) => r.id === id && r.organizationId === organizationId);
    return station ? { stateCode: null } : null;
  }
}
class ShiftRepo implements ShiftRepository {
  async listOpenByStation() {
    return [];
  }
  constructor(readonly rows: Shift[]) {}
  async findById(id: string) {
    return this.rows.find((r) => r.id === id) ?? null;
  }
  async findByIdWithoutLock(id: string) {
    return this.findById(id);
  }
  async save() {}
  async findOpenByStation() {
    return null;
  }
  async addStaffAssignments() {}
  async addTerminalLinks() {}
}
class BdRepo implements BusinessDayWriteRepository {
  constructor(readonly rows: BusinessDay[]) {}
  async findById(id: string) {
    return this.rows.find((r) => r.id === id) ?? null;
  }
  async save() {}
  async findOpenByStation(orgId: string, stationId: string) {
    return (
      this.rows.find(
        (r) => r.organizationId === orgId && r.stationId === stationId && r.status === 'OPEN',
      ) ?? null
    );
  }
  async findByStationAndDate(orgId: string, stationId: string, date: string) {
    return (
      this.rows.find(
        (r) => r.organizationId === orgId && r.stationId === stationId && r.businessDate === date,
      ) ?? null
    );
  }
  async lockStation() {}
  async lockById() {}
  async lockByStationAndDate() {}
}
const docNumbers: DocumentNumberGenerator = {
  async next() {
    return 'PUR-000001';
  },
};

function ctx(): ExecutionContext {
  return {
    organizationId: 'org-1',
    stationId: 'st-1',
    businessDayId: null,
    actorId: 'u',
    correlationId: null,
    clock: new FixedClock(new Date('2026-03-15T10:00:00Z')),
    ids: new SequentialIdGenerator('p'),
  };
}
function supplier(): Supplier {
  return {
    id: 'sup-1',
    organizationId: 'org-1',
    stationId: null,
    name: 'IOCL',
    phone: null,
    creditDays: null,
    metadata: null,
    isActive: true,
    createdAt: '',
    updatedAt: '',
  };
}
function fuelProduct(): Product {
  return {
    id: 'petrol-1',
    organizationId: 'org-1',
    name: 'Petrol',
    code: 'MS',
    productType: 'FUEL',
    inventoryType: 'BULK',
    stockTracked: true,
    isTaxable: false,
    taxCategory: 'FUEL_VAT',
    unit: 'Liters',
    brand: null,
    category: null,
    sellingPrice: null,
    reorderLevel: null,
    varianceTolerancePct: '0.5',
    costBasis: '0',
    taxConfig: {},
    isActive: true,
    createdAt: '',
    updatedAt: '',
  };
}
function lubeProduct(): Product {
  return {
    id: 'lube-1',
    organizationId: 'org-1',
    name: 'Engine Oil',
    code: 'EO',
    productType: 'LUBRICANT',
    inventoryType: 'ITEM',
    stockTracked: true,
    isTaxable: true,
    taxCategory: 'GST',
    unit: 'Litre',
    brand: null,
    category: null,
    sellingPrice: null,
    reorderLevel: null,
    varianceTolerancePct: '0.5',
    costBasis: '0',
    taxConfig: { gst_rate: 18 },
    isActive: true,
    createdAt: '',
    updatedAt: '',
  };
}
function station(): Station {
  return {
    id: 'st-1',
    organizationId: 'org-1',
    name: 'St',
    code: 'ST',
    address: null,
    phone: null,
    settings: {},
    onboardingStatus: 'READY_FOR_OPERATIONS',
    isActive: true,
    createdAt: '',
    updatedAt: '',
  };
}
function bday(): BusinessDay {
  return {
    id: 'bd-9',
    organizationId: 'org-1',
    stationId: 'st-1',
    businessDate: '2026-03-15',
    status: 'OPEN',
    openedBy: 'u',
    openedAt: '',
    closedBy: null,
    closedAt: null,
    createdAt: '',
    updatedAt: '',
  };
}

describe('RecordPurchase', () => {
  it('rejects product stock purchases on a closed Business Day before writing anything', async () => {
    const purchases = new PurchaseRepo();
    const items = new PurchaseItemRepo();
    const stock = new StockRepo();
    const supplierTxns = new SupplierTxnRepo();
    const store = new InMemoryEventStore();
    const result = await new RecordPurchase(
      withRepositoryShiftWriteGate({
        purchases,
        purchaseItems: items,
        stock,
        supplierTxns,
        suppliers: new SupplierRepo([supplier()]),
        products: new ProductRepo([lubeProduct()]),
        references: { exists: async () => true },
        stationLegal: new StationLegalReader([station()]),
        shifts: new ShiftRepo([]),
        businessDays: new BdRepo([
          { ...bday(), status: 'CLOSED', closedAt: '2026-03-15T09:00:00Z' },
        ]),
        docNumbers,
        events: new InProcessEventDispatcher({ store }),
      }),
    ).execute(
      {
        supplierId: 'sup-1',
        productId: 'lube-1',
        quantity: 5000,
        unitPrice: 90,
        stationId: 'st-1',
      },
      ctx(),
    );

    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.code).toBe('INVARIANT_VIOLATION');
    expect(purchases.rows).toHaveLength(0);
    expect(items.rows).toHaveLength(0);
    expect(stock.movements).toHaveLength(0);
    expect(supplierTxns.rows).toHaveLength(0);
    expect(store.events).toHaveLength(0);
  });

  it('records fuel purchases on the Entry Date without stock or WAC changes', async () => {
    const purchases = new PurchaseRepo();
    const stock = new StockRepo();
    const supplierTxns = new SupplierTxnRepo();
    const store = new InMemoryEventStore();
    const result = await new RecordPurchase(
      withRepositoryShiftWriteGate({
        purchases,
        stock,
        supplierTxns,
        suppliers: new SupplierRepo([supplier()]),
        purchaseItems: new PurchaseItemRepo(),
        products: new ProductRepo([fuelProduct()]),
        references: { exists: async () => true },
        stationLegal: new StationLegalReader([station()]),
        shifts: new ShiftRepo([]),
        businessDays: new BdRepo([bday()]),
        docNumbers,
        events: new InProcessEventDispatcher({ store }),
      }),
    ).execute(
      {
        supplierId: 'sup-1',
        lines: [{ productId: 'petrol-1', quantity: 5000, unitPrice: 90, invoiceDensity: 842.25 }],
        invoiceNumber: 'INV-1',
        stationId: 'st-1',
        transactionDate: '2026-03-14',
      },
      ctx(),
    );
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.purchase.amount).toBe('450000');
      expect(result.data.purchase).not.toHaveProperty('shiftId');
      expect(result.data.purchase.businessDayId).toBeNull();
      expect(result.data.purchase.entryDate).toBe('2026-03-14');
      expect(result.data.items[0].invoiceDensity).toBe('842.25');
    }
    expect(stock.movements).toHaveLength(0);
    expect(supplierTxns.rows[0].transactionType).toBe('Purchase');
    // The payable moves no money and is dated on the purchase's Entry Date.
    expect(supplierTxns.rows[0].fundingAccountId).toBeNull();
    expect(supplierTxns.rows[0].entryDate).toBe('2026-03-14');
    expect(store.events.map((e) => e.eventType)).not.toContain(BusinessEvents.GOODS_RECEIVED);
    expect(store.events.every((event) => event.businessDayId === null)).toBe(true);
    expect(
      store.events.every(
        (event) => (event.payload as { entryDate?: string }).entryDate === '2026-03-14',
      ),
    ).toBe(true);
  });

  it('rejects a Fuel Purchase with a future Entry Date', async () => {
    const result = await new RecordPurchase(
      withRepositoryShiftWriteGate({
        purchases: new PurchaseRepo(),
        purchaseItems: new PurchaseItemRepo(),
        stock: new StockRepo(),
        supplierTxns: new SupplierTxnRepo(),
        suppliers: new SupplierRepo([supplier()]),
        products: new ProductRepo([fuelProduct()]),
        references: { exists: async () => true },
        stationLegal: new StationLegalReader([station()]),
        shifts: new ShiftRepo([]),
        businessDays: new BdRepo([bday()]),
        docNumbers,
        events: new InProcessEventDispatcher({ store: new InMemoryEventStore() }),
      }),
    ).execute(
      {
        supplierId: 'sup-1',
        stationId: 'st-1',
        transactionDate: '2026-03-16',
        lines: [{ productId: 'petrol-1', quantity: 10, unitPrice: 90 }],
      },
      ctx(),
    );
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.message).toBe('entryDate cannot be in the future');
  });

  const yesterdayShift: Shift = {
    id: 'sh-1',
    organizationId: 'org-1',
    stationId: 'st-1',
    businessDayId: 'bd-8',
    shiftTemplateId: 't',
    status: 'OPEN',
    openedBy: 'u',
    openedAt: '',
    closedBy: null,
    closedAt: null,
    lockedAt: null,
    openingCash: '0',
    closingCash: null,
    createdAt: '',
    updatedAt: '',
  };
  const twoDays = () => [{ ...bday(), id: 'bd-8', businessDate: '2026-03-14' }, bday()];
  const recordWith = (cmd: Record<string, unknown>, context: ExecutionContext) =>
    new RecordPurchase(
      withRepositoryShiftWriteGate({
        purchases: new PurchaseRepo(),
        stock: new StockRepo(),
        supplierTxns: new SupplierTxnRepo(),
        suppliers: new SupplierRepo([supplier()]),
        purchaseItems: new PurchaseItemRepo(),
        products: new ProductRepo([fuelProduct()]),
        references: { exists: async () => true },
        stationLegal: new StationLegalReader([station()]),
        shifts: new ShiftRepo([yesterdayShift]),
        businessDays: new BdRepo(twoDays()),
        docNumbers,
        events: new InProcessEventDispatcher({ store: new InMemoryEventStore() }),
      }),
    ).execute(
      {
        supplierId: 'sup-1',
        productId: 'petrol-1',
        quantity: 1000,
        unitPrice: 90,
        ...cmd,
      },
      context,
    );

  it('defaults fuel to the station calendar date from the context station', async () => {
    const result = await recordWith({}, ctx());
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.purchase.businessDayId).toBeNull();
      expect(result.data.purchase.entryDate).toBe('2026-03-15');
      expect(result.data.purchase).not.toHaveProperty('shiftId');
    }
  });

  // Purchases never carry a Shift (#312): a stale shiftId no longer locates the
  // station, and is never stored.
  it('requires a station even when a shiftId is sent', async () => {
    const result = await recordWith({ shiftId: 'sh-1' }, {
      ...ctx(),
      stationId: null,
    } as ExecutionContext);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.message).toBe('stationId is required');
  });

  it('ignores a shiftId sent alongside a station', async () => {
    const result = await recordWith(
      { stationId: 'st-1', shiftId: 'sh-1', transactionDate: '2026-03-15' },
      ctx(),
    );
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.purchase.businessDayId).toBeNull();
      expect(result.data.purchase.entryDate).toBe('2026-03-15');
      expect(result.data.purchase).not.toHaveProperty('shiftId');
    }
  });

  it('updates product cost basis as a weighted average of stock and purchase', async () => {
    const products = new ProductRepo([{ ...lubeProduct(), costBasis: '88' }]);
    const stock = new StockRepo(10000); // 10,000 L already on hand @ ₹88
    const result = await new RecordPurchase(
      withRepositoryShiftWriteGate({
        purchases: new PurchaseRepo(),
        stock,
        supplierTxns: new SupplierTxnRepo(),
        suppliers: new SupplierRepo([supplier()]),
        shifts: new ShiftRepo([]),
        businessDays: new BdRepo([bday()]),
        purchaseItems: new PurchaseItemRepo(),
        products,
        references: { exists: async () => true },
        stationLegal: new StationLegalReader([station()]),
        docNumbers,
        events: new InProcessEventDispatcher({ store: new InMemoryEventStore() }),
      }),
    ).execute(
      // Buy 5,000 L @ ₹90.50 → (10000·88 + 5000·90.50) / 15000 = 88.8333
      {
        supplierId: 'sup-1',
        productId: 'lube-1',
        quantity: 5000,
        unitPrice: 90.5,
        stationId: 'st-1',
      },
      ctx(),
    );
    expect(result.success).toBe(true);
    expect(products.rows[0].costBasis).toBe('88.8333');
  });

  it('sets product cost basis to purchase price when there is no prior stock', async () => {
    const products = new ProductRepo([{ ...lubeProduct(), costBasis: '0' }]);
    const stock = new StockRepo(0);
    const result = await new RecordPurchase(
      withRepositoryShiftWriteGate({
        purchases: new PurchaseRepo(),
        stock,
        supplierTxns: new SupplierTxnRepo(),
        suppliers: new SupplierRepo([supplier()]),
        shifts: new ShiftRepo([]),
        businessDays: new BdRepo([bday()]),
        purchaseItems: new PurchaseItemRepo(),
        products,
        references: { exists: async () => true },
        stationLegal: new StationLegalReader([station()]),
        docNumbers,
        events: new InProcessEventDispatcher({ store: new InMemoryEventStore() }),
      }),
    ).execute(
      {
        supplierId: 'sup-1',
        productId: 'lube-1',
        quantity: 5000,
        unitPrice: 90.5,
        stationId: 'st-1',
      },
      ctx(),
    );
    expect(result.success).toBe(true);
    expect(products.rows[0].costBasis).toBe('90.5');
  });

  it('rejects product stock allocations that do not sum to the quantity', async () => {
    const result = await new RecordPurchase(
      withRepositoryShiftWriteGate({
        purchases: new PurchaseRepo(),
        stock: new StockRepo(),
        supplierTxns: new SupplierTxnRepo(),
        suppliers: new SupplierRepo([supplier()]),
        shifts: new ShiftRepo([]),
        businessDays: new BdRepo([bday()]),
        purchaseItems: new PurchaseItemRepo(),
        products: new ProductRepo([lubeProduct()]),
        references: { exists: async () => true },
        stationLegal: new StationLegalReader([station()]),
        docNumbers,
        events: new InProcessEventDispatcher({ store: new InMemoryEventStore() }),
      }),
    ).execute(
      {
        supplierId: 'sup-1',
        productId: 'lube-1',
        quantity: 5000,
        unitPrice: 90,
        stationId: 'st-1',
        tankAllocations: [{ tankId: 'tank-1', quantity: 4000 }],
      },
      ctx(),
    );
    expect(result.success).toBe(false);
  });

  it('rejects a mixed fuel and product invoice before writing anything', async () => {
    const purchases = new PurchaseRepo();
    const items = new PurchaseItemRepo();
    const stock = new StockRepo();
    const supplierTxns = new SupplierTxnRepo();
    const store = new InMemoryEventStore();
    const result = await new RecordPurchase(
      withRepositoryShiftWriteGate({
        purchases,
        stock,
        supplierTxns,
        suppliers: new SupplierRepo([supplier()]),
        purchaseItems: items,
        products: new ProductRepo([fuelProduct(), lubeProduct()]),
        references: { exists: async () => true },
        stationLegal: new StationLegalReader([station()]),
        shifts: new ShiftRepo([]),
        businessDays: new BdRepo([bday()]),
        docNumbers,
        events: new InProcessEventDispatcher({ store }),
      }),
    ).execute(
      {
        supplierId: 'sup-1',
        invoiceNumber: 'INV-2',
        stationId: 'st-1',
        lines: [
          { productId: 'petrol-1', quantity: 5000, unitPrice: 90 },
          { productId: 'lube-1', quantity: 10, unitPrice: 200 },
        ],
      },
      ctx(),
    );
    expect(result.success).toBe(false);
    if (!result.success)
      expect(result.error.message).toBe('Record fuel and products as separate purchases');
    expect(purchases.rows).toHaveLength(0);
    expect(items.rows).toHaveLength(0);
    expect(stock.movements).toHaveLength(0);
    expect(supplierTxns.rows).toHaveLength(0);
    expect(store.events).toHaveLength(0);
  });

  it('records a product-only invoice on the Business Day and moves stock', async () => {
    const purchases = new PurchaseRepo();
    const stock = new StockRepo();
    const result = await new RecordPurchase(
      withRepositoryShiftWriteGate({
        purchases,
        stock,
        supplierTxns: new SupplierTxnRepo(),
        suppliers: new SupplierRepo([supplier()]),
        purchaseItems: new PurchaseItemRepo(),
        products: new ProductRepo([lubeProduct()]),
        references: { exists: async () => true },
        stationLegal: new StationLegalReader([station()]),
        shifts: new ShiftRepo([]),
        businessDays: new BdRepo([bday()]),
        docNumbers,
        events: new InProcessEventDispatcher({ store: new InMemoryEventStore() }),
      }),
    ).execute(
      {
        supplierId: 'sup-1',
        stationId: 'st-1',
        lines: [{ productId: 'lube-1', quantity: 10, unitPrice: 200 }],
      },
      ctx(),
    );
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.purchase.businessDayId).toBe('bd-9');
      expect(result.data.purchase.entryDate).toBeNull();
      expect(result.data.movements).toHaveLength(1);
      expect(result.data.payable.entryDate).toBe('2026-03-15');
    }
    expect(stock.movements).toHaveLength(1);
  });

  it('keeps product purchases on the Business Day and adds product stock', async () => {
    const purchases = new PurchaseRepo();
    const stock = new StockRepo();
    const result = await new RecordPurchase(
      withRepositoryShiftWriteGate({
        purchases,
        stock,
        supplierTxns: new SupplierTxnRepo(),
        suppliers: new SupplierRepo([supplier()]),
        purchaseItems: new PurchaseItemRepo(),
        products: new ProductRepo([lubeProduct()]),
        references: { exists: async () => true },
        stationLegal: new StationLegalReader([station()]),
        shifts: new ShiftRepo([]),
        businessDays: new BdRepo([bday()]),
        docNumbers,
        events: new InProcessEventDispatcher({ store: new InMemoryEventStore() }),
      }),
    ).execute(
      {
        supplierId: 'sup-1',
        stationId: 'st-1',
        lines: [{ productId: 'lube-1', quantity: 10, unitPrice: 200 }],
      },
      ctx(),
    );

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.purchase.businessDayId).toBe('bd-9');
      expect(result.data.purchase.entryDate).toBeNull();
      expect(result.data.purchase.taxableAmount).toBe('2000');
      expect(result.data.purchase.cgstTotal).toBe('180');
      expect(result.data.purchase.sgstTotal).toBe('180');
      expect(result.data.purchase.amount).toBe('2360');
      expect(result.data.movements).toHaveLength(1);
    }
    expect(stock.movements).toHaveLength(1);
  });
});

describe('RecordSupplierPayment (Office Record, ADR 0005)', () => {
  function pay(input: Record<string, unknown>) {
    const supplierTxns = new SupplierTxnRepo();
    const { store, events } = eventBus();
    const result = new RecordSupplierPayment({
      supplierTxns,
      suppliers: new SupplierRepo([supplier()]),
      accounts: new AccountRepo(),
      docNumbers: { next: async (type: string) => `${type}-000001` },
      events,
    }).execute({ supplierId: 'sup-1', amount: 10000, ...input } as any, officeCtx());
    return { result, supplierTxns, store };
  }

  it('pays from the Funding Account on the Entry Date, with no shift or business day', async () => {
    const { result, supplierTxns, store } = pay({ fundingAccountId: 'hdfc' });
    const r = await result;
    expect(r.success).toBe(true);
    expect(supplierTxns.rows[0]).toMatchObject({
      transactionType: 'Payment',
      stationId: 'st-1',
      entryDate: '2026-03-15',
      fundingAccountId: 'hdfc',
      documentNumber: 'SUPPLIER_PAYMENT-000001',
    });
    expect(store.events.map((e) => e.eventType)).toEqual([
      BusinessEvents.SUPPLIER_PAID,
      BusinessEvents.PAYMENT_MADE,
    ]);
    for (const e of store.events) {
      expect(e.businessDayId).toBeNull();
      expect(e.payload).toMatchObject({ entryDate: '2026-03-15', fundingAccountId: 'hdfc' });
    }
    expect((store.events[0].metadata as any).presentation).toMatchObject({
      templateId: 'supplier-paid.v2',
      values: { accountName: 'HDFC Current' },
    });
  });

  it('rejects a future Entry Date', async () => {
    const r = await pay({ fundingAccountId: 'cash', entryDate: '2027-01-01' }).result;
    expect(r.success).toBe(false);
  });

  it('requires a Funding Account', async () => {
    const r = await pay({}).result;
    expect(r.success).toBe(false);
  });

  it.each([9_999_999_999.995, 1.001])(
    'rejects amounts the numeric(12,2) column cannot store: %s',
    async (amount) => {
      const r = await pay({ amount, fundingAccountId: 'cash' }).result;
      expect(r.success).toBe(false);
    },
  );

  it('accepts the maximum numeric(12,2) amount', async () => {
    const r = await pay({ amount: 9_999_999_999.99, fundingAccountId: 'cash' }).result;
    expect(r.success).toBe(true);
  });
});
