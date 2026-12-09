import { describe, expect, it } from 'vite-plus/test';
import { GetTankVariationReport } from './get-tank-variation-report.js';
import type { TankVariationReportReader, TankVariationReportSource } from './ports.js';
import { FixedClock, SequentialIdGenerator, type ExecutionContext } from '../../../kernel/index.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const T1 = '33333333-3333-4333-8333-333333333301';
const T2 = '33333333-3333-4333-8333-333333333302';
const P_MS = '44444444-4444-4444-8444-444444444401';
const P_HSD = '44444444-4444-4444-8444-444444444402';

function makeCtx(): ExecutionContext {
  return {
    organizationId: ORG,
    stationId: STATION,
    businessDayId: null,
    actorId: '55555555-5555-4555-8555-555555555501',
    correlationId: null,
    clock: new FixedClock(new Date('2026-10-10T10:00:00.000Z')),
    ids: new SequentialIdGenerator('tank-variation-test'),
  };
}

function makeFixture(): TankVariationReportSource {
  return {
    days: [
      { businessDate: '2026-10-01', status: 'CLOSED' },
      { businessDate: '2026-10-02', status: 'CLOSED' },
      { businessDate: '2026-10-03', status: 'OPEN' },
    ],
    tanks: [
      {
        tankId: T1,
        tankName: 'T1',
        productId: P_MS,
        productName: 'Motor Spirit',
        productCode: 'MS',
        capacity: 20000,
        unit: 'L',
        costPrice: 92.5,
        varianceTolerancePct: 0.75,
        openingBeforeRange: 10000,
      },
      {
        tankId: T2,
        tankName: 'T2',
        productId: P_HSD,
        productName: 'High Speed Diesel',
        productCode: 'HSD',
        capacity: 20000,
        unit: 'L',
        costPrice: 86,
        varianceTolerancePct: 0.5,
        openingBeforeRange: 15000,
      },
    ],
    movements: [
      // Day 1 T1: 10000 + 0 - 2000 = 8000; dip 7990 -> -10 L (-0.5% within 0.75% -> Evaporation Loss)
      {
        businessDate: '2026-10-01',
        dayStatus: 'CLOSED',
        tankId: T1,
        receipts: 0,
        loads: 0,
        sales: 2000,
        adjusted: 0,
        dipClosing: 7990,
        reason: 'Evaporation',
        note: null,
      },
      // Day 2 T1: carries forward 7990; + 5000 - 2000 = 10990; dip 10950 -> -40 L (-2.0% > 0.75% -> Loss)
      {
        businessDate: '2026-10-02',
        dayStatus: 'CLOSED',
        tankId: T1,
        receipts: 5000,
        loads: 1,
        sales: 2000,
        adjusted: 0,
        dipClosing: 10950,
        reason: 'Leakage',
        note: 'Suspected valve seep',
      },
      // Day 3 T1 (OPEN preview): carries forward 10950; - 1000 = 9950; no dip yet
      {
        businessDate: '2026-10-03',
        dayStatus: 'OPEN',
        tankId: T1,
        receipts: 0,
        loads: 0,
        sales: 1000,
        adjusted: 0,
        dipClosing: null,
        reason: null,
        note: null,
      },
      // Day 1 T2: 15000 - 4000 = 11000; dip 11025 -> +25 L (+0.625% > 0.5% -> Excess)
      {
        businessDate: '2026-10-01',
        dayStatus: 'CLOSED',
        tankId: T2,
        receipts: 0,
        loads: 0,
        sales: 4000,
        adjusted: 0,
        dipClosing: 11025,
        reason: 'Meter Error',
        note: null,
      },
      // Day 2 T2: carries forward 11025; - 2000 = 9025; dip 9025 -> 0 L (OK)
      {
        businessDate: '2026-10-02',
        dayStatus: 'CLOSED',
        tankId: T2,
        receipts: 0,
        loads: 0,
        sales: 2000,
        adjusted: 0,
        dipClosing: 9025,
        reason: null,
        note: null,
      },
    ],
    filterOptions: {
      tanks: [
        { id: T1, name: 'T1', productId: P_MS, productName: 'Motor Spirit', productCode: 'MS' },
        {
          id: T2,
          name: 'T2',
          productId: P_HSD,
          productName: 'High Speed Diesel',
          productCode: 'HSD',
        },
      ],
      fuels: [
        { id: P_MS, name: 'Motor Spirit', code: 'MS' },
        { id: P_HSD, name: 'High Speed Diesel', code: 'HSD' },
      ],
    },
  };
}

