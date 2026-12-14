export interface DebtorAgeingSourceRow {
  customerId: string;
  customerName: string;
  customerType: 'Regular' | 'Credit' | 'Fleet';
  creditLimit: number | null;
  creditDays: number | null;
  bills: Array<{ billId: string; billDate: string; openAmount: number; reference: string | null }>;
}

export interface DebtorsAgeingSource {
  rows: DebtorAgeingSourceRow[];
}

export interface DebtorsAgeingQuery {
  organizationId: string;
  stationId: string;
  asOf: string;
  customerId?: string;
  customerType?: 'Regular' | 'Credit' | 'Fleet';
  bucket?: '0-30' | '31-60' | '61-90' | '90+';
  overLimit?: boolean;
}

export interface DebtorsAgeingReader {
  read(query: DebtorsAgeingQuery): Promise<DebtorsAgeingSource>;
}
