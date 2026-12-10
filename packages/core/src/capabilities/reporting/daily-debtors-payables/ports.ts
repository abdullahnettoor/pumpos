import type { PartyBalanceSnapshot } from '../party-balances/ports.js';

export interface DailyDebtorsPayablesQuery {
  organizationId: string;
  stationId: string;
  from: string;
  to: string;
  customerId?: string;
  supplierId?: string;
}

export interface DailyDebtorSourceRow {
  customerId: string;
  customerName: string;
  creditLimit: number | null;
  creditDays: number | null;
  opening: number;
  creditSales: number;
  paymentsReceived: number;
  bills: Array<{
    billId: string;
    billDate: string;
    openAmount: number;
  }>;
}

export interface DailyPayableSourceRow {
  supplierId: string;
  supplierName: string;
  creditDays: number | null;
  opening: number;
  purchases: number;
  paymentsMade: number;
  bills: Array<{
    billId: string;
    billDate: string;
    openAmount: number;
  }>;
}

export interface DailyDebtorsPayablesSource {
  debtors: DailyDebtorSourceRow[];
  payables: DailyPayableSourceRow[];
}

export interface DailyDebtorsPayablesReader {
  read(q: DailyDebtorsPayablesQuery): Promise<DailyDebtorsPayablesSource>;
  readSnapshots(
    organizationId: string,
    stationId: string,
    from: string,
    to: string,
  ): Promise<PartyBalanceSnapshot[]>;
}
