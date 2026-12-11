import type { CashBookReportAccount, CashBookReportEntry } from '@pump/shared';

export interface CashBookReportQuery {
  organizationId: string;
  stationId: string;
  from: string;
  to: string;
}

export interface CashBookReportSource {
  accounts: CashBookReportAccount[];
  openings: Record<string, number>;
  entries: (CashBookReportEntry & { accountId: string })[];
}

export interface CashBookReportReader {
  read(query: CashBookReportQuery): Promise<CashBookReportSource>;
}
