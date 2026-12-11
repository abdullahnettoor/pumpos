import type { DayBookEntry } from '@pump/shared';

export interface DayBookQuery {
  organizationId: string;
  stationId: string;
  date: string;
  timeZone: string;
  accountId?: string;
}

export interface DayBookSource {
  entries: DayBookEntry[];
}

export interface DayBookReader {
  read(query: DayBookQuery): Promise<DayBookSource>;
}
