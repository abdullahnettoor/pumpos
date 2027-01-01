import { describe, expect, it } from 'vite-plus/test';
import {
  alertBadgeCounts,
  countOverdueCustomers,
  deriveStationAlerts,
} from './useStationAlerts.js';

describe('deriveStationAlerts', () => {
  it('presents over-capacity book stock as informational with reconciliation context', () => {
    const [alert] = deriveStationAlerts([
      {
        id: 'tank-1',
        name: 'Diesel Tank 1',
        productName: 'Diesel',
        capacity: 20_000,
        currentVolume: 23_800,
      },
    ]);

    expect(alert).toMatchObject({
      severity: 'info',
      title: 'Diesel Tank 1 book stock over capacity',
      actionPath: '/inventory',
      actionTab: 'tanks',
    });
    expect(alert.meta).toContain('119%');
    expect(alert.meta).toContain('Open-shift dispensed fuel');
    expect(alert.meta).toContain('reconciles when the shift closes');
  });

  it('adds days of cover to a low-stock alert, singular under a day', () => {
    const [critical, low] = deriveStationAlerts([
      {
        id: 't1',
        name: 'Tank 1',
        productName: 'Petrol',
        capacity: 10_000,
        currentVolume: 3_000,
        daysOfCover: 2.6,
      },
      {
        id: 't2',
        name: 'Tank 2',
        productName: 'Diesel',
        capacity: 10_000,
        currentVolume: 900,
        daysOfCover: 0.9,
      },
    ]);
    expect(critical.meta).toBe('Diesel · 9% · 900 L · 0.9 day of cover left');
    expect(low.meta).toBe('Petrol · 30% · 3,000 L · 2.6 days of cover left');
  });

  it('leaves the alert copy alone without sales history', () => {
    const [alert] = deriveStationAlerts([
      {
        id: 't1',
        name: 'Tank 1',
        productName: 'Petrol',
        capacity: 10_000,
        currentVolume: 3_000,
        daysOfCover: null,
      },
    ]);
    expect(alert.meta).toBe('Petrol · 30% · 3,000 L');
  });

  it('shows a pending-measurement alert alongside the low-stock alert', () => {
    const alerts = deriveStationAlerts([
      {
        id: 't1',
        name: 'Petrol Tank',
        productName: 'Petrol',
        capacity: 10_000,
        currentVolume: 900,
        waitingOnDecantation: true,
      },
    ]);

    expect(alerts).toHaveLength(2);
    expect(alerts.map((alert) => alert.title)).toEqual([
      'Petrol Tank critically low',
      'Petrol Tank waiting on decantation',
    ]);
    expect(alerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'tank-t1',
          title: 'Petrol Tank critically low',
          actionEntityId: 't1',
        }),
        expect.objectContaining({
          id: 'decantation-t1',
          title: 'Petrol Tank waiting on decantation',
          meta: 'Pending measurement',
          actionEntityId: 't1',
        }),
      ]),
    );
  });
});

describe('deriveStationAlerts — station tank levels (#520)', () => {
  const tank = {
    id: 't1',
    name: 'Petrol Tank',
    productName: 'Petrol',
    capacity: 10_000,
    currentVolume: 3_000,
  };

  it('uses the 25 / 40 defaults', () => {
    expect(deriveStationAlerts([{ ...tank, currentVolume: 2_400 }])[0]?.title).toBe(
      'Petrol Tank critically low',
    );
    expect(deriveStationAlerts([{ ...tank, currentVolume: 3_900 }])[0]?.title).toBe(
      'Petrol Tank running low',
    );
    expect(deriveStationAlerts([{ ...tank, currentVolume: 4_000 }])).toEqual([]);
  });

  it('follows the station thresholds', () => {
    const levels = { criticalBelowPct: 35, lowBelowPct: 50 };
    expect(deriveStationAlerts([tank], [], null, null, levels)[0]?.title).toBe(
      'Petrol Tank critically low',
    );
    const relaxed = { criticalBelowPct: 10, lowBelowPct: 20 };
    expect(deriveStationAlerts([tank], [], null, null, relaxed)).toEqual([]);
  });
});

