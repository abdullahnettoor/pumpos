import type { PartyAgeingTotals } from './party-ageing.js';

export interface DailyDebtorsPayablesPoint {
  date: string;
  debtors: number;
  payables: number;
}

export interface DailyDebtorStatementRow {
  customerId: string;
  customerName: string;
  creditLimit: number | null;
  opening: number;
  creditSales: number;
  paymentsReceived: number;
  closing: number;
  ageing: PartyAgeingTotals;
  overLimit: boolean;
  overdue: boolean;
}

export interface DailyPayableStatementRow {
  supplierId: string;
  supplierName: string;
  opening: number;
  purchases: number;
  paymentsMade: number;
  closing: number;
  dueDate: string | null;
  daysOverdue: number;
}

export interface DailyDebtorsPayablesSummary {
  totalDebtors: number;
  totalPayables: number;
  netPosition: number;
  yesterdayDebtors: number;
  yesterdayPayables: number;
  yesterdayNetPosition: number;
  changeFromYesterday: number;
}

export interface DailyDebtorsPayablesReport {
  from: string;
  to: string;
  asOf: string;
  summary: DailyDebtorsPayablesSummary;
  dailyTrend: DailyDebtorsPayablesPoint[];
  debtors: DailyDebtorStatementRow[];
  payables: DailyPayableStatementRow[];
}

export function debtorStatusLabel(overLimit: boolean, overdue: boolean): string {
  if (overLimit && overdue) return 'Over limit · Overdue';
  if (overLimit) return 'Over limit';
  if (overdue) return 'Overdue';
  return 'Within limit';
}
