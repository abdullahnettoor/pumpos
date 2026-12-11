import type { AttendantReportEntry } from '@pump/shared';

export interface AttendantVarianceLine {
  date: string;
  shift: string;
  du: string;
  expected: number;
  declared: number;
  variance: number;
}

export interface AttendantVarianceGroup {
  attendant: string;
  shifts: number;
  lines: AttendantVarianceLine[];
}

export function toAttendantVarianceGroups(
  attendants: readonly AttendantReportEntry[],
  nonZeroOnly: boolean,
): AttendantVarianceGroup[] {
  return attendants.map((attendant) => {
    const lines: AttendantVarianceLine[] = [];
    let drawerCount = 0;

    for (const shift of attendant.shifts) {
      for (const dispenser of shift.dispensers) {
        drawerCount += 1;
        if (nonZeroOnly && dispenser.varianceAmount === 0) continue;
        lines.push({
          date: shift.businessDate,
          shift: shift.shiftSequence ? String(shift.shiftSequence) : shift.shiftId,
          du: dispenser.duName,
          expected: dispenser.expectedCash,
          declared: dispenser.cashHandedOver,
          variance: dispenser.varianceAmount,
        });
      }
    }

    return {
      attendant: attendant.attendantName,
      shifts: drawerCount,
      lines,
    };
  });
}
