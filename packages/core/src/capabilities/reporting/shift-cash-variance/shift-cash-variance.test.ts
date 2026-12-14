import { describe, expect, it } from 'vite-plus/test';
import { CASH_VARIANCE_MODEL_TWO_LEVEL } from '@pump/shared';
import { FixedClock, SequentialIdGenerator, type ExecutionContext } from '../../../kernel/index.js';
import { composeShiftCashVarianceReport } from './compose.js';
import { GetShiftCashVariance } from './get-shift-cash-variance.js';
import type { ShiftCashVarianceReader, ShiftCashVarianceSourceRow } from './ports.js';

const STATION = '22222222-2222-4222-8222-222222222222';
const ATT_1 = '66666666-6666-4666-8666-666666666601';
const ATT_2 = '66666666-6666-4666-8666-666666666602';
const DU_1 = '33333333-3333-4333-8333-333333333301';
const DU_2 = '33333333-3333-4333-8333-333333333302';
const SH_1 = '44444444-4444-4444-8444-444444444401';
const SH_2 = '44444444-4444-4444-8444-444444444402';
const SH_3 = '44444444-4444-4444-8444-444444444403';

function sampleRows(): ShiftCashVarianceSourceRow[] {
  return [
    {
      shiftId: SH_1,
      businessDate: '2026-04-01',
      shiftSequence: 1,
      shiftTemplateName: 'Morning',
      closedAt: '2026-04-01T14:00:00.000Z',
      denominationCount: { '500': 20, '200': 5, '100': 4, '50': 1 },
      snapshot: {
        cashVarianceModel: CASH_VARIANCE_MODEL_TWO_LEVEL,
        closingCash: 11450,
        expectedDrawerCash: 11500,
        cashVariance: -50,
        officeCountVariance: -50,
        attendantVariance: -400,
        unassignedCloseCashDrops: 500,
        drawers: [
          {
            attendantId: ATT_1,
            attendantName: 'Ravi',
            duId: DU_1,
            duName: 'DU 1',
            openingFloat: 1000,
            cashSales: 10000,
            cashDrops: 2000,
            closeCashDrops: 500,
            expectedCash: 8500,
            cashHandedOver: 8100,
            variance: -400,
          },
          {
            attendantId: ATT_2,
            attendantName: 'Meera',
            duId: DU_2,
            duName: 'DU 2',
            openingFloat: 1000,
            cashSales: 3900,
            cashDrops: 1000,
            closeCashDrops: 0,
            expectedCash: 3900,
            cashHandedOver: 3900,
            variance: 0,
          },
        ],
      },
    },
    {
      shiftId: SH_2,
      businessDate: '2026-04-01',
      shiftSequence: 2,
      shiftTemplateName: 'Evening',
      closedAt: '2026-04-01T22:00:00.000Z',
      denominationCount: null,
      snapshot: {
        cashVarianceModel: CASH_VARIANCE_MODEL_TWO_LEVEL,
        closingCash: 9000,
        expectedDrawerCash: 9000,
        cashVariance: 0,
        officeCountVariance: 0,
        attendantVariance: 0,
        unassignedCloseCashDrops: 0,
        drawers: [
          {
            attendantId: ATT_1,
            attendantName: 'Ravi',
            duId: DU_1,
            duName: 'DU 1',
            openingFloat: 1000,
            cashSales: 8000,
            cashDrops: 0,
            closeCashDrops: 0,
            expectedCash: 9000,
            cashHandedOver: 9000,
            variance: 0,
          },
        ],
      },
    },
    {
      shiftId: SH_3,
      businessDate: '2026-04-02',
      shiftSequence: 1,
      shiftTemplateName: 'Morning',
      closedAt: '2026-04-02T14:00:00.000Z',
      denominationCount: { '500': 10, '100': 2 },
      snapshot: {
        cashVarianceModel: CASH_VARIANCE_MODEL_TWO_LEVEL,
        closingCash: 5250,
        expectedDrawerCash: 5200,
        cashVariance: 50,
        officeCountVariance: 50,
        attendantVariance: 100,
        unassignedCloseCashDrops: 0,
        drawers: [
          {
            attendantId: ATT_2,
            attendantName: 'Meera',
            duId: DU_2,
            duName: 'DU 2',
            openingFloat: 1000,
            cashSales: 4100,
            cashDrops: 0,
            closeCashDrops: 0,
            expectedCash: 5100,
            cashHandedOver: 5200,
            variance: 100,
          },
        ],
      },
    },
  ];
}

