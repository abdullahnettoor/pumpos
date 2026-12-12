import type { IncomeReportEntry } from '@pump/shared';

/** Source lines already scoped to organization/station and inclusive Entry Date period; VOIDED records are excluded. */
export type IncomeReportSourceLine = IncomeReportEntry;

export interface IncomeReportSource {
  entries: IncomeReportSourceLine[];
}

export interface IncomeReportReadQuery {
  organizationId: string;
  stationId: string;
  from: string;
  to: string;
}

export interface IncomeReportReader {
  read(query: IncomeReportReadQuery): Promise<IncomeReportSource>;
}
