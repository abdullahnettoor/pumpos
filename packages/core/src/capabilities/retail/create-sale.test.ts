import { describe, expect, it } from 'vite-plus/test';
import {
  FixedClock,
  InMemoryEventStore,
  InProcessEventDispatcher,
  SequentialIdGenerator,
  BusinessEvents,
} from '../../kernel/index.js';
import type { DocumentNumberGenerator, ExecutionContext } from '../../kernel/index.js';
import { CreateSale } from './index.js';
import type { Sale, SaleLine, SaleRepository } from './index.js';
import type { StockMovement, StockMovementRepository } from '../inventory/index.js';
import type { CustomerLedgerEntry, CustomerLedgerRepository } from '../crm/collections/index.js';
import type { Customer, CustomerRepository } from '../crm/customers/index.js';
import type { Shift, ShiftRepository } from '../station-ops/shifts/index.js';
import type {
  BusinessDay,
  BusinessDayWriteRepository,
} from '../station-ops/business-days/index.js';
import { withRepositoryShiftWriteGate } from '../station-ops/shifts/__tests__/repository-shift-write-gate.js';

class SaleRepo implements SaleRepository {
  saved: { sale: Sale; lines: SaleLine[] } | null = null;
  async save(sale: Sale, lines: SaleLine[]) {
    this.saved = { sale, lines };
  }
}
class StockRepo implements StockMovementRepository {
  readonly movements: StockMovement[] = [];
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
    return 0;
  }
}
class LedgerRepo implements CustomerLedgerRepository {
  readonly rows: CustomerLedgerEntry[] = [];
  async save(e: CustomerLedgerEntry) {
    this.rows.push(e);
  }
}
class CustomerRepo implements CustomerRepository {
  constructor(readonly rows: Customer[]) {}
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
  async addStaffAssignments() {}
  async addTerminalLinks() {}
}
class BusinessDayRepo implements BusinessDayWriteRepository {
  readonly row: BusinessDay = {
    id: 'bd-1',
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
  async findById(id: string) {
    return id === this.row.id ? this.row : null;
  }
  async save() {}
  async findOpenByStation() {
    return this.row;
  }
  async findByStationAndDate() {
    return this.row;
  }
  async lockStation() {}
  async lockById() {}
  async lockByStationAndDate() {}
}
const docNumbers: DocumentNumberGenerator = {
  async next() {
    return 'SALE-000001';
  },
};

function ctx(): ExecutionContext {
  return {
    organizationId: 'org-1',
    stationId: 'st-1',
    businessDayId: 'bd-1',
    actorId: 'u',
    correlationId: null,
    clock: new FixedClock(new Date('2026-03-15T10:00:00Z')),
    ids: new SequentialIdGenerator('s'),
  };
}
function shift(): Shift {
  return {
    id: 'sh-1',
    organizationId: 'org-1',
    stationId: 'st-1',
    businessDayId: 'bd-1',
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
}
function customer(): Customer {
  return {
    id: 'cust-1',
    organizationId: 'org-1',
    stationId: null,
    customerType: 'Credit',
    name: 'Ravi',
    phone: null,
    creditLimit: '100000',
    creditDays: null,
    fleetCode: null,
    isPrepaid: false,
    prepaidBalance: '0',
    settlementCycle: 'OPEN',
    metadata: null,
    isActive: true,
    createdAt: '',
    updatedAt: '',
  };
}

function deps(
  over: Partial<{
    sales: SaleRepo;
    stock: StockRepo;
    ledger: LedgerRepo;
    customers: CustomerRepo;
    shifts: ShiftRepo;
    store: InMemoryEventStore;
  }> = {},
) {
  const store = over.store ?? new InMemoryEventStore();
  return {
    sales: over.sales ?? new SaleRepo(),
    references: { exists: async () => true },
    shiftAssignments: {
      listByShift: async () => [{ duId: 'du-1', userId: 'att-9' }],
      isCounterSeller: async (_organizationId: string, _stationId: string, userId: string) =>
        userId === 'counter-seller',
    },
    stock: over.stock ?? new StockRepo(),
    ledger: over.ledger ?? new LedgerRepo(),
    customers: over.customers ?? new CustomerRepo([customer()]),
    shifts: over.shifts ?? new ShiftRepo([shift()]),
    businessDays: new BusinessDayRepo(),
    docNumbers,
    events: new InProcessEventDispatcher({ store }),
    store,
  };
}

describe('CreateSale', () => {
  it.each([
    { duId: 'du-on-another-shift' },
    { attendantId: 'attendant-on-another-shift' },
    { attendantId: 'unassigned-attendant' },
  ])('rejects attribution outside the target shift: %j', async (attribution) => {
    const d = deps();
    const input = {
      ...attribution,
      shiftId: 'sh-1',
      paymentMethod: 'Cash' as const,
      lines: [{ productId: 'oil-1', quantity: 1, unitPrice: 100 }],
    };
    const result = await new CreateSale(withRepositoryShiftWriteGate(d)).execute(input, ctx());
    expect(result).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
    expect(d.stock.movements).toHaveLength(0);
  });

  it.each(['att-9', 'att-elsewhere'])(
    'checks the acting Attendant %s against the target Shift',
    async (actorId) => {
      const d = deps();
      const result = await new CreateSale(withRepositoryShiftWriteGate(d)).execute(
        {
          shiftId: 'sh-1',
          paymentMethod: 'Cash',
          lines: [{ productId: 'oil-1', quantity: 1, unitPrice: 100 }],
        },
        {
          ...ctx(),
          actorId,
          actorSnapshot: { kind: 'tenant_user', displayName: 'Attendant', role: 'Attendant' },
        },
      );
      expect(result).toMatchObject(
        actorId === 'att-9'
          ? { success: true, data: { sale: { attendantId: actorId } } }
          : { success: false, error: { code: 'VALIDATION_ERROR' } },
      );
    },
  );

  it('attributes non-Dispenser merchandise to a counter seller', async () => {
    const result = await new CreateSale(withRepositoryShiftWriteGate(deps())).execute(
      {
        shiftId: 'sh-1',
        paymentMethod: 'Cash',
        attendantId: 'counter-seller',
        lines: [{ productId: 'oil-1', quantity: 1, unitPrice: 100 }],
      },
      ctx(),
    );
    expect(result).toMatchObject({
      success: true,
      data: { sale: { attendantId: 'counter-seller' } },
    });
  });

  it('a cash merchandise sale decrements item stock and emits RETAIL_SALE_CREATED', async () => {
    const d = deps();
    const result = await new CreateSale(withRepositoryShiftWriteGate(d)).execute(
      {
        shiftId: 'sh-1',
        paymentMethod: 'Cash',
        lines: [{ productId: 'oil-1', quantity: 2, unitPrice: 250 }],
      },
      ctx(),
    );
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.sale.saleType).toBe('Product');
      expect(result.data.sale.totalAmount).toBe('500');
      expect(result.data.sale.shiftId).toBe('sh-1');
      expect(result.data.sale.attendantId).toBe('u');
    }
    expect(d.stock.movements).toHaveLength(1);
    expect(d.stock.movements[0].quantity).toBe('-2');
    expect(d.stock.movements[0].movementType).toBe('Sale');
    expect(d.ledger.rows).toHaveLength(0);
    expect(d.store.events.map((e) => e.eventType)).toContain(BusinessEvents.RETAIL_SALE_CREATED);
  });

  it('a credit sale debits the customer ledger and emits CREDIT_SALE_CREATED', async () => {
    const d = deps();
    const result = await new CreateSale(withRepositoryShiftWriteGate(d)).execute(
      {
        shiftId: 'sh-1',
        paymentMethod: 'Credit',
        customerId: 'cust-1',
        lines: [{ productId: 'oil-1', quantity: 1, unitPrice: 1000, taxAmount: 180 }],
      },
      ctx(),
    );
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.sale.totalAmount).toBe('1180');
      expect(result.data.sale.customerId).toBe('cust-1');
    }
    expect(d.ledger.rows).toHaveLength(1);
    expect(d.ledger.rows[0].transactionType).toBe('Credit Sale');
    expect(d.ledger.rows[0].amount).toBe('1180');
    expect(d.store.events.map((e) => e.eventType)).toContain(BusinessEvents.CREDIT_SALE_CREATED);
  });

  it('rejects a credit sale without a customer', async () => {
    const result = await new CreateSale(withRepositoryShiftWriteGate(deps())).execute(
      {
        shiftId: 'sh-1',
        paymentMethod: 'Credit',
        lines: [{ productId: 'oil-1', quantity: 1, unitPrice: 100 }],
      },
      ctx(),
    );
    expect(result.success).toBe(false);
  });

  it('attributes a sale to an explicit attendant when provided', async () => {
    const d = deps();
    const result = await new CreateSale(withRepositoryShiftWriteGate(d)).execute(
      {
        shiftId: 'sh-1',
        paymentMethod: 'Cash',
        attendantId: 'att-9',
        duId: 'du-1',
        lines: [{ productId: 'oil-1', quantity: 1, unitPrice: 100 }],
      },
      ctx(),
    );
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.sale.attendantId).toBe('att-9');
  });

  it('a fuel line yields saleType Fuel and emits FUEL_SALE_RECORDED', async () => {
    const d = deps();
    const result = await new CreateSale(withRepositoryShiftWriteGate(d)).execute(
      {
        shiftId: 'sh-1',
        paymentMethod: 'Cash',
        lines: [{ productId: 'petrol-1', quantity: 10, unitPrice: 100, tankId: 'tank-1' }],
      },
      ctx(),
    );
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.sale.saleType).toBe('Fuel');
    expect(d.stock.movements[0].tankId).toBe('tank-1');
    expect(d.store.events.map((e) => e.eventType)).toContain(BusinessEvents.FUEL_SALE_RECORDED);
  });
});
