import { describe, expect, it } from 'vite-plus/test';
import type { RecordHandoverResult } from '../../services/cloud.js';
import { cachedStatus, ravisHandover } from './shiftStatus.fixtures.js';
import {
  withAcceptedHandover,
  withCancelledActiveShift,
  withCustomerSale,
  withoutCustomerSale,
  withUpdatedOpenShiftSetup,
  type CustomerSaleEntry,
  type ShiftStatusSlice,
} from './shiftStatus.js';

describe('withAcceptedHandover', () => {
  it('updates the live board for a later open Shift without changing the oldest one', () => {
    const later = cachedStatus().activeShifts[0];
    const first = { ...later, id: 'older-shift' };
    const status = { activeShifts: [first, later] };
    const updated = withAcceptedHandover(status, ravisHandover);
    expect(updated.activeShifts[0]).toBe(first);
    expect(updated.activeShifts[1].handovers).toEqual(
      expect.arrayContaining([expect.objectContaining({ userId: 'u-ravi' })]),
    );
  });
  it('replaces staged expenses with the accepted lines and read-format totals', () => {
    const expenses = [
      {
        id: 'e',
        categoryId: 'c',
        mode: 'CASH_DRAWER' as const,
        amount: 25,
        note: null,
        vehicleNumber: null,
        unitPrice: null,
        nozzleId: null,
        productId: null,
        quantity: null,
        postedExpenseId: null,
      },
    ];
    const after = withAcceptedHandover(cachedStatus(), {
      ...ravisHandover,
      expenses,
      drawerExpenseTotal: 25,
    });
    expect(after.activeShifts[0].handovers.find((h) => h.userId === 'u-ravi')).toMatchObject({
      expenses,
      drawerExpenseTotal: '25',
      ownUseTotal: '0',
    });
  });
  it('records the Drawer from the answer: handover row, readings and reconciliation row', () => {
    const before = cachedStatus();
    const after = withAcceptedHandover(before, ravisHandover);
    const shift = after.activeShifts[0];

    const handover = shift.handovers.find((h) => h.userId === 'u-ravi');
    expect(handover).toMatchObject({
      id: 'h-1',
      userId: 'u-ravi',
      duId: 'du-1',
      cashHandedOver: '10700.00',
      varianceAmount: '-50.00',
      createdAt: '2026-10-15T09:10:00.000Z',
      attendantName: 'Ravi',
      duName: 'DU1',
      terminalEntries: [],
    });
    expect(handover).not.toHaveProperty('attendantId');

    expect(shift.nozzleReadings[0]).toMatchObject({
      closingReading: '1100',
      volumeSold: '100',
      testingVolume: '0',
      nozzleName: 'N1',
    });
    // Another Drawer's reading is untouched.
    expect(shift.nozzleReadings[1]).toBe(before.activeShifts[0].nozzleReadings[1]);

    expect(shift.reconciliation.drawers[0]).toEqual({
      attendantId: 'u-ravi',
      attendantName: 'Ravi',
      duId: 'du-1',
      duName: 'DU1',
      openingFloat: 500,
      cashSales: null,
      cashDrops: 0,
      drawerExpenseTotal: 0,
      ownUseTotal: 0,
      expectedCash: 10750,
      cashHandedOver: 10700,
      variance: -50,
    });
  });

  it('never writes a figure the answer does not carry: the shift-level totals stay', () => {
    const after = withAcceptedHandover(cachedStatus(), ravisHandover);
    const recon = after.activeShifts[0].reconciliation;
    expect(recon.cashSales).toBe(12614);
    expect(recon.expectedDrawerCash).toBe(13114);
    expect(recon.handoverCashDrops).toBe(0);
  });

  it('replaces a Drawer that handed over before, keeping its labels', () => {
    const replaced: RecordHandoverResult = {
      ...ravisHandover,
      handover: {
        ...ravisHandover.handover,
        id: 'h-2',
        attendantId: 'u-meena',
        duId: 'du-2',
        cashHandedOver: '13000.00',
        varianceAmount: '-114.00',
      },
      nozzleReadings: [],
      varianceAmount: -114,
      expectedCash: 13114,
      replaced: true,
    };
    const after = withAcceptedHandover(cachedStatus(), replaced);
    expect(after.activeShifts[0].handovers).toHaveLength(1);
    expect(after.activeShifts[0].handovers[0]).toMatchObject({
      userId: 'u-meena',
      cashHandedOver: '13000.00',
      varianceAmount: '-114.00',
      attendantName: 'Meena',
    });
    expect(after.activeShifts[0].reconciliation.drawers[1]).toMatchObject({
      cashHandedOver: 13000,
      variance: -114,
    });
  });

  it('drops an older answer that lands after a newer save of the same Drawer', () => {
    const newer = withAcceptedHandover(cachedStatus(), ravisHandover);
    const older: RecordHandoverResult = {
      ...ravisHandover,
      handover: {
        ...ravisHandover.handover,
        cashHandedOver: '9000.00',
        varianceAmount: '-1750.00',
        createdAt: '2026-10-15T09:05:00.000Z',
      },
      nozzleReadings: [{ ...ravisHandover.nozzleReadings[0], closingReading: 1080 }],
    };
    expect(withAcceptedHandover(newer, older)).toBe(newer);
    // The same answer replayed still applies (equal stamp): idempotent.
    expect(withAcceptedHandover(newer, ravisHandover).activeShifts[0].handovers).toEqual(
      newer.activeShifts[0].handovers,
    );
  });

  it('leaves the payload alone when the handover is for another shift', () => {
    const before = cachedStatus();
    const other = { ...ravisHandover, handover: { ...ravisHandover.handover, shiftId: 'shift-0' } };
    expect(withAcceptedHandover(before, other)).toBe(before);
    const idle: ShiftStatusSlice = { activeShifts: [] };
    expect(withAcceptedHandover(idle, ravisHandover)).toBe(idle);
  });
});

