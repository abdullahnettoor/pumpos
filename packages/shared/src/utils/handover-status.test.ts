import { describe, expect, it } from 'vite-plus/test';
import { deriveDuHandoverStatuses, handoverStatus, isHandoverDue } from './handover-status.js';

const tz = 'Asia/Kolkata';
const opened = '2026-10-09T08:30:00.000Z'; // 2:00 pm IST
const at = (iso: string) => Date.parse(iso);

describe('isHandoverDue', () => {
  it('is due once the Shift runs past its scheduled end', () => {
    expect(isHandoverDue(opened, at('2026-10-09T16:29:00Z'), '22:00', tz)).toBe(false);
    expect(isHandoverDue(opened, at('2026-10-09T16:30:00Z'), '22:00', tz)).toBe(true);
  });
  it('ends a night Shift on the next morning', () => {
    const night = '2026-10-09T16:30:00.000Z';
    expect(isHandoverDue(night, at('2026-10-09T20:00:00Z'), '06:00', tz)).toBe(false);
    expect(isHandoverDue(night, at('2026-10-10T00:30:00Z'), '06:00', tz)).toBe(true);
  });
  it('is never due without a schedule', () => {
    expect(isHandoverDue(opened, at('2026-10-12T00:00:00Z'), undefined, tz)).toBe(false);
  });
  it('anchors a late-opened morning Shift to its Business Day instead of wrapping to tomorrow', () => {
    const lateOpen = '2027-01-01T11:27:00.000Z'; // 4:57 pm IST
    const checked = at('2027-01-01T15:07:00.000Z'); // 8:37 pm IST
    expect(
      isHandoverDue(lateOpen, checked, '14:00', tz, {
        scheduledStart: '06:00',
        businessDate: '2027-01-01',
        dayStartsAt: '06:00',
      }),
    ).toBe(true);
  });
  it('keeps an anchored overnight Shift due the next morning', () => {
    const night = '2026-10-09T16:30:00.000Z'; // 10:00 pm IST
    const ctx = { scheduledStart: '22:00', businessDate: '2026-10-09', dayStartsAt: '06:00' };
    expect(isHandoverDue(night, at('2026-10-09T20:00:00Z'), '06:00', tz, ctx)).toBe(false);
    expect(isHandoverDue(night, at('2026-10-10T00:30:00Z'), '06:00', tz, ctx)).toBe(true);
  });
  it('places a post-midnight template on the second calendar day when Day Start is 06:00', () => {
    const postMidnight = '2026-10-09T18:35:00.000Z'; // 2026-10-10 00:05 IST
    const ctx = { scheduledStart: '00:00', businessDate: '2026-10-09', dayStartsAt: '06:00' };
    expect(isHandoverDue(postMidnight, at('2026-10-09T20:30:00Z'), '06:00', tz, ctx)).toBe(false);
    expect(isHandoverDue(postMidnight, at('2026-10-10T00:30:00Z'), '06:00', tz, ctx)).toBe(true);
  });
  it('uses the same Business Day anchor for a shift opened after its start (14:00–20:00)', () => {
    const openedLate = '2027-01-01T11:26:00.000Z'; // 4:56 pm IST
    const ctx = { scheduledStart: '14:00', businessDate: '2027-01-01', dayStartsAt: '06:00' };
    expect(isHandoverDue(openedLate, at('2027-01-01T14:29:00Z'), '20:00', tz, ctx)).toBe(false);
    expect(isHandoverDue(openedLate, at('2027-01-01T14:30:00Z'), '20:00', tz, ctx)).toBe(true);
  });
  it('defaults dayStartsAt to 00:00 when omitted or null', () => {
    const lateOpen = '2027-01-01T11:27:00.000Z'; // 4:57 pm IST
    const checked = at('2027-01-01T15:07:00.000Z'); // 8:37 pm IST
    expect(
      isHandoverDue(lateOpen, checked, '14:00', tz, {
        scheduledStart: '06:00',
        businessDate: '2027-01-01',
      }),
    ).toBe(true);
    expect(
      isHandoverDue(lateOpen, checked, '14:00', tz, {
        scheduledStart: '06:00',
        businessDate: '2027-01-01',
        dayStartsAt: null,
      }),
    ).toBe(true);
  });
  it('falls back to the next-occurrence rule when businessDate is missing or invalid', () => {
    const lateOpen = '2027-01-01T11:27:00.000Z'; // 4:57 pm IST
    const checked = at('2027-01-01T15:07:00.000Z'); // 8:37 pm IST
    expect(
      isHandoverDue(lateOpen, checked, '14:00', tz, {
        scheduledStart: '06:00',
        businessDate: null,
        dayStartsAt: '06:00',
      }),
    ).toBe(false);
    expect(
      isHandoverDue(lateOpen, checked, '14:00', tz, {
        scheduledStart: '06:00',
        businessDate: 'not-a-date',
        dayStartsAt: '06:00',
      }),
    ).toBe(false);
  });
});

describe('handoverStatus', () => {
  it('Recorded beats due; due beats pending', () => {
    expect(handoverStatus(true, true)).toBe('recorded');
    expect(handoverStatus(false, true)).toBe('due');
    expect(handoverStatus(false, false)).toBe('pending');
  });
});

describe('deriveDuHandoverStatuses', () => {
  const shift = {
    openedAt: opened,
    scheduledEndTime: '22:00',
    staffAssignments: [
      { userId: 'u1', duId: 'd1' },
      { userId: 'u2', duId: 'd2' },
    ],
    handovers: [{ userId: 'u2', duId: 'd2' }],
  };
  it('statuses per assignment', () => {
    expect(deriveDuHandoverStatuses(shift, at('2026-10-09T11:00:00Z'), tz)).toEqual([
      'pending',
      'recorded',
    ]);
    expect(deriveDuHandoverStatuses(shift, at('2026-10-09T17:00:00Z'), tz)).toEqual([
      'due',
      'recorded',
    ]);
  });
  it('forwards businessDate, scheduledStartTime and dayStartsAt', () => {
    expect(
      deriveDuHandoverStatuses(
        {
          ...shift,
          openedAt: '2027-01-01T11:27:00.000Z', // 4:57 pm IST
          businessDate: '2027-01-01',
          scheduledStartTime: '06:00',
          scheduledEndTime: '14:00',
        },
        at('2027-01-01T15:07:00.000Z'), // 8:37 pm IST
        tz,
        '06:00',
      ),
    ).toEqual(['due', 'recorded']);
  });
});
