import { describe, expect, it } from 'vite-plus/test';

const DU1 = '33333333-3333-4333-8333-333333333301';
import { Hono } from 'hono';
import { reportsRouter } from './reports.js';

/**
 * The wire contract of the Attendant Handover Report.
 *
 * Two axes refuse independently and must not be conflated: an Organization
 * without the `reports.attendant` Product Capability is refused with
 * CAPABILITY_NOT_ENTITLED whatever the caller's Role, and an Attendant or
 * Staff user of an entitled Organization is still refused with FORBIDDEN.
 */

const HANDOVER_ROW = {
  handoverId: 'h-1',
  shiftId: 'sh-1',
  businessDate: '2026-03-01',
  shiftTemplateName: 'Morning',
  closedAt: new Date('2026-03-01T14:00:00Z'),
  attendantId: 'att-1',
  attendantName: 'Ravi',
  duId: DU1,
  duName: 'DU 1',
  cashHandedOver: '1000.00',
  cardHandedOver: '200.00',
  upiHandedOver: '300.00',
  creditHandedOver: '100.00',
  expectedSales: '1650.00',
  varianceAmount: '-50.00',
  testingVolume: '5.000',
};

/**
 * Serves the access reader's four reads (organization, station count, grants,
 * limit overrides) and then the report reader's single joined select.
 */
function fakeDb(
  grants: string[],
  handoverRows: unknown[] = [HANDOVER_ROW],
  saleRows: unknown[] = [],
  creditRows: unknown[] = [],
) {
  const queue: unknown[][] = [
    [{ subscriptionPlan: 'CORE', subscriptionStatus: 'ACTIVE', accessUntil: null }],
    [{ value: 1 }],
    grants.map((capabilityKey) => ({ capabilityKey })),
    [],
    handoverRows,
    saleRows,
    creditRows,
  ];
  return {
    select() {
      const rows = queue.shift() ?? [];
      const builder: any = {
        from: () => builder,
        innerJoin: () => builder,
        leftJoin: () => builder,
        where: () => builder,
        orderBy: () => builder,
        limit: () => builder,
        then: (resolve: (v: unknown[]) => void, reject?: (e: unknown) => void) =>
          Promise.resolve(rows).then(resolve, reject),
      };
      return builder;
    },
  };
}

function makeApp(db: unknown, role = 'Owner') {
  const app = new Hono<{ Variables: { db: any; user: any } }>();
  app.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', {
      id: 'user-1',
      email: 'owner@example.com',
      fullName: 'Owner',
      organizationId: 'org-1',
      role,
      // Non-Owner roles reach a station only through an assignment.
      assignedStationIds: ['st-1'],
    });
    await next();
  });
  app.route('/reports', reportsRouter);
  return app;
}

const URL = '/reports/attendant-handovers?stationId=st-1&from=2026-03-01&to=2026-03-31';

