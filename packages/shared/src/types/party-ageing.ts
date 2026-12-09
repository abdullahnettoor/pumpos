export type AgeingBucket = '0-30' | '31-60' | '61-90' | '90+';

export interface PartyAgeingTotals {
  d0_30: number;
  d31_60: number;
  d61_90: number;
  d90_plus: number;
  total: number;
}

export interface DebtorAgeingBill {
  billId: string;
  billDate: string;
  dueDate: string | null;
  reference: string | null;
  openAmount: number;
  bucket: AgeingBucket;
  overdueDays: number;
}

export interface DebtorAgeingRow {
  customerId: string;
  customerName: string;
  customerType: 'Regular' | 'Credit' | 'Fleet';
  creditLimit: number | null;
  creditDays: number | null;
  balance: number;
  ageing: PartyAgeingTotals;
  overLimit: boolean;
  overdue: boolean;
  bills: DebtorAgeingBill[];
}

export interface PartyAgeingDueWindow {
  label: string;
  bills: number;
  amount: number;
}


export interface DebtorsAgeingReport {
  asOf: string;
  totals: PartyAgeingTotals;
  customerCount: number;
  overLimitCount: number;
  overdueCount: number;
  due: PartyAgeingDueWindow[];
  rows: DebtorAgeingRow[];
}

export interface CreditorAgeingBill {
  billId: string;
  billDate: string;
  dueDate: string | null;
  reference: string | null;
  openAmount: number;
  bucket: AgeingBucket;
  overdueDays: number;
}

export interface CreditorAgeingRow {
  supplierId: string;
  supplierName: string;
  creditDays: number | null;
  balance: number;
  advance: number;
  ageing: PartyAgeingTotals;
  overdue: boolean;
  bills: CreditorAgeingBill[];
}

export interface CreditorMovement {
  supplier: string;
  opening: number;
  purchases: number;
  payments: number;
  closing: number;
}

export interface CreditorsAgeingReport {
  asOf: string;
  totals: PartyAgeingTotals;
  advanceTotal: number;
  supplierCount: number;
  overdueCount: number;
  due: PartyAgeingDueWindow[];
  movement: CreditorMovement[];
  rows: CreditorAgeingRow[];
}
