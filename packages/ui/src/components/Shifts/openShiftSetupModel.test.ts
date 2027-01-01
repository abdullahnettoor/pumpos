import { describe, expect, it } from 'vite-plus/test';
import {
  changedOpeningReadings,
  describeReattribution,
  detectReassignments,
  editableFirstShiftReadings,
  findBlockedTerminals,
  formatOpeningReadingDraft,
  isTerminalMoveBlocked,
  openingFloatWarning,
  openingReadingEditError,
  previousShiftFloatForDu,
} from './openShiftSetupModel.js';

describe('findBlockedTerminals & isTerminalMoveBlocked', () => {
  it('blocks detaching or moving a DU-linked terminal with non-zero card/UPI entries', () => {
    const blocked = findBlockedTerminals(
      [
        { terminalId: 't-1', duId: 'du-1' },
        { terminalId: 't-2', duId: 'du-1' },
      ],
      [
        {
          duId: 'du-1',
          terminalEntries: [
            { terminalId: 't-1', duId: 'du-1', cardAmount: '1500.00', upiAmount: '0' },
            { terminalId: 't-2', duId: 'du-1', cardAmount: '0', upiAmount: '0' },
          ],
        },
      ],
    );

    expect(blocked.has('t-1')).toBe(true);
    expect(blocked.get('t-1')).toMatchObject({
      cardAmount: 1500,
      upiAmount: 0,
      duIds: new Set(['du-1']),
    });
    expect(blocked.has('t-2')).toBe(false);

    expect(isTerminalMoveBlocked('t-1', 'du-1', null, blocked)).toBe(true);
    expect(isTerminalMoveBlocked('t-1', 'du-1', 'du-2', blocked)).toBe(true);
    expect(isTerminalMoveBlocked('t-1', 'du-1', 'du-1', blocked)).toBe(false);
    expect(isTerminalMoveBlocked('t-2', 'du-1', null, blocked)).toBe(false);
  });

  it('blocks moving a shared terminal away from the DU that declared entries on it', () => {
    const blocked = findBlockedTerminals(
      [{ terminalId: 't-shared', duId: null }],
      [
        {
          duId: 'du-2',
          terminalEntries: [
            { terminalId: 't-shared', duId: 'du-2', cardAmount: '0', upiAmount: '450.50' },
          ],
        },
      ],
    );

    expect(isTerminalMoveBlocked('t-shared', null, 'du-1', blocked)).toBe(true);
    expect(isTerminalMoveBlocked('t-shared', null, 'du-2', blocked)).toBe(false);
    expect(isTerminalMoveBlocked('t-shared', null, null, blocked)).toBe(false);
  });

  it('blocks moving a shared terminal to any single DU when multiple DUs have non-zero entries', () => {
    const blocked = findBlockedTerminals(
      [{ terminalId: 't-shared', duId: null }],
      [
        {
          duId: 'du-1',
          terminalEntries: [
            { terminalId: 't-shared', duId: 'du-1', cardAmount: '200', upiAmount: '0' },
          ],
        },
        {
          duId: 'du-2',
          terminalEntries: [
            { terminalId: 't-shared', duId: 'du-2', cardAmount: '0', upiAmount: '450.50' },
          ],
        },
      ],
    );

    expect(isTerminalMoveBlocked('t-shared', null, 'du-1', blocked)).toBe(true);
    expect(isTerminalMoveBlocked('t-shared', null, 'du-2', blocked)).toBe(true);
    expect(isTerminalMoveBlocked('t-shared', null, null, blocked)).toBe(false);
  });
});

describe('detectReassignments & describeReattribution', () => {
  const staff = new Map([
    ['u-1', 'Abu Huraira'],
    ['u-2', 'Ravi K'],
  ]);

  it('detects only changed DUs that have recorded activity', () => {
    const pending = detectReassignments(
      [
        {
          duId: 'du-1',
          duCode: 'DU-1',
          userId: 'u-1',
          userName: 'Abu Huraira',
          activity: {
            handoverExists: true,
            creditOmcSalesCount: 4,
            merchandiseSalesCount: 0,
            totalCount: 5,
          },
        },
        {
          duId: 'du-2',
          duCode: 'DU-2',
          userId: 'u-1',
          userName: 'Abu Huraira',
          activity: {
            handoverExists: false,
            creditOmcSalesCount: 0,
            merchandiseSalesCount: 0,
            totalCount: 0,
          },
        },
      ],
      [
        { duId: 'du-1', userId: 'u-2' },
        { duId: 'du-2', userId: 'u-2' },
      ],
      staff,
    );

    expect(pending).toHaveLength(1);
    expect(pending[0].duId).toBe('du-1');
    expect(describeReattribution(pending[0])).toBe(
      '1 handover and 4 credit/OMC sales will be re-attributed from Abu Huraira to Ravi K.',
    );
  });

  it('formats handover, credit/OMC, and product sale counts with natural grammar', () => {
    const message = describeReattribution({
      duId: 'du-1',
      duLabel: 'DU-1',
      fromUserId: 'u-1',
      fromUserName: 'Abu Huraira',
      toUserId: 'u-2',
      toUserName: 'Ravi K',
      activity: {
        handoverExists: true,
        creditOmcSalesCount: 1,
        merchandiseSalesCount: 2,
        totalCount: 4,
      },
    });
    expect(message).toBe(
      '1 handover, 1 credit/OMC sale, and 2 product sales will be re-attributed from Abu Huraira to Ravi K.',
    );
  });
});

