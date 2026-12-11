import type { ExpenseReportEntry } from '@pump/shared';

/** Source lines already scoped to organization/station and inclusive Entry Date period; VOIDED records are excluded. */
export type ExpenseReportSourceLine = ExpenseReportEntry;

export interface ExpenseReportSource {
  entries: ExpenseReportSourceLine[];
}

export interface ExpenseReportReadQuery {
  organizationId: string;
  stationId: string;
  from: string;
  to: string;
}

export interface ExpenseReportReader {
  read(query: ExpenseReportReadQuery): Promise<ExpenseReportSource>;
}
