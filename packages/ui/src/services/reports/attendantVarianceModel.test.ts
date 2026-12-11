import { describe, expect, it } from 'vite-plus/test';
import type { AttendantReportEntry } from '@pump/shared';
import { toAttendantVarianceGroups } from './attendantVarianceModel.js';

const entry: AttendantReportEntry = {
  attendantId: 'att-1',
  attendantName: 'Ravi',
  shiftsWorked: 1,
  handoverCount: 1,
  totals: {
    cashHandedOver: 1000,
    cardHandedOver: 200,
    upiHandedOver: 300,
    creditHandedOver: 100,
    expectedFuelSales: 1650,
    billedSales: 0,
    handoverProductSales: 0,
    creditSales: 0,
    varianceAmount: -50,
  },
  shifts: [
    {
      shiftId: 'shift-1',
      businessDate: '2026-03-01',
      shiftSequence: 1,
      shiftTemplateName: 'Morning',
      closedAt: '2026-03-01T14:00:00.000Z',
      dispensers: [
        {
          handoverId: 'h-1',
          duId: 'du-1',
          duName: 'DU 1',
          cashHandedOver: 1000,
          openingFloat: 200,
          cashDrops: 100,
          expectedCash: 1050,
          cardHandedOver: 200,
          upiHandedOver: 300,
          creditHandedOver: 100,
          expectedFuelSales: 1650,
          creditSales: 0,
          varianceAmount: -50,
          testingVolume: 5,
          terminals: [],
          nozzles: [],
        },
      ],
      cashHandedOver: 1000,
      cardHandedOver: 200,
      upiHandedOver: 300,
      creditHandedOver: 100,
      expectedFuelSales: 1650,
      billedSales: 0,
      handoverProductSales: 0,
      creditSales: 0,
      creditSaleLines: [],
      varianceAmount: -50,
      testingVolume: 5,
    },
  ],
};

describe('toAttendantVarianceGroups', () => {
  it('maps the R07 detail from persisted Handover reconciliation fields', () => {
    expect(toAttendantVarianceGroups([entry], true)).toEqual([
      {
        attendant: 'Ravi',
        shifts: 1,
        lines: [
          {
            date: '2026-03-01',
            shift: '1',
            du: 'DU 1',
            expected: 1050,
            declared: 1000,
            variance: -50,
          },
        ],
      },
    ]);
  });

  it('keeps the attendant group while excluding balanced drawers', () => {
    const balanced = structuredClone(entry);
    balanced.totals.varianceAmount = 0;
    balanced.shifts[0].varianceAmount = 0;
    balanced.shifts[0].dispensers[0].varianceAmount = 0;

    expect(toAttendantVarianceGroups([balanced], true)).toEqual([
      { attendant: 'Ravi', shifts: 1, lines: [] },
    ]);
  });
});