describe('previousShiftFloatForDu & openingFloatWarning', () => {
  it('prefers matching DU float from lastShiftSummary drawers', () => {
    expect(
      previousShiftFloatForDu('du-2', {
        lastShift: { openingCash: 6000 },
        lastShiftSummary: {
          snapshotData: {
            openingCash: 6000,
            drawers: [
              { duId: 'du-1', openingFloat: 4000 },
              { duId: 'du-2', openingFloat: 2000 },
            ],
          },
        },
      }),
    ).toBe(2000);
  });

  it('falls back to lastShift openingFloat or average openingCash', () => {
    expect(previousShiftFloatForDu('du-1', { lastShift: { openingFloat: 2000 } })).toBe(2000);
    expect(
      previousShiftFloatForDu('du-1', {
        lastShiftSummary: { snapshotData: { openingCash: 4000 } },
        dispenserCount: 2,
      }),
    ).toBe(2000);
    expect(previousShiftFloatForDu('du-1', { lastShift: null, lastShiftSummary: null })).toBeNull();
  });

  it('warns only when entered float exceeds 3x the previous shift float', () => {
    expect(openingFloatWarning(6000, 2000)).toBeNull();
    expect(openingFloatWarning(6001, 2000)).toBe('Usually ₹2,000 — double-check for an extra zero');
    expect(openingFloatWarning(20000, 2000)).toBe(
      'Usually ₹2,000 — double-check for an extra zero',
    );
    expect(openingFloatWarning(20000, 0)).toBeNull();
    expect(openingFloatWarning(20000, null)).toBeNull();
  });

  it('filters first-shift opening readings fail-closed and validates decimals and bounds', () => {
    const readings = [
      {
        id: 'nr-1',
        nozzleId: 'n-1',
        duId: 'du-1',
        openingReading: '755053.000',
        closingReading: '755116.620',
        testingVolume: '10.000',
        hasPriorClosedShift: false,
      },
      {
        id: 'nr-2',
        nozzleId: 'n-2',
        duId: 'du-1',
        openingReading: '100.000',
        closingReading: '100.000',
        testingVolume: '0.000',
        hasPriorClosedShift: true,
      },
      {
        id: 'nr-3',
        nozzleId: 'n-3',
        duId: 'du-2',
        openingReading: '200.000',
        closingReading: '200.000',
        testingVolume: '0.000',
        hasPriorClosedShift: false,
      },
      {
        id: 'nr-4',
        nozzleId: 'n-4',
        duId: 'du-1',
        openingReading: '300.000',
        closingReading: '300.000',
        testingVolume: '0.000',
      },
    ];
    expect(editableFirstShiftReadings(readings, new Set(['du-1'])).map((r) => r.nozzleId)).toEqual([
      'n-1',
    ]);
    expect(formatOpeningReadingDraft('755053.000')).toBe('755053');
    expect(formatOpeningReadingDraft('755053.260')).toBe('755053.26');

    const handed = new Set(['du-1']);
    expect(openingReadingEditError(readings[0]!, '755053.26', handed)).toBeNull();
    expect(openingReadingEditError(readings[0]!, '755053.2612', handed)).toMatch(/3 decimal/i);
    expect(openingReadingEditError(readings[0]!, '755120', handed)).toMatch(/closing reading/i);
    expect(openingReadingEditError(readings[0]!, '755110', handed)).toMatch(/testing volume/i);
    // Untouched reading on du-2 can increase freely above initial closing.
    expect(openingReadingEditError(readings[2]!, '205.125', handed)).toBeNull();

    expect(
      changedOpeningReadings([readings[0]!, readings[2]!], {
        'n-1': '755053.000',
        'n-3': '200.5',
      }),
    ).toEqual([{ nozzleId: 'n-3', openingReading: 200.5 }]);
  });
});
