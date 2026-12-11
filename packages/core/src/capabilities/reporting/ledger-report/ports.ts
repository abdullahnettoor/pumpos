import type { LedgerSection, LedgerType } from '@pump/shared';

export interface LedgerReportQuery {
  organizationId: string;
  stationId: string;
  ledgerType: LedgerType;
  ledgerId: string;
  from: string;
  to: string;
}

export interface LedgerReportReader {
  read(query: LedgerReportQuery): Promise<LedgerSection | null>;
}
