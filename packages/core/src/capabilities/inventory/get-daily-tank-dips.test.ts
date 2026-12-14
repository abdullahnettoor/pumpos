import { describe, expect, it } from 'vite-plus/test';
import { GetDailyTankDips, type DailyTankDipsReader } from './get-daily-tank-dips.js';
import type { ExecutionContext } from '../../kernel/index.js';

function makeCtx(overrides: Partial<ExecutionContext> = {}): ExecutionContext {
  return {
    organizationId: 'org-1',
    stationId: 'st-1',
    businessDayId: null,
    correlationId: null,
    actorId: 'user-1',
    timeZone: 'Asia/Kolkata',
    businessDayStartsAt: '06:00',
    clock: { now: () => new Date('2026-12-09T10:00:00.000Z') }, // 15:30 IST -> 2026-12-09
    ids: { newId: () => 'id-1' },
    ...overrides,
  };
}

describe('GetDailyTankDips', () => {
  it('computes expectedQuantity and resolves per-product tolerance and isToday', async () => {
    const reader: DailyTankDipsReader = {
      read: async () => ({
        businessDayStatus: 'OPEN',
        openShiftAtStation: true,
        tanks: [
          {
            tankId: 't-1',
            tankName: 'Tank 1',
            productId: 'p-1',
            productName: 'MS Petrol',
            productCode: 'MS',
            productUnit: 'L',
            varianceTolerancePct: 0.75,
            openingQuantity: 10000,
            receivedQuantity: 5000,
            soldQuantity: 3200,
            adjustedQuantity: 0,
            latestDip: null,
          },
          {
            tankId: 't-2',
            tankName: 'Tank 2',
            productId: 'p-2',
            productName: 'HSD Diesel',
            productCode: 'HSD',
            productUnit: 'L',
            varianceTolerancePct: null,
            openingQuantity: 15000,
            receivedQuantity: 0,
            soldQuantity: 4500,
            adjustedQuantity: -10,
            latestDip: {
              id: 'var-1',
              actualQuantity: 10480,
              expectedQuantity: 10490,
              varianceQuantity: -10,
              reason: 'Evaporation',
              note: null,
              createdAt: '2026-12-09T14:00:00.000Z',
            },
          },
        ],
      }),
    };

    const res = await new GetDailyTankDips({ reader }).execute({ stationId: 'st-1' }, makeCtx());
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data.businessDate).toBe('2026-12-09');
    expect(res.data.currentBusinessDate).toBe('2026-12-09');
    expect(res.data.isToday).toBe(true);
    expect(res.data.openShiftAtStation).toBe(true);
    expect(res.data.tanks[0]).toMatchObject({
      tankId: 't-1',
      varianceTolerancePct: 0.75,
      expectedQuantity: 11800,
      latestDip: null,
    });
    expect(res.data.tanks[1]).toMatchObject({
      tankId: 't-2',
      varianceTolerancePct: 0.5,
      expectedQuantity: 10490,
    });
    expect(res.data.tanks[1].latestDip?.actualQuantity).toBe(10480);
  });

  it('marks isToday false for a past businessDate and rejects invalid dates', async () => {
    const reader: DailyTankDipsReader = {
      read: async () => ({
        businessDayStatus: 'CLOSED',
        openShiftAtStation: false,
        tanks: [],
      }),
    };
    const uc = new GetDailyTankDips({ reader });

    const past = await uc.execute({ stationId: 'st-1', businessDate: '2026-12-08' }, makeCtx());
    expect(past.success).toBe(true);
    if (past.success) {
      expect(past.data.businessDate).toBe('2026-12-08');
      expect(past.data.isToday).toBe(false);
      expect(past.data.businessDayStatus).toBe('CLOSED');
    }

    const bad = await uc.execute({ stationId: 'st-1', businessDate: '12-08-2026' }, makeCtx());
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(bad.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('rejects a mismatched stationId in ExecutionContext', async () => {
    const reader: DailyTankDipsReader = {
      read: async () => ({
        businessDayStatus: 'NOT_OPENED',
        openShiftAtStation: false,
        tanks: [],
      }),
    };
    const res = await new GetDailyTankDips({ reader }).execute(
      { stationId: 'st-2' },
      makeCtx({ stationId: 'st-1' }),
    );
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.code).toBe('NOT_FOUND');
    }
  });
});