describe('withCancelledActiveShift', () => {
  it('removes just the cancelled Shift and its locks, and advances the legacy alias', () => {
    const first = { id: 'older-shift' };
    const second = { id: 'later-shift' };
    const busy = { shiftId: first.id, shiftLabel: '20260912-1' };
    const remaining = { shiftId: second.id, shiftLabel: '20260912-2' };
    const status = {
      activeShifts: [first, second],
      busyResources: {
        duIds: { du1: busy, du2: remaining },
        attendantIds: { u1: busy },
        terminalIds: { t1: busy },
      },
    };
    expect(withCancelledActiveShift(status, first.id)).toEqual({
      activeShifts: [second],
      busyResources: {
        duIds: { du2: remaining },
        attendantIds: {},
        terminalIds: {},
      },
    });
  });
});

describe('withUpdatedOpenShiftSetup', () => {
  it('patches openingFloat, attendantId + label, terminalLinks, and recalculated handovers', () => {
    const owner = { shiftId: cachedStatus().activeShifts[0].id, shiftLabel: '20261015-1' };
    const other = { shiftId: 'other', shiftLabel: '20261015-2' };
    const before = {
      ...cachedStatus(),
      busyResources: {
        duIds: { 'du-1': owner, 'du-2': owner, 'du-3': owner, 'du-4': other },
        attendantIds: { 'u-ravi': owner, 'u-old': owner },
        terminalIds: { 't-1': owner, 't-2': owner, 't-3': owner },
      },
      activeShifts: [
        {
          ...cachedStatus().activeShifts[0],
          businessDate: '2026-10-15',
          shiftSequence: 1,
          terminalLinks: [
            { id: 'tl-1', terminalId: 't-1', duId: 'du-1', label: 'POS A' },
            { id: 'tl-2', terminalId: 't-2', duId: null, label: 'POS B' },
          ],
        },
      ],
    };
    const after = withUpdatedOpenShiftSetup(
      before,
      {
        shiftId: before.activeShifts[0].id,
        isZeroState: false,
        reason: 'Fixed extra zero typo',
        staffAssignments: [
          { duId: 'du-1', userId: 'u-meena', openingFloat: 2000 },
          { duId: 'du-2', userId: 'u-ravi', openingFloat: 1000 },
        ],
        terminalLinks: [
          { terminalId: 't-1', duId: null },
          { terminalId: 't-2', duId: 'du-2' },
        ],
        recalculatedHandovers: [
          {
            id: 'h-2',
            openingFloat: '1000',
            expectedCash: '13614',
            varianceAmount: '-614',
          },
        ],
        reattributedCounts: { handovers: 0, sales: 0, customerTransactions: 0 },
        updatedOpeningReadings: [],
      },
      { staffNames: new Map([['u-meena', 'Meena']]) },
    );

    expect(after.activeShifts[0].staffAssignments[0]).toMatchObject({
      duId: 'du-1',
      userId: 'u-meena',
      userName: 'Meena',
      openingFloat: '2000',
    });
    expect(after.activeShifts[0].terminalLinks).toEqual([
      { id: 'tl-1', terminalId: 't-1', duId: null, label: 'POS A' },
      { id: 'tl-2', terminalId: 't-2', duId: 'du-2', label: 'POS B' },
    ]);
    expect(after.busyResources).toEqual({
      duIds: { 'du-1': owner, 'du-2': owner, 'du-4': other },
      attendantIds: { 'u-ravi': owner, 'u-meena': owner },
      terminalIds: { 't-1': owner, 't-2': owner },
    });
    expect(after.activeShifts[0].handovers[0]).toMatchObject({
      id: 'h-2',
      openingFloat: '1000',
      expectedCash: '13614',
      varianceAmount: '-614',
    });
  });
});

const creditEntry: CustomerSaleEntry = {
  id: 'ct-1',
  shiftId: 'shift-1',
  attendantId: 'u-ravi',
  duId: 'du-1',
  customerId: 'cust-1',
  vehicleId: null,
  productId: 'prod-diesel',
  transactionType: 'Credit Sale',
  amount: '4505.00',
  quantity: '50.000',
  unitPrice: '90.10',
  notes: null,
};
const labels = {
  customerName: 'Kerala Roadways',
  customerType: 'Fleet',
  productName: 'Diesel',
  productCode: 'HSD',
};

