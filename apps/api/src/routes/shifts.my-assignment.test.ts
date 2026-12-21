import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { shiftsRouter } from './shifts.js';

function fakeDb(results: unknown[][]) {
  let index = 0;
  const nextResult = () => results[index++] ?? [];
  const makeChain = () => {
    const chain: Record<string, unknown> = {
      from: () => chain,
      innerJoin: () => chain,
      leftJoin: () => chain,
      where: () => chain,
      limit: () => Promise.resolve(nextResult()),
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve(nextResult()).then(resolve, reject),
    };
    return chain;
  };
  return { select: () => makeChain() };
}

function appWithDb(results: unknown[][]) {
  const app = new Hono<{ Variables: { db: any; user: any } }>();
  app.use('*', async (c, next) => {
    c.set('db', fakeDb(results));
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

describe('GET /shifts/my-assignment', () => {
  it('returns only Payment Terminals assigned to the attendant DU, excluding unassigned POS', async () => {
    const app = appWithDb([
      // 1. assignmentRows
      [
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
      ],
      // 2. templateRows
      [{ id: 'tpl-1', name: 'Morning Shift' }],
      // 3. stationRows
      [{ id: 'station-1', name: 'UB TRADERS', code: 'UBT' }],
      // 4. nozzleRows
      [],
      // 5. terminalRows: one bound to DU-2, one unassigned (duId: null), one bound to DU-1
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
      // 6. myHandovers
      [],
      // 7. myEntries
      [],
      // 8. creditSaleRows
      [],
      // 9. omcSaleRows
      [],
      // 10. configuredTerminal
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
      // 1. assignmentRows
      [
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
      ],
      // 2. templateRows
      [{ id: 'tpl-1', name: 'Morning Shift' }],
      // 3. stationRows
      [{ id: 'station-1', name: 'UB TRADERS', code: 'UBT' }],
      // 4. nozzleRows (OpenShift initializes closing_reading = opening_reading, volume_sold = 0)
      [
        {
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
        },
      ],
      // 5. terminalRows
      [],
      // 6. myHandovers (none yet)
      [],
      // 7. myEntries
      [],
      // 8. creditSaleRows
      [],
      // 9. omcSaleRows
      [],
      // 10. configuredTerminal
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
});