describe('GET /reports/attendant-handovers', () => {
  it('keeps the existing report available with reports.wave4 off', async () => {
    const res = await makeApp(fakeDb(['reports.attendant'])).request(URL);
    expect(res.status).toBe(200);
  });

  it('gates GET /reports/attendant-variance on reports.wave4', async () => {
    const db = fakeDb(['reports.attendant']);
    const hidden = await makeApp(db).request(
      '/reports/attendant-variance?stationId=st-1&from=2026-03-01&to=2026-03-31',
    );
    expect(hidden.status).toBe(404);

    const visible = await makeApp(fakeDb(['reports.attendant'])).request(
      '/reports/attendant-variance?stationId=st-1&from=2026-03-01&to=2026-03-31',
      undefined,
      { FEATURE_FLAGS: 'reports.wave4' },
    );
    expect(visible.status).toBe(200);
  });

  it('refuses an Organization that was never granted the capability', async () => {
    const res = await makeApp(fakeDb([])).request(URL);
    expect(res.status).toBe(403);
    const body = (await res.json()) as any;
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('CAPABILITY_NOT_ENTITLED');
  });

  it('returns the report for an Organization holding the grant', async () => {
    const res = await makeApp(fakeDb(['reports.attendant'])).request(URL);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.stationId).toBe('st-1');
    expect(body.data.attendants).toHaveLength(1);
    expect(body.data.attendants[0]).toMatchObject({
      attendantId: 'att-1',
      attendantName: 'Ravi',
      shiftsWorked: 1,
    });
    expect(body.data.attendants[0].totals.cashHandedOver).toBe(1000);
    expect(body.data.attendants[0].totals.varianceAmount).toBe(-50);
  });

  it('rejects a malformed DU filter instead of sending it to Postgres', async () => {
    const res = await makeApp(fakeDb(['reports.attendant'], [HANDOVER_ROW])).request(
      `${URL}&duId=not-a-uuid&nonZeroOnly=true`,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('filters R07 detail by DU/non-zero while keeping balanced drawers in the denominator', async () => {
    const balanced = {
      ...HANDOVER_ROW,
      handoverId: 'h-0',
      varianceAmount: '0.00',
    };
    const DU2 = '44444444-4444-4444-8444-444444444401';
    const otherDU = {
      ...HANDOVER_ROW,
      handoverId: 'h-2',
      duId: DU2,
      duName: 'DU 2',
      varianceAmount: '-40.00',
    };
    const res = await makeApp(
      fakeDb(['reports.attendant'], [HANDOVER_ROW, balanced, otherDU]),
    ).request(`${URL}&duId=${DU1}&nonZeroOnly=true`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.data.variance).toMatchObject({
      drawerCount: 2,
      shortDrawerCount: 1,
      short: -50,
      net: -50,
    });
    expect(body.data.variance.lines).toHaveLength(1);
    expect(body.data.variance.lines[0]).toMatchObject({ du: 'DU 1', variance: -50 });
  });

  it('reports the sales components separately for an attendant', async () => {
    const res = await makeApp(
      fakeDb(
        ['reports.attendant'],
        [HANDOVER_ROW],
        [
          { shiftId: 'sh-1', attendantId: 'att-1', captureMechanism: 'POS', totalAmount: '400.00' },
          {
            shiftId: 'sh-1',
            attendantId: 'att-1',
            captureMechanism: 'MERCH_HANDOVER',
            totalAmount: '900.00',
          },
        ],
        [{ shiftId: 'sh-1', attendantId: 'att-1', amount: '800.00' }],
      ),
    ).request(URL);
    const body = (await res.json()) as any;
    expect(body.data.attendants[0].totals).toMatchObject({
      billedSales: 400,
      handoverProductSales: 900,
      creditSales: 800,
      expectedFuelSales: 1650,
    });
  });

  it('carries the per-customer credit breakdown onto the wire', async () => {
    const res = await makeApp(
      fakeDb(
        ['reports.attendant'],
        [HANDOVER_ROW],
        [],
        [
          {
            transactionId: 'ct-1',
            shiftId: 'sh-1',
            attendantId: 'att-1',
            duId: DU1,
            customerId: 'cust-1',
            customerName: 'Kerala Roadways',
            vehicleRegistration: 'KL-07-AB-1234',
            productName: 'Diesel',
            quantity: '20.000',
            unit: 'L',
            unitPrice: '40.00',
            amount: '800.00',
          },
          // Product, vehicle and quantity are optional on the ledger row; the
          // chit must still be listed, and still counted.
          {
            transactionId: 'ct-2',
            shiftId: 'sh-1',
            attendantId: 'att-1',
            duId: null,
            customerId: 'cust-2',
            customerName: 'Anand Transports',
            vehicleRegistration: null,
            productName: null,
            quantity: null,
            unitPrice: null,
            amount: '200.00',
          },
        ],
      ),
    ).request(URL);
    const body = (await res.json()) as any;
    const shift = body.data.attendants[0].shifts[0];

    expect(shift.creditSaleLines).toEqual([
      {
        transactionId: 'ct-2',
        customerId: 'cust-2',
        customerName: 'Anand Transports',
        vehicleRegistration: null,
        productName: null,
        quantity: null,
        // No product joined, so no unit — the renderer must not assume litres.
        unit: null,
        unitPrice: null,
        amount: 200,
      },
      {
        transactionId: 'ct-1',
        customerId: 'cust-1',
        customerName: 'Kerala Roadways',
        vehicleRegistration: 'KL-07-AB-1234',
        productName: 'Diesel',
        quantity: 20,
        unit: 'L',
        unitPrice: 40,
        amount: 800,
      },
    ]);
    // The breakdown explains the total the statement prints beneath it.
    expect(shift.creditSales).toBe(1000);
  });

  it.each(['Attendant', 'Staff'])('refuses a %s of an entitled Organization', async (role) => {
    const res = await makeApp(fakeDb(['reports.attendant']), role).request(URL);
    expect(res.status).toBe(403);
    const body = (await res.json()) as any;
    expect(body.error.code).toBe('FORBIDDEN');
  });

  it.each(['Manager', 'Accountant'])('admits a %s of an entitled Organization', async (role) => {
    const res = await makeApp(fakeDb(['reports.attendant']), role).request(URL);
    expect(res.status).toBe(200);
  });

  it('rejects a request with no station to authorize against', async () => {
    const res = await makeApp(fakeDb(['reports.attendant'])).request(
      '/reports/attendant-handovers?from=2026-03-01&to=2026-03-31',
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a malformed or inverted date range', async () => {
    const missing = await makeApp(fakeDb(['reports.attendant'])).request(
      '/reports/attendant-handovers?stationId=st-1',
    );
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as any).error.code).toBe('VALIDATION_ERROR');

    const inverted = await makeApp(fakeDb(['reports.attendant'])).request(
      '/reports/attendant-handovers?stationId=st-1&from=2026-03-31&to=2026-03-01',
    );
    expect(inverted.status).toBe(400);
    expect(((await inverted.json()) as any).error.code).toBe('VALIDATION_ERROR');
  });

  it('returns an empty attendant list when the range holds no closed-shift handovers', async () => {
    const res = await makeApp(fakeDb(['reports.attendant'], [])).request(URL);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.data.attendants).toEqual([]);
  });
});

/** Every read returns no rows: an empty range for the Decantation Report. */
function emptyDb() {
  const builder: any = {
    from: () => builder,
    innerJoin: () => builder,
    leftJoin: () => builder,
    where: () => builder,
    orderBy: () => builder,
    limit: () => builder,
    then: (resolve: (v: unknown[]) => void) => Promise.resolve([]).then(resolve),
  };
  return { select: () => builder };
}

describe('GET /reports/decantations (roles: Owner, Manager, Accountant)', () => {
  const DEC_URL = '/reports/decantations?stationId=st-1&from=2026-03-01&to=2026-03-31';

  it.each(['Attendant', 'Staff'])('refuses a %s with FORBIDDEN', async (role) => {
    const res = await makeApp(fakeDb([]), role).request(DEC_URL);
    expect(res.status).toBe(403);
    const body = (await res.json()) as any;
    expect(body.error.code).toBe('FORBIDDEN');
  });

  it.each(['Owner', 'Manager', 'Accountant'])('admits a %s', async (role) => {
    const res = await makeApp(emptyDb(), role).request(DEC_URL);
    expect(res.status).toBe(200);
  });
});
