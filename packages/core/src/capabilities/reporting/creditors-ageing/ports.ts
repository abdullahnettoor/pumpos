export interface CreditorAgeingSourceRow {
  supplierId: string;
  supplierName: string;
  creditDays: number | null;
  paidAhead: number;
  opening: number;
  purchases: number;
  payments: number;
  bills: Array<{ billId: string; billDate: string; openAmount: number; reference: string | null }>;
}
export interface CreditorsAgeingSource {
  rows: CreditorAgeingSourceRow[];
}
export interface CreditorsAgeingQuery {
  organizationId: string;
  stationId: string;
  asOf: string;
  supplierId?: string;
  bucket?: '0-30' | '31-60' | '61-90' | '90+';
}
export interface CreditorsAgeingReader {
  read(query: CreditorsAgeingQuery): Promise<CreditorsAgeingSource>;
}
