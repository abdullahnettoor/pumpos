/**
 * Handover status of a Dispenser Unit during a running Shift. One rule for
 * mobile, web and desktop: a DU is Recorded when its Handover exists; otherwise
 * Handover due once the Shift's Scheduled Shift Window end has passed in the
 * station timezone; otherwise Pending.
 */

import { businessDayWindow, isValidBusinessDate, stationMinuteOfDay } from './business-date.js';
import { templateWindow } from './shift-timeline.js';

export type DuStatus = 'recorded' | 'pending' | 'due';

const MINUTES_PER_DAY = 1440;

const timeToMinutes = (hhmm: string | null | undefined): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

export interface ScheduledShiftWindowContext {
  /** Template start time ('HH:MM'). */
  scheduledStart?: string | null;
  /** Shift's Business Date ('YYYY-MM-DD'). */
  businessDate?: string | null;
  /** Station Day Start boundary ('HH:MM'); defaults to '00:00'. */
  dayStartsAt?: string | null;
}

/**
 * True once the Shift has run past its template's scheduled end. When the
 * template start and the Shift's Business Date are known, the end is anchored
 * to that Business Day's Scheduled Shift Window (`templateWindow`), so opening
 * a morning Shift late in the afternoon reads as past end immediately instead
 * of wrapping to the next day. Otherwise, the end is the first occurrence of
 * the template's end time after the Shift opened, so a night Shift
 * (10 pm – 6 am) is due at 6 am the next morning. Without a schedule a Shift
 * is never "due".
 */
export function isHandoverDue(
  openedAt: string,
  now: number,
  scheduledEnd: string | null | undefined,
  timeZone: string,
  context?: ScheduledShiftWindowContext,
): boolean {
  const opened = Date.parse(openedAt);
  const end = timeToMinutes(scheduledEnd);
  if (!Number.isFinite(opened) || end === null) return false;

  const start = timeToMinutes(context?.scheduledStart);
  const scheduledStart = context?.scheduledStart;
  const businessDate = context?.businessDate;
  if (
    start !== null &&
    scheduledStart &&
    scheduledEnd &&
    businessDate &&
    isValidBusinessDate(businessDate)
  ) {
    const dayStartsAt = context.dayStartsAt || '00:00';
    const dayStartMin = timeToMinutes(dayStartsAt) ?? 0;
    const { from: dayStartAt } = businessDayWindow(businessDate, { timeZone, dayStartsAt });
    const endAt = templateWindow(
      {
        id: '',
        name: '',
        startTime: scheduledStart,
        endTime: scheduledEnd,
        isActive: true,
      },
      dayStartAt,
      dayStartMin,
    ).endAt;
    return now >= endAt;
  }

  const untilEnd = (end - stationMinuteOfDay(opened, timeZone) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return now - opened >= untilEnd * 60_000;
}

/** The three-way rule for one DU. */
export function handoverStatus(hasHandover: boolean, due: boolean): DuStatus {
  return hasHandover ? 'recorded' : due ? 'due' : 'pending';
}

export interface HandoverShiftLike {
  openedAt: string;
  businessDate?: string | null;
  scheduledStartTime?: string | null;
  scheduledEndTime?: string | null;
  staffAssignments?: ReadonlyArray<{
    userId?: string | number | null;
    duId?: string | number | null;
  }> | null;
  handovers?: ReadonlyArray<{
    userId?: string | number | null;
    duId?: string | number | null;
  }> | null;
}

/** Status for each of the shift's DU assignments, in assignment order. */
export function deriveDuHandoverStatuses(
  shift: HandoverShiftLike,
  now: number,
  timeZone: string,
  dayStartsAt?: string | null,
): DuStatus[] {
  const done = new Set((shift.handovers ?? []).map((h) => `${h.userId}:${h.duId}`));
  const due = isHandoverDue(String(shift.openedAt), now, shift.scheduledEndTime, timeZone, {
    scheduledStart: shift.scheduledStartTime,
    businessDate: shift.businessDate,
    dayStartsAt,
  });
  return (shift.staffAssignments ?? []).map((a) =>
    handoverStatus(done.has(`${a.userId}:${a.duId}`), due),
  );
}