describe('deriveStationAlerts — shift to-dos', () => {
  const TZ = 'Asia/Kolkata';
  // 2026-10-12 15:00 IST
  const NOW = Date.parse('2026-10-12T09:30:00.000Z');
  const shift = (over: Record<string, unknown> = {}) => ({
    id: 'shift-1',
    openedAt: '2026-10-12T02:30:00.000Z', // 8:00 am IST
    scheduledEndTime: '14:00',
    staffAssignments: [
      { userId: 'u1', duId: 'd1' },
      { userId: 'u2', duId: 'd2' },
    ],
    handovers: [],
    ...over,
  });
  const base = { now: NOW, timeZone: TZ };

  it('asks for handovers to record while the shift is running', () => {
    const alerts = deriveStationAlerts([], [], {
      ...base,
      activeShifts: [
        shift({ scheduledEndTime: '23:00', handovers: [{ userId: 'u1', duId: 'd1' }] }),
      ],
    });
    expect(alerts).toEqual([
      expect.objectContaining({
        id: 'handovers',
        category: 'shift',
        title: '1 handover to record',
        actionLabel: 'Open',
        actionPath: '/shifts',
      }),
    ]);
  });

  it('marks unrecorded handovers overdue past the scheduled end', () => {
    const [alert] = deriveStationAlerts([], [], {
      ...base,
      activeShifts: [shift()],
    });
    expect(alert).toMatchObject({ severity: 'danger', title: '2 handovers overdue' });
  });

  it('marks a late-opened morning shift overdue using its Business Day window', () => {
    const [alert] = deriveStationAlerts([], [], {
      now: Date.parse('2027-01-01T15:07:00.000Z'), // 8:37 pm IST
      timeZone: TZ,
      dayStartsAt: '06:00',
      activeShifts: [
        shift({
          businessDate: '2027-01-01',
          openedAt: '2027-01-01T11:27:00.000Z', // 4:57 pm IST
          scheduledStartTime: '06:00',
          scheduledEndTime: '14:00',
        }),
      ],
    });
    expect(alert).toMatchObject({ severity: 'danger', title: '2 handovers overdue' });
  });

  it('links each concurrent Shift’s handover alert to that Shift', () => {
    const alerts = deriveStationAlerts([], [], {
      ...base,
      activeShifts: [
        shift({ id: 's1', businessDate: '2026-10-12', shiftSequence: 1, duCodes: ['DU1'] }),
        shift({
          id: 's2',
          businessDate: '2026-10-12',
          shiftSequence: 2,
          duCodes: ['DU2'],
          scheduledEndTime: '23:00',
        }),
      ],
    });
    expect(alerts).toMatchObject([
      { severity: 'danger', actionShiftId: 's1', meta: 'Shift 20261012-1 · DU1' },
      { severity: 'warning', actionShiftId: 's2', meta: 'Shift 20261012-2 · DU2' },
    ]);
  });

  it('offers Open Shift N between shifts and when no shift has opened', () => {
    const [alert] = deriveStationAlerts([], [], {
      ...base,
      activeShifts: [],
      nextShift: { sequence: 2 },
    });
    expect(alert).toMatchObject({
      id: 'open-shift',
      title: 'Open Shift 2',
      actionLabel: 'Open',
      actionPath: '/shifts',
    });
    const [first] = deriveStationAlerts([], [], {
      ...base,
      activeShifts: [],
      nextShift: { sequence: 1 },
    });
    expect(first.title).toBe('Open Shift 1');
  });

  it('offers nothing when there is no next shift', () => {
    expect(deriveStationAlerts([], [], { ...base, activeShifts: [], nextShift: null })).toEqual([]);
  });

  it('lists unrecorded morning density without a Record action', () => {
    const [alert] = deriveStationAlerts([], [], {
      ...base,
      activeShifts: [],
      densityToday: {
        missingCount: 1,
        missingProducts: [{ productId: 'p1', productName: 'Petrol', productCode: 'PET' }],
      },
    });
    expect(alert).toMatchObject({
      id: 'density',
      category: 'density',
      title: 'Morning density not recorded',
      meta: 'Petrol',
    });
    expect(alert.actionLabel).toBeUndefined();
  });

  it('keeps stock alerts alongside shift to-dos, sorted by severity', () => {
    const alerts = deriveStationAlerts(
      [{ id: 't1', name: 'Tank 1', productName: 'Petrol', capacity: 10_000, currentVolume: 900 }],
      [],
      {
        ...base,
        activeShifts: [shift({ scheduledEndTime: '23:00' })],
      },
    );
    expect(alerts.map((a) => a.id)).toEqual(['tank-t1', 'handovers']);
  });
});

describe('money alerts and badge counts', () => {
  const tank = { id: 't1', name: 'T1', productName: 'Diesel', capacity: 1000, currentVolume: 100 };

  it('counts customers whose oldest debit is older than 30 days', () => {
    expect(
      countOverdueCustomers([
        { oldestUnpaidDays: 31 },
        { oldestUnpaidDays: 30 },
        { oldestUnpaidDays: null },
        { oldestUnpaidDays: 90 },
      ]),
    ).toBe(2);
    expect(countOverdueCustomers(undefined)).toBe(0);
  });

  it('derives badge counts from the alerts', () => {
    const alerts = deriveStationAlerts([tank], [], null, { overdueCustomers: 3, openPastDays: 2 });
    expect(alertBadgeCounts(alerts)).toEqual({
      inventoryAlerts: 1,
      overdueCustomers: 3,
      openPastDays: 2,
    });
  });

  it('without money input (Staff) the Inventory count is still there', () => {
    expect(alertBadgeCounts(deriveStationAlerts([tank]))).toEqual({
      inventoryAlerts: 1,
      overdueCustomers: 0,
      openPastDays: 0,
    });
  });
});
