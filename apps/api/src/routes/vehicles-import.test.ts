import { Hono } from 'hono';
import { describe, expect, it } from 'vite-plus/test';
import type { Role } from '@pump/shared';
import { transactionsRouter } from './transactions.js';
import { makeFakeDb } from './test-fakes.js';

const ORG = '11111111-1111-1111-1111-111111111111';
const CUSTOMER_ID = '22222222-2222-2222-2222-222222222222';
const PRODUCT_ID = '33333333-3333-3333-3333-333333333333';
const now = new Date('2026-12-31T10:00:00Z');

const activeSubscription = {
  subscriptionPlan: 'CORE',
  subscriptionStatus: 'ACTIVE',
  accessUntil: null,
  suspendedAt: null,
};

const baseCustomer = {
  id: CUSTOMER_ID,
  organizationId: ORG,
  stationId: null,
  customerType: 'Fleet',
  name: 'RTC Depot',
  phone: null,
  creditLimit: '50000.00',
  creditDays: null,
  fleetCode: 'RTC',
  isPrepaid: false,
  prepaidBalance: '0',
  settlementCycle: 'OPEN',
  metadata: null,
  isActive: true,
  createdAt: now,
  updatedAt: now,
};

async function postImport(role: Role, body: Record<string, unknown>, extraSelects: any[][] = []) {
  const { db, counter } = makeFakeDb([
    [activeSubscription],
    [{ value: 1, logins: 1 }],
    [],
    [],
    ...extraSelects,
  ]);
  const app = new Hono<{ Variables: { db: any; user: any } }>();
  app.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', {
      id: 'user-1',
      email: 'user@example.com',
      fullName: 'Someone',
      role,
      organizationId: ORG,
      active: true,
    });
    await next();
  });
  app.route('/transactions', transactionsRouter);

  const res = await app.request('/transactions/vehicles/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as any, counter };
}

describe('POST /transactions/vehicles/import', () => {
  it('refuses roles without customers.manage', async () => {
    const res = await postImport('Staff', {
      vehicles: [
        { customerId: CUSTOMER_ID, registrationNumber: 'KL07AB1234', vehicleType: 'Truck' },
      ],
    });
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('FORBIDDEN');
  });

  it('rejects empty batches and batches over 2000 rows', async () => {
    const empty = await postImport('Manager', { vehicles: [] });
    expect(empty.status).toBe(400);
    expect(empty.json.error.code).toBe('VALIDATION_ERROR');

    const tooMany = await postImport('Manager', {
      vehicles: Array.from({ length: 2001 }, (_, i) => ({
        customerId: CUSTOMER_ID,
        registrationNumber: `KL07AB${String(i).padStart(4, '0')}`,
        vehicleType: 'Truck',
      })),
    });
    expect(tooMany.status).toBe(400);
    expect(tooMany.json.error.code).toBe('VALIDATION_ERROR');
  });

  it('creates valid vehicles with normalized registration numbers and reports invalid rows without failing the batch', async () => {
    const res = await postImport(
      'Owner',
      {
        vehicles: [
          {
            rowNumber: 2,
            customerId: 'not-a-uuid',
            registrationNumber: 'KL07AB1111',
            vehicleType: 'Truck',
          },
          {
            rowNumber: 3,
            customerId: CUSTOMER_ID,
            registrationNumber: 'kl-07 ab 1234',
            vehicleType: 'Truck',
            defaultProductId: 'also-not-a-uuid',
          },
          {
            rowNumber: 4,
            customerId: CUSTOMER_ID,
            registrationNumber: 'kl-07 ab 1234',
            vehicleType: 'Truck',
            defaultProductId: PRODUCT_ID,
          },
        ],
      },
      [
        [baseCustomer], // row 4: customer lookup
        [{ id: PRODUCT_ID }], // row 4: requireTenantReference (exists in org)
        [{ id: PRODUCT_ID }], // row 4: active FUEL product lookup
        [], // row 4: existsByRegistration
      ],
    );

    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(res.json.data.total).toBe(3);
    expect(res.json.data.failed).toEqual([
      { rowNumber: 2, registrationNumber: 'KL07AB1111', error: 'Invalid customer ID' },
      {
        rowNumber: 3,
        registrationNumber: 'KL-07 AB 1234',
        error: 'Invalid default fuel product ID',
      },
    ]);
    expect(res.json.data.createdCount).toBe(1);
    expect(res.json.data.created).toMatchObject([
      { customerId: CUSTOMER_ID, registrationNumber: 'KL07AB1234' },
    ]);
    // One vehicle row + one event row.
    expect(res.counter.inserts).toBeGreaterThanOrEqual(1);
  });

  it('enforces active Credit/Fleet customer, active FUEL product, and org scope via AddVehicle', async () => {
    const inactive = await postImport(
      'Manager',
      {
        vehicles: [
          {
            rowNumber: 2,
            customerId: CUSTOMER_ID,
            registrationNumber: 'KL07AB1234',
            vehicleType: 'Truck',
          },
        ],
      },
      [[{ ...baseCustomer, isActive: false }]],
    );
    expect(inactive.json.data.createdCount).toBe(0);
    expect(inactive.json.data.failed[0].error).toMatch(/inactive/i);

    const regular = await postImport(
      'Manager',
      {
        vehicles: [
          {
            rowNumber: 2,
            customerId: CUSTOMER_ID,
            registrationNumber: 'KL07AB1234',
            vehicleType: 'Car',
          },
        ],
      },
      [[{ ...baseCustomer, customerType: 'Regular' }]],
    );
    expect(regular.json.data.createdCount).toBe(0);
    expect(regular.json.data.failed[0].error).toMatch(/Credit or Fleet/i);

    const nonFuel = await postImport(
      'Manager',
      {
        vehicles: [
          {
            rowNumber: 2,
            customerId: CUSTOMER_ID,
            registrationNumber: 'KL07AB1234',
            vehicleType: 'Car',
            defaultProductId: PRODUCT_ID,
          },
        ],
      },
      [[baseCustomer], [{ id: PRODUCT_ID }], []],
    );
    expect(nonFuel.json.data.createdCount).toBe(0);
    expect(nonFuel.json.data.failed[0].error).toMatch(/active fuel product/i);

    const otherOrg = await postImport(
      'Manager',
      {
        vehicles: [
          {
            rowNumber: 2,
            customerId: CUSTOMER_ID,
            registrationNumber: 'KL07AB1234',
            vehicleType: 'Car',
          },
        ],
      },
      [[{ ...baseCustomer, organizationId: '99999999-9999-9999-9999-999999999999' }]],
    );
    expect(otherOrg.json.data.createdCount).toBe(0);
    expect(otherOrg.json.data.failed[0].error).toMatch(/not found/i);
  });
});
