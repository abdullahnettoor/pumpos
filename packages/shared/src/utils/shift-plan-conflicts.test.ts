import { describe, expect, it } from 'vite-plus/test';
import {
  detectShiftPlanConflicts,
  shiftPlanIntervalMinutes,
  type ShiftPlanConflictCandidate,
} from './shift-plan-conflicts.js';

function plan(
  overrides: Partial<ShiftPlanConflictCandidate> & Pick<ShiftPlanConflictCandidate, 'id'>,
): ShiftPlanConflictCandidate {
  return {
    stationId: 'st-1',
    businessDate: '2027-01-01',
    status: 'PLANNED',
    templateName: 'Shift',
    startTime: '06:00',
    endTime: '14:00',
    assignments: [],
    terminalLinks: [],
    ...overrides,
  };
}

describe('shiftPlanIntervalMinutes', () => {
  it('computes same-day and overnight windows anchored to businessDayStartsAt', () => {
    expect(
      shiftPlanIntervalMinutes(
        { businessDate: '2027-01-01', startTime: '06:00', endTime: '14:00' },
        '06:00',
        '2027-01-01',
      ),
    ).toEqual({ startMinute: 0, endMinute: 480 });

    expect(
      shiftPlanIntervalMinutes(
        { businessDate: '2027-01-01', startTime: '22:00', endTime: '06:00' },
        '06:00',
        '2027-01-01',
      ),
    ).toEqual({ startMinute: 960, endMinute: 1440 });

    expect(
      shiftPlanIntervalMinutes(
        { businessDate: '2027-01-01', startTime: '22:00', endTime: '08:00' },
        '06:00',
        '2027-01-01',
      ),
    ).toEqual({ startMinute: 960, endMinute: 1560 });

    expect(
      shiftPlanIntervalMinutes(
        { businessDate: '2027-01-02', startTime: '06:00', endTime: '14:00' },
        '06:00',
        '2027-01-01',
      ),
    ).toEqual({ startMinute: 1440, endMinute: 1920 });
  });
});

