import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { shiftsRouter } from './shifts.js';
import { makeFakeDb } from './test-fakes.js';

function appWithDb(selectQueue: unknown[][]) {
  const { db } = makeFakeDb(selectQueue);
  const app = new Hono<{ Variables: { db: unknown; user: unknown } }>();
  app.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', {
      id: 'user-1',
      email: 'attendant@example.com',
      fullName: 'Nabab Khan',
      organizationId: 'org-1',
      role: 'Staff',
      assignedStationIds: ['station-1'],
    });
    await next();
  });
  app.route('/shifts', shiftsRouter);
  return app;
}

const ASSIGNMENT_ROWS = [
  {
    sa: { shiftId: 'shift-1', duId: 'du-2', userId: 'user-1', openingFloat: '2000' },
    shift: {
      id: 'shift-1',
      stationId: 'station-1',
      shiftTemplateId: 'tpl-1',
      status: 'OPEN',
      openedAt: '2026-12-21T15:20:00Z',
    },
    du: { id: 'du-2', name: 'Dispenser 2', code: 'DU-2' },
  },
];

const NOZZLE_ROW = {
  nr: {
    openingReading: '749352.500',
    closingReading: '749352.500',
    volumeSold: '0.000',
    testingVolume: '0.000',
    unitPrice: '105.47',
  },
  nz: { id: 'nz-3', duId: 'du-2', name: 'N3', productId: 'prod-hsd', tankId: 'tank-1' },
  prod: { id: 'prod-hsd', name: 'Diesel', code: 'HSD', unit: 'L' },
  tnk: { id: 'tank-1', name: 'T-1' },
};

describe('GET /shifts/my-assignment', () => {
  it('returns only Payment Terminals assigned to the attendant DU, excluding unassigned POS', async () => {
    const app = appWithDb([
      ASSIGNMENT_ROWS,
      [{ id: 'tpl-1', name: 'Morning Shift' }],
      [{ id: 'station-1', name: 'UB TRADERS', code: 'UBT' }],
      [],
      // One bound to DU-2, one unassigned (duId: null), one bound to DU-1
      [
        {
          link: { terminalId: 'term-2', duId: 'du-2' },
          term: { id: 'term-2', label: 'Paytm POS 2', supportsCard: true, supportsUpi: true },
        },
        {
          link: { terminalId: 'term-5', duId: null },
          term: { id: 'term-5', label: 'Paytm POS 5', supportsCard: true, supportsUpi: true },
        },
        {
          link: { terminalId: 'term-6', duId: 'du-1' },
          term: { id: 'term-6', label: 'Paytm POS 6', supportsCard: true, supportsUpi: true },
        },
      ],
      [],
      [],
      [],
      [],
      [{ id: 'term-2' }],
    ]);

    const res = await app.request('/shifts/my-assignment');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      data: { dispenserUnits: { terminals: { terminalId: string; label: string }[] }[] };
    };
    expect(body.success).toBe(true);
    expect(body.data.dispenserUnits[0].terminals.map((t) => t.terminalId)).toEqual(['term-2']);
  });

  it('returns closingReading as null before a handover is recorded when closing equals opening', async () => {
    const app = appWithDb([
      ASSIGNMENT_ROWS,
      [{ id: 'tpl-1', name: 'Morning Shift' }],
      [{ id: 'station-1', name: 'UB TRADERS', code: 'UBT' }],
      [NOZZLE_ROW],
      [],
      [],
      [],
      [],
      [],
      [],
    ]);

    const res = await app.request('/shifts/my-assignment');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      data: {
        dispenserUnits: { nozzles: { openingReading: number; closingReading: number | null }[] }[];
      };
    };
    expect(body.success).toBe(true);
    expect(body.data.dispenserUnits[0].nozzles[0].openingReading).toBe(749352.5);
    expect(body.data.dispenserUnits[0].nozzles[0].closingReading).toBeNull();
  });

  it('preserves closingReading equal to opening once a handover has been recorded', async () => {
    const app = appWithDb([
      ASSIGNMENT_ROWS,
      [{ id: 'tpl-1', name: 'Morning Shift' }],
      [{ id: 'station-1', name: 'UB TRADERS', code: 'UBT' }],
      [NOZZLE_ROW],
      [],
      [{ id: 'ho-1', duId: 'du-2', cashHandedOver: '2000' }],
      [],
      [],
      [],
      [],
    ]);

    const res = await app.request('/shifts/my-assignment');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      data: {
        dispenserUnits: { nozzles: { openingReading: number; closingReading: number | null }[] }[];
      };
    };
    expect(body.success).toBe(true);
    expect(body.data.dispenserUnits[0].nozzles[0].closingReading).toBe(749352.5);
  });
});
