import { formatShortDay } from '../../../utils/format.js';

/** "Fri 9 Oct, Sat 10 Oct and Sun 11 Oct" */
export function joinDates(dates: string[]): string {
  const labels = dates.map(formatShortDay);
  if (labels.length <= 1) return labels.join('');
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

export interface OpenDaysSegment {
  /** Bold lead (the date(s)). */
  bold: string;
  rest: string;
}

export interface OpenDaysText {
  segments: OpenDaysSegment[];
  /** True when nothing needs action: the only open past day is waiting on a running shift. */
  info: boolean;
}

/**
 * Open-days notice copy. A Business Day with running Shifts cannot be
 * closed until they are handed over, so it gets its own info sentence;
 * any other open past days keep the "still open" warning.
 */
export function openDaysText(
  days: string[],
  running: readonly { businessDate: string | null; shiftSequence: number | null }[],
): OpenDaysText {
  const others: string[] = [];
  const segments: OpenDaysSegment[] = [];
  for (const day of days) {
    const waiting = running.filter((shift) => shift.businessDate === day);
    if (waiting.length === 0) {
      others.push(day);
      continue;
    }
    const sequence = waiting[0].shiftSequence;
    const shift = sequence ? `Shift ${sequence}` : 'the running shift';
    segments.push({
      bold: formatShortDay(day),
      rest:
        waiting.length === 1
          ? `closes after ${shift} is handed over.`
          : `closes after all ${waiting.length} running shifts are handed over.`,
    });
  }
  if (others.length > 0) {
    segments.push({
      bold: joinDates(others),
      rest: `${others.length === 1 ? 'is' : 'are'} still open. Their daily reports stay drafts until each day is closed.`,
    });
  }
  return { segments, info: others.length === 0 };
}