describe('GetTankVariationReport', () => {
  it('validates stationId and date ordering', async () => {
    const reader: TankVariationReportReader = { read: async () => makeFixture() };
    const uc = new GetTankVariationReport({ reader });

    const badStation = await uc.execute(
      { stationId: 'not-a-uuid', from: '2026-10-01', to: '2026-10-03' },
      makeCtx(),
    );
    expect(badStation).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });

    const badRange = await uc.execute(
      { stationId: STATION, from: '2026-10-05', to: '2026-10-01' },
      makeCtx(),
    );
    expect(badRange).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
  });

  it('computes per-day variance, carries forward physical dip, and summarizes per tank', async () => {
    const reader: TankVariationReportReader = { read: async () => makeFixture() };
    const uc = new GetTankVariationReport({ reader });

    const res = await uc.execute(
      { stationId: STATION, from: '2026-10-01', to: '2026-10-03' },
      makeCtx(),
    );
    expect(res.success).toBe(true);
    if (!res.success) return;

    const r = res.data;
    expect(r.previewDates).toEqual(['2026-10-03']);
    expect(r.uniformTolerancePct).toBeNull(); // 0.75 vs 0.5
    expect(r.totals).toEqual({
      opening: 25000,
      receipts: 5000,
      sales: 11000,
      bookClosing: 19000,
      dipClosing: 19975,
      netVariancePct: -0.23,
      abnormalNetL: -15,
    });
    expect(r.kpis).toEqual({
      totalExcessL: 25,
      totalLossL: -50,
      netVarianceL: -25,
      // T1: -50 * 92.5 = -4625; T2: 25 * 86 = 2150 -> -2475
      netVarianceValue: -2475,
      abnormalDays: 2,
    });

    const t1 = r.tanks.find((t) => t.tankId === T1)!;
    expect(t1).toMatchObject({
      opening: 10000,
      receipts: 5000,
      loads: 1,
      sales: 5000,
      bookClosing: 10000,
      dipClosing: 10950,
      gainL: 0,
      lossL: -50,
      netL: -50,
      netValue: -4625,
      daysWithDip: 2,
      daysOver: 1,
    });

    const t1Day1 = r.days.find((d) => d.tankId === T1 && d.date === '2026-10-01')!;
    expect(t1Day1).toMatchObject({
      openingBook: 10000,
      bookClosing: 8000,
      dipClosing: 7990,
      varianceL: -10,
      variancePct: -0.5,
      overLimit: false,
      remark: 'Evaporation Loss',
      reason: 'Evaporation',
    });

    const t1Day2 = r.days.find((d) => d.tankId === T1 && d.date === '2026-10-02')!;
    expect(t1Day2).toMatchObject({
      openingBook: 7990,
      receipts: 5000,
      sales: 2000,
      bookClosing: 10990,
      dipClosing: 10950,
      varianceL: -40,
      variancePct: -2,
      overLimit: true,
      remark: 'Loss',
      reason: 'Leakage',
      note: 'Suspected valve seep',
    });

    const t1Day3 = r.days.find((d) => d.tankId === T1 && d.date === '2026-10-03')!;
    expect(t1Day3).toMatchObject({
      isPreview: true,
      openingBook: 10950,
      bookClosing: 9950,
      dipClosing: null,
      varianceL: null,
      variancePct: null,
      overLimit: false,
      remark: null,
    });

    expect(r.abnormalRows.map((d) => `${d.date}:${d.tankName}`)).toEqual([
      '2026-10-01:T2',
      '2026-10-02:T1',
    ]);
  });

  it('flags non-zero variance on zero-sales day as abnormal', async () => {
    const fixture = makeFixture();
    fixture.days = [{ businessDate: '2026-10-01', status: 'CLOSED' }];
    fixture.tanks = [fixture.tanks[0]];
    fixture.movements = [
      {
        businessDate: '2026-10-01',
        dayStatus: 'CLOSED',
        tankId: T1,
        receipts: 0,
        loads: 0,
        sales: 0,
        adjusted: 0,
        dipClosing: 9995,
        reason: 'Spillage',
        note: null,
      },
    ];
    const reader: TankVariationReportReader = { read: async () => fixture };
    const res = await new GetTankVariationReport({ reader }).execute(
      { stationId: STATION, from: '2026-10-01', to: '2026-10-01' },
      makeCtx(),
    );
    expect(res.success).toBe(true);
    if (!res.success) return;

    const row = res.data.days[0];
    expect(row.varianceL).toBe(-5);
    expect(row.variancePct).toBeNull();
    expect(row.overLimit).toBe(true);
    expect(row.remark).toBe('Loss');
  });
});
