import { describe, expect, it } from 'vite-plus/test';
import type { ShiftPlanConflictWarning } from '@pump/shared';
import type { ShiftPlanWithAssignments } from '../../services/cloud.js';
import {
  assignDayLanes,
  computeAttendantDayLoad,
  durationHours,
  formatCopyToastMessage,
  relativeWindowPercent,
  timelineTicks,
  weekDatesFor,
} from './shiftPlanningModel.js';

function makePlan(overrides: Partial<ShiftPlanWithAssignments>): ShiftPlanWithAssignments {
  return {
    id: 'p-1',
    organizationId: 'org-1',
    stationId: 'st-1',
    businessDate: '2026-10-14',
    shiftTemplateId: 'tpl-1',
    templateName: 'Morning 8h',
    startTime: '06:00',
    endTime: '14:00',
    status: 'PLANNED',
    openedShiftId: null,
    notes: null,
    createdBy: 'u-1',
    updatedBy: null,
    archivedAt: null,
    createdAt: '2026-10-14T00:00:00Z',
    updatedAt: '2026-10-14T00:00:00Z',
    assignments: [
      { duId: 'du-1', duCode: 'DU1', duName: 'DU1', userId: 'u-ravi', userName: 'Ravi' },
    ],
    terminalLinks: [],
    ...overrides,
  };
}

describe('shiftPlanningModel', () => {
  it('generates 7 ticks anchored to businessDayStartsAt', () => {
    expect(timelineTicks('06:00')).toEqual([
      '06:00',
      '10:00',
      '14:00',
      '18:00',
      '22:00',
      '02:00',
      '06:00',
    ]);
  });

  it('computes proportional window positions including overnight wrap', () => {
    expect(relativeWindowPercent('06:00', '14:00', '06:00')).toEqual({
      leftPct: 0,
      widthPct: (8 / 24) * 100,
    });
    expect(relativeWindowPercent('22:00', '06:00', '06:00')).toEqual({
      leftPct: (16 / 24) * 100,
      widthPct: (8 / 24) * 100,
    });
    expect(durationHours('18:00', '06:00')).toBe(12);
  });

  it('returns Monday–Sunday dates containing the anchor date', () => {
    // 2026-10-14 is a Wednesday
    expect(weekDatesFor('2026-10-14')).toEqual([
      '2026-10-12',
      '2026-10-13',
      '2026-10-14',
      '2026-10-15',
      '2026-10-16',
      '2026-10-17',
      '2026-10-18',
    ]);
  });

  it('splits overlapping staggered rotations into side-by-side lanes while leaving non-overlapping full width', () => {
    const m8 = makePlan({ id: 'm8', startTime: '06:00', endTime: '14:00' });
    const d12 = makePlan({ id: 'd12', startTime: '06:00', endTime: '18:00' });
    const n8 = makePlan({ id: 'n8', startTime: '22:00', endTime: '06:00' });

    const laid = assignDayLanes([m8, d12, n8], '06:00');
    const byId = new Map(laid.map((l) => [l.plan.id, l]));

    expect(byId.get('d12')?.totalLanes).toBe(2);
    expect(byId.get('m8')?.totalLanes).toBe(2);
    expect(byId.get('d12')?.lane).not.toBe(byId.get('m8')?.lane);
    expect(byId.get('n8')?.totalLanes).toBe(1);
    expect(byId.get('n8')?.lane).toBe(0);
  });

  it('counts an attendant covering 2 DUs in the same shift as 1 shift and 1× duration, skipping SKIPPED plans', () => {
    const p1 = makePlan({
      id: 'p-1',
      startTime: '06:00',
      endTime: '14:00',
      assignments: [
        { duId: 'du-1', duCode: 'DU1', duName: 'DU1', userId: 'u-ravi', userName: 'Ravi' },
        { duId: 'du-2', duCode: 'DU2', duName: 'DU2', userId: 'u-ravi', userName: 'Ravi' },
      ],
    });
    const skipped = makePlan({
      id: 'p-2',
      status: 'SKIPPED',
      startTime: '14:00',
      endTime: '22:00',
      assignments: [
        { duId: 'du-1', duCode: 'DU1', duName: 'DU1', userId: 'u-kiran', userName: 'Kiran' },
      ],
    });
    const warnings = new Map<string, ShiftPlanConflictWarning[]>([
      [
        'p-1',
        [
          {
            planId: 'p-1',
            conflictingPlanId: 'p-3',
            conflictingTemplateName: 'Day 12h',
            conflictingBusinessDate: '2026-10-14',
            resourceType: 'ATTENDANT',
            resourceId: 'u-ravi',
          },
        ],
      ],
    ]);

    expect(computeAttendantDayLoad([p1, skipped], warnings)).toEqual([
      { userId: 'u-ravi', userName: 'Ravi', hours: 8, shifts: 1, hasConflict: true },
    ]);
  });

  it('formats copy toast messages with exact copied and skipped counts', () => {
    expect(
      formatCopyToastMessage({
        copiedCount: 5,
        skippedCount: 2,
        createdPlans: [],
        warnings: [],
        notices: [
          {
            sourcePlanId: 's1',
            targetDate: '2026-10-14',
            templateName: 'Morning 8h',
            reason: 'SLOT_EXISTS',
          },
          {
            sourcePlanId: 's2',
            targetDate: '2026-10-14',
            templateName: 'Afternoon 8h',
            reason: 'SLOT_EXISTS',
          },
        ],
      }),
    ).toEqual({
      title: 'Copied 5 shifts',
      description: 'Copied 5 shifts · 2 existing slots kept',
      isInfoOnly: false,
    });
  });
});
