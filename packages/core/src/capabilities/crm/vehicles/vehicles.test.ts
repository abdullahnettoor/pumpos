import { describe, expect, it } from 'vite-plus/test';
import {
  FixedClock,
  InMemoryEventStore,
  InProcessEventDispatcher,
  SequentialIdGenerator,
} from '../../../kernel/index.js';
import type { ExecutionContext, TenantReferenceReader } from '../../../kernel/index.js';
import type { Customer, CustomerRepository } from '../customers/index.js';
import { AddVehicle, UpdateVehicle } from './index.js';
import type { Vehicle, VehicleRepository } from './index.js';

class FakeCustomers implements CustomerRepository {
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

class FakeVehicles implements VehicleRepository {
  rows: Vehicle[] = [];
  async findById(id: string, organizationId: string) {
    return this.rows.find((r) => r.id === id && r.organizationId === organizationId) ?? null;
  }
  async save(v: Vehicle) {
    const idx = this.rows.findIndex((r) => r.id === v.id);
    if (idx >= 0) this.rows[idx] = v;
    else this.rows.push(v);
  }
  async listByCustomer(customerId: string, organizationId: string, activeOnly: boolean) {
    return this.rows.filter(
      (r) =>
        r.customerId === customerId &&
        r.organizationId === organizationId &&
        (!activeOnly || r.isActive),
    );
  }
  async existsByRegistration(
    organizationId: string,
    registrationNumber: string,
    excludeId?: string,
  ) {
    return this.rows.some(
      (r) =>
        r.organizationId === organizationId &&
        r.registrationNumber === registrationNumber &&
        r.id !== excludeId,
    );
  }
}

const refs: TenantReferenceReader = {
  async exists() {
    return true;
  },
};

const customer: Customer = {
  id: 'cust-1',
  organizationId: 'org-1',
  stationId: null,
  customerType: 'Fleet',
  name: 'RTC Depot',
  phone: null,
  creditLimit: null,
  creditDays: null,
  fleetCode: 'RTC',
  isPrepaid: false,
  prepaidBalance: '0',
  settlementCycle: 'OPEN',
  metadata: null,
  isActive: true,
  createdAt: '',
  updatedAt: '',
};

const ctx = () =>
  ({
    organizationId: 'org-1',
    stationId: null,
    businessDayId: null,
    actorId: 'user-1',
    correlationId: null,
    clock: new FixedClock(new Date('2026-12-31T10:00:00Z')),
    ids: new SequentialIdGenerator('veh'),
  }) satisfies ExecutionContext;

function setup() {
  const repository = new FakeVehicles();
  const customers = new FakeCustomers([customer]);
  const events = new InProcessEventDispatcher({ store: new InMemoryEventStore() });
  return {
    repository,
    add: new AddVehicle({ references: refs, repository, customers, events }),
    update: new UpdateVehicle({ references: refs, repository, customers, events }),
  };
}

describe('AddVehicle / UpdateVehicle registration normalization', () => {
  it('strips separators and uppercases on create, catching hyphenated duplicates', async () => {
    const { add } = setup();
    const first = await add.execute(
      { customerId: customer.id, registrationNumber: 'kl-07 ab 1234', vehicleType: 'Truck' },
      ctx(),
    );
    expect(first.success).toBe(true);
    if (!first.success) return;
    expect(first.data.registrationNumber).toBe('KL07AB1234');

    const dup = await add.execute(
      { customerId: customer.id, registrationNumber: 'KL.07/AB-1234', vehicleType: 'Truck' },
      ctx(),
    );
    expect(dup.success).toBe(false);
    if (dup.success) return;
    expect(dup.error.message).toMatch(/KL07AB1234/);
  });

  it('rejects registrations containing invalid characters or fewer than 3 alphanumeric characters', async () => {
    const { add, update } = setup();
    const bad1 = await add.execute(
      { customerId: customer.id, registrationNumber: '---', vehicleType: 'Truck' },
      ctx(),
    );
    expect(bad1.success).toBe(false);

    const bad2 = await add.execute(
      { customerId: customer.id, registrationNumber: 'KL@07#1234', vehicleType: 'Truck' },
      ctx(),
    );
    expect(bad2.success).toBe(false);

    const good = await add.execute(
      { customerId: customer.id, registrationNumber: 'KL07AB1234', vehicleType: 'Truck' },
      ctx(),
    );
    expect(good.success).toBe(true);
    if (!good.success) return;

    const badUpdate = await update.execute({ id: good.data.id, registrationNumber: 'A-B' }, ctx());
    expect(badUpdate.success).toBe(false);

    const longWithSeparators = 'KL-07-AB-' + '1'.repeat(44); // 53 raw, 50 normalized
    const okLong = await add.execute(
      { customerId: customer.id, registrationNumber: longWithSeparators, vehicleType: 'Truck' },
      ctx(),
    );
    expect(okLong.success).toBe(true);
    if (okLong.success) {
      expect(okLong.data.registrationNumber).toHaveLength(50);
    }
  });
});