describe('withCustomerSale / withoutCustomerSale', () => {
  it('adds the sale to its Drawer, figures as numbers from the answer', () => {
    const after = withCustomerSale(cachedStatus(), creditEntry, labels);
    const ravi = after.activeShifts[0].staffAssignments[0];
    expect(ravi.creditSales).toEqual([
      {
        id: 'ct-1',
        customerId: 'cust-1',
        customerName: 'Kerala Roadways',
        customerType: 'Fleet',
        vehicleId: null,
        productId: 'prod-diesel',
        productName: 'Diesel',
        productCode: 'HSD',
        quantity: 50,
        unitPrice: 90.1,
        amount: 4505,
        notes: null,
      },
    ]);
    // The Drawer total is the server's: it comes with the refetch.
    expect(ravi.creditTotal).toBe(0);
    expect(after.activeShifts[0].staffAssignments[1].creditSales).toEqual([]);
  });

  it('files an OMC card sale under omcSales, on the handover too once it has one', () => {
    const omc = { ...creditEntry, id: 'ct-2', attendantId: 'u-meena', duId: 'du-2' };
    const after = withCustomerSale(
      cachedStatus(),
      { ...omc, transactionType: 'OMC Sale', customerId: null },
      labels,
    );
    expect(after.activeShifts[0].staffAssignments[1].omcSales).toHaveLength(1);
    expect(after.activeShifts[0].handovers[0].omcSales).toHaveLength(1);
    expect(after.activeShifts[0].handovers[0].creditSales).toEqual([]);
  });

  it('is idempotent for a replayed answer and a no-op off the open shift', () => {
    const once = withCustomerSale(cachedStatus(), creditEntry, labels);
    expect(withCustomerSale(once, creditEntry, labels)).toBe(once);
    const before = cachedStatus();
    expect(withCustomerSale(before, { ...creditEntry, shiftId: 'shift-0' }, labels)).toBe(before);
  });

  it('removes a voided sale wherever it is listed', () => {
    const withSale = withCustomerSale(cachedStatus(), creditEntry, labels);
    const after = withoutCustomerSale(withSale, 'shift-1', 'ct-1');
    expect(after.activeShifts[0].staffAssignments[0].creditSales).toEqual([]);
    expect(withoutCustomerSale(after, 'shift-1', 'ct-1')).toBe(after);
  });
});

describe('withUpdatedOpenShiftSetup (#848)', () => {
  it('adds newly activated DUs and removes deactivated DUs immediately', () => {
    const before = cachedStatus();
    const after = withUpdatedOpenShiftSetup(
      before,
      {
        shiftId: 'shift-1',
        isZeroState: true,
        reason: null,
        staffAssignments: [
          { duId: 'du-1', userId: 'u-ravi', openingFloat: 2000 },
          { duId: 'du-3', userId: 'u-meena', openingFloat: 500 },
        ],
        terminalLinks: [],
        recalculatedHandovers: [],
        reattributedCounts: { handovers: 0, sales: 0, customerTransactions: 0 },
        updatedOpeningReadings: [],
      },
      { staffNames: new Map([['u-meena', 'Meena']]) },
    );
    expect(after.activeShifts[0].staffAssignments.map((a: any) => a.duId)).toEqual([
      'du-1',
      'du-3',
    ]);
    expect(after.activeShifts[0].staffAssignments[1]).toMatchObject({
      duId: 'du-3',
      userId: 'u-meena',
      openingFloat: '500',
      userName: 'Meena',
    });
  });

  it('patches updated first-shift opening readings and recalculated handover expectedSales', () => {
    const before = cachedStatus();
    const after = withUpdatedOpenShiftSetup(before, {
      shiftId: 'shift-1',
      isZeroState: false,
      reason: 'Fixed decimals',
      staffAssignments: [{ duId: 'du-1', userId: 'u-ravi', openingFloat: 2000 }],
      terminalLinks: [],
      recalculatedHandovers: [
        {
          id: 'h-2',
          openingFloat: '2000',
          expectedSales: '160007.8',
          expectedCash: '18515.52',
          varianceAmount: '-3.52',
        },
      ],
      reattributedCounts: { handovers: 0, sales: 0, customerTransactions: 0 },
      updatedOpeningReadings: [
        {
          id: 'nr-1',
          nozzleId: 'nz-1',
          openingReading: '755053.260',
          closingReading: '755116.620',
          volumeSold: '63.360',
        },
      ],
    });
    expect(after.activeShifts[0].nozzleReadings?.[0]).toMatchObject({
      openingReading: '755053.260',
      closingReading: '755116.620',
      volumeSold: '63.360',
    });
    expect(after.activeShifts[0].handovers?.[0]).toMatchObject({
      expectedSales: '160007.8',
      expectedCash: '18515.52',
      varianceAmount: '-3.52',
    });
  });
});