describe('detectShiftPlanConflicts', () => {
  it('reports no conflict for back-to-back non-overlapping shifts', () => {
    const warnings = detectShiftPlanConflicts(
      [
        plan({
          id: 'p1',
          templateName: 'Morning',
          startTime: '06:00',
          endTime: '14:00',
          assignments: [{ duId: 'du-1', userId: 'u-1' }],
          terminalLinks: [{ terminalId: 't-1', duId: 'du-1' }],
        }),
        plan({
          id: 'p2',
          templateName: 'Evening',
          startTime: '14:00',
          endTime: '22:00',
          assignments: [{ duId: 'du-1', userId: 'u-1' }],
          terminalLinks: [{ terminalId: 't-1', duId: 'du-1' }],
        }),
        plan({
          id: 'p3',
          templateName: 'Night',
          startTime: '22:00',
          endTime: '06:00',
          assignments: [{ duId: 'du-1', userId: 'u-1' }],
          terminalLinks: [{ terminalId: 't-1', duId: 'du-1' }],
        }),
        plan({
          id: 'p4',
          businessDate: '2027-01-02',
          templateName: 'Next Morning',
          startTime: '06:00',
          endTime: '14:00',
          assignments: [{ duId: 'du-1', userId: 'u-1' }],
          terminalLinks: [{ terminalId: 't-1', duId: 'du-1' }],
        }),
      ],
      '06:00',
    );
    expect(warnings).toEqual([]);
  });

  it('detects same-day overlap for shared DU, Attendant, and both linked and shift-wide null-DU terminals', () => {
    const warnings = detectShiftPlanConflicts(
      [
        plan({
          id: 'p1',
          templateName: '8h Morning',
          startTime: '06:00',
          endTime: '14:00',
          assignments: [{ duId: 'du-1', userId: 'u-1' }],
          terminalLinks: [
            { terminalId: 't-linked', duId: 'du-1' },
            { terminalId: 't-shared', duId: null },
          ],
        }),
        plan({
          id: 'p2',
          templateName: '12h Day',
          startTime: '06:00',
          endTime: '18:00',
          assignments: [
            { duId: 'du-1', userId: 'u-1' },
            { duId: 'du-2', userId: 'u-1' }, // same attendant twice in p2 — must deduplicate!
          ],
          terminalLinks: [
            { terminalId: 't-linked', duId: 'du-2' },
            { terminalId: 't-shared', duId: null },
          ],
        }),
      ],
      '06:00',
    );

    expect(warnings).toEqual([
      {
        planId: 'p1',
        conflictingPlanId: 'p2',
        conflictingTemplateName: '12h Day',
        conflictingBusinessDate: '2027-01-01',
        resourceType: 'ATTENDANT',
        resourceId: 'u-1',
      },
      {
        planId: 'p1',
        conflictingPlanId: 'p2',
        conflictingTemplateName: '12h Day',
        conflictingBusinessDate: '2027-01-01',
        resourceType: 'DU',
        resourceId: 'du-1',
      },
      {
        planId: 'p1',
        conflictingPlanId: 'p2',
        conflictingTemplateName: '12h Day',
        conflictingBusinessDate: '2027-01-01',
        resourceType: 'TERMINAL',
        resourceId: 't-linked',
      },
      {
        planId: 'p1',
        conflictingPlanId: 'p2',
        conflictingTemplateName: '12h Day',
        conflictingBusinessDate: '2027-01-01',
        resourceType: 'TERMINAL',
        resourceId: 't-shared',
      },
      {
        planId: 'p2',
        conflictingPlanId: 'p1',
        conflictingTemplateName: '8h Morning',
        conflictingBusinessDate: '2027-01-01',
        resourceType: 'ATTENDANT',
        resourceId: 'u-1',
      },
      {
        planId: 'p2',
        conflictingPlanId: 'p1',
        conflictingTemplateName: '8h Morning',
        conflictingBusinessDate: '2027-01-01',
        resourceType: 'DU',
        resourceId: 'du-1',
      },
      {
        planId: 'p2',
        conflictingPlanId: 'p1',
        conflictingTemplateName: '8h Morning',
        conflictingBusinessDate: '2027-01-01',
        resourceType: 'TERMINAL',
        resourceId: 't-linked',
      },
      {
        planId: 'p2',
        conflictingPlanId: 'p1',
        conflictingTemplateName: '8h Morning',
        conflictingBusinessDate: '2027-01-01',
        resourceType: 'TERMINAL',
        resourceId: 't-shared',
      },
    ]);
  });

  it('detects overnight shift on day D overlapping morning shift on day D+1 across midnight', () => {
    const warnings = detectShiftPlanConflicts(
      [
        plan({
          id: 'night-d',
          businessDate: '2027-01-01',
          templateName: 'Late Night',
          startTime: '22:00',
          endTime: '08:00',
          assignments: [{ duId: 'du-1', userId: 'u-1' }],
        }),
        plan({
          id: 'morning-d1',
          businessDate: '2027-01-02',
          templateName: 'Morning',
          startTime: '06:00',
          endTime: '14:00',
          assignments: [{ duId: 'du-1', userId: 'u-2' }],
        }),
      ],
      '00:00',
    );

    expect(warnings).toEqual([
      {
        planId: 'morning-d1',
        conflictingPlanId: 'night-d',
        conflictingTemplateName: 'Late Night',
        conflictingBusinessDate: '2027-01-01',
        resourceType: 'DU',
        resourceId: 'du-1',
      },
      {
        planId: 'night-d',
        conflictingPlanId: 'morning-d1',
        conflictingTemplateName: 'Morning',
        conflictingBusinessDate: '2027-01-02',
        resourceType: 'DU',
        resourceId: 'du-1',
      },
    ]);
  });

  it('detects overnight shift on day D crossing Business Day boundary into day D+1', () => {
    const warnings = detectShiftPlanConflicts(
      [
        plan({
          id: 'night-d',
          businessDate: '2027-01-01',
          templateName: 'Extended Night',
          startTime: '22:00',
          endTime: '08:00',
          assignments: [{ duId: 'du-3', userId: 'u-3' }],
          terminalLinks: [{ terminalId: 't-shared', duId: null }],
        }),
        plan({
          id: 'morning-d1',
          businessDate: '2027-01-02',
          templateName: 'Morning',
          startTime: '06:00',
          endTime: '14:00',
          assignments: [{ duId: 'du-4', userId: 'u-4' }],
          terminalLinks: [{ terminalId: 't-shared', duId: null }],
        }),
      ],
      '06:00',
    );

    expect(warnings).toEqual([
      {
        planId: 'morning-d1',
        conflictingPlanId: 'night-d',
        conflictingTemplateName: 'Extended Night',
        conflictingBusinessDate: '2027-01-01',
        resourceType: 'TERMINAL',
        resourceId: 't-shared',
      },
      {
        planId: 'night-d',
        conflictingPlanId: 'morning-d1',
        conflictingTemplateName: 'Morning',
        conflictingBusinessDate: '2027-01-02',
        resourceType: 'TERMINAL',
        resourceId: 't-shared',
      },
    ]);
  });

  it('excludes SKIPPED and OPENED plans and ignores plans at other stations', () => {
    const warnings = detectShiftPlanConflicts(
      [
        plan({
          id: 'p-planned',
          assignments: [{ duId: 'du-1', userId: 'u-1' }],
        }),
        plan({
          id: 'p-skipped',
          status: 'SKIPPED',
          assignments: [{ duId: 'du-1', userId: 'u-1' }],
        }),
        plan({
          id: 'p-opened',
          status: 'OPENED',
          assignments: [{ duId: 'du-1', userId: 'u-1' }],
        }),
        plan({
          id: 'p-other-station',
          stationId: 'st-2',
          assignments: [{ duId: 'du-1', userId: 'u-1' }],
        }),
      ],
      '06:00',
    );

    expect(warnings).toEqual([]);
  });
});
