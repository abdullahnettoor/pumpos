export type TimePeriod = 'AM' | 'PM';

export interface Time12Parts {
  /** Zero-padded 12-hour value: `'01'` – `'12'`. */
  hour: string;
  /** Zero-padded minute value: `'00'` – `'59'`. */
  minute: string;
  period: TimePeriod;
}

const TIME_24_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/**
 * Parse a canonical 24-hour `HH:MM` string into 12-hour display parts.
 * Returns `null` when empty or invalid.
 */
export function parseTime24To12(hhmm: string | null | undefined): Time12Parts | null {
  const match = TIME_24_RE.exec((hhmm ?? '').trim());
  if (!match) return null;
  const hour24 = Number(match[1]);
  const minute = match[2];
  const period: TimePeriod = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return {
    hour: String(hour12).padStart(2, '0'),
    minute,
    period,
  };
}

/**
 * Convert 12-hour parts (`hour` 1–12, `minute` 0–59, `AM`/`PM`) into a
 * canonical 24-hour `HH:MM` string (`00:00` – `23:59`).
 */
export function formatTime12To24(parts: {
  hour: number | string;
  minute: number | string;
  period: TimePeriod;
}): string {
  const rawHour = Number(parts.hour);
  const rawMinute = Number(parts.minute);
  const hour12 = Number.isFinite(rawHour) ? Math.min(12, Math.max(1, Math.trunc(rawHour))) : 12;
  const minute = Number.isFinite(rawMinute) ? Math.min(59, Math.max(0, Math.trunc(rawMinute))) : 0;
  let hour24: number;
  if (parts.period === 'AM') {
    hour24 = hour12 === 12 ? 0 : hour12;
  } else {
    hour24 = hour12 === 12 ? 12 : hour12 + 12;
  }
  return `${String(hour24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/**
 * Format a canonical 24-hour `HH:MM` string as locale-independent 12-hour time:
 * `06:00` → `06:00 AM`, `14:00` → `02:00 PM`, `00:00` → `12:00 AM`,
 * `12:00` → `12:00 PM`, `23:59` → `11:59 PM`. Empty string when unparseable.
 */
export function formatTime12h(hhmm: string | null | undefined): string {
  const parts = parseTime24To12(hhmm);
  if (!parts) return '';
  return `${parts.hour}:${parts.minute} ${parts.period}`;
}

/**
 * Format a `start – end` range of canonical 24-hour `HH:MM` strings in
 * 12-hour AM/PM form (`06:00 AM – 02:00 PM`), falling back to the raw value
 * when unparseable.
 */
export function formatTimeRange12h(startTime: string, endTime: string): string {
  return `${formatTime12h(startTime) || startTime} – ${formatTime12h(endTime) || endTime}`;
}