describe('composeShiftCashVarianceReport', () => {
  it('composes two-level drawer and office variances, day totals, and denominations', () => {
    const report = composeShiftCashVarianceReport(sampleRows(), {
      stationId: STATION,
      from: '2026-04-01',
      to: '2026-04-02',
      generatedAt: '2026-04-03T00:00:00.000Z',
    });

    expect(report.summary).toEqual({
      shiftCount: 3,
      drawerCount: 4,
      attendantVariance: -300,
      officeVariance: 0,
      netVariance: -300,
      shiftsWithVariance: 2,
      largestShort: {
        amount: -400,
        attendantName: 'Ravi',
        shiftLabel: '20260401-1',
        date: '2026-04-01',
      },
    });

    // Combined handover + named close drops on Ravi's drawer so Opening + Sales - Drops = Expected
    expect(report.shifts[0].drawers.find((d) => d.attendantId === ATT_1)).toMatchObject({
      openingFloat: 1000,
      cashSales: 10000,
      cashDrops: 2500,
      expected: 8500,
      declared: 8100,
      variance: -400,
    });

    expect(report.days).toEqual([
      {
        date: '2026-04-01',
        shifts: 2,
        openingFloat: 3000,
        cashSales: 21900,
        cashDrops: 3500,
        expected: 21400,
        declared: 21000,
        attendantVariance: -400,
        officeVariance: -50,
        totalVariance: -450,
      },
      {
        date: '2026-04-02',
        shifts: 1,
        openingFloat: 1000,
        cashSales: 4100,
        cashDrops: 0,
        expected: 5100,
        declared: 5200,
        attendantVariance: 100,
        officeVariance: 50,
        totalVariance: 150,
      },
    ]);

    // Latest shift with denominationCount is SH_3 (2026-04-02)
    expect(report.denominations).toEqual({
      shiftId: SH_3,
      shiftLabel: '20260402-1',
      date: '2026-04-02',
      counted: 5200,
      lines: [
        { denomination: 500, label: '₹500', count: 10, value: 5000 },
        { denomination: 100, label: '₹100', count: 2, value: 200 },
      ],
    });
  });

  it('filters by varianceOnly while keeping shiftCount accurate', () => {
    const report = composeShiftCashVarianceReport(
      sampleRows(),
      {
        stationId: STATION,
        from: '2026-04-01',
        to: '2026-04-02',
        generatedAt: '2026-04-03T00:00:00.000Z',
      },
      { varianceOnly: true },
    );

    expect(report.summary.shiftCount).toBe(3);
    expect(report.summary.shiftsWithVariance).toBe(2);
    expect(report.shifts.map((s) => s.shiftId)).toEqual([SH_1, SH_3]);
    // Zero-variance drawer (Meera on SH_1) is excluded in varianceOnly mode
    expect(report.shifts[0].drawers).toHaveLength(1);
    expect(report.shifts[0].drawers[0].attendantId).toBe(ATT_1);
  });

  it('filters by attendantId and duId', () => {
    const report = composeShiftCashVarianceReport(
      sampleRows(),
      {
        stationId: STATION,
        from: '2026-04-01',
        to: '2026-04-02',
        generatedAt: '2026-04-03T00:00:00.000Z',
      },
      { attendantId: ATT_2, duId: DU_2 },
    );

    expect(report.shifts.map((s) => s.shiftId)).toEqual([SH_1, SH_3]);
    expect(report.summary.drawerCount).toBe(2);
    expect(report.summary.attendantVariance).toBe(100);
  });

  it('handles legacy single-level snapshots without cashVarianceModel >= 2', () => {
    const report = composeShiftCashVarianceReport(
      [
        {
          shiftId: SH_1,
          businessDate: '2026-04-01',
          shiftSequence: 1,
          shiftTemplateName: 'Morning',
          closedAt: '2026-04-01T14:00:00.000Z',
          denominationCount: null,
          snapshot: {
            closingCash: 9800,
            expectedDrawerCash: 10000,
            cashVariance: -200,
          },
        },
      ],
      {
        stationId: STATION,
        from: '2026-04-01',
        to: '2026-04-01',
        generatedAt: '2026-04-03T00:00:00.000Z',
      },
    );

    expect(report.shifts[0].twoLevel).toBe(false);
    expect(report.shifts[0].drawers).toEqual([]);
    expect(report.shifts[0].officeVariance).toBe(-200);
    expect(report.summary.attendantVariance).toBe(0);
    expect(report.summary.officeVariance).toBe(-200);
    expect(report.summary.largestShort).toBeNull();
  });
});

describe('GetShiftCashVariance', () => {
  it('validates input and enforces station scope', async () => {
    const reader: ShiftCashVarianceReader = {
      read: async () => [],
    };
    const uc = new GetShiftCashVariance({ reader });
    const ctx: ExecutionContext = {
      organizationId: 'org-1',
      stationId: STATION,
      businessDayId: null,
      actorId: 'user-1',
      correlationId: 'corr-1',
      clock: new FixedClock(new Date('2026-04-03T10:00:00.000Z')),
      ids: new SequentialIdGenerator(),
    };

    const badDate = await uc.execute(
      { stationId: STATION, from: '2026-04-05', to: '2026-04-01' },
      ctx,
    );
    expect(badDate.success).toBe(false);

    const wrongStation = await uc.execute(
      { stationId: '99999999-9999-4999-8999-999999999999', from: '2026-04-01', to: '2026-04-02' },
      ctx,
    );
    expect(wrongStation.success).toBe(false);
    if (!wrongStation.success) expect(wrongStation.error.code).toBe('FORBIDDEN');

    const okRes = await uc.execute(
      { stationId: STATION, from: '2026-04-01', to: '2026-04-02' },
      ctx,
    );
    expect(okRes.success).toBe(true);
    if (okRes.success) {
      expect(okRes.data.generatedAt).toBe('2026-04-03T10:00:00.000Z');
      expect(okRes.data.shifts).toEqual([]);
    }
  });
});
