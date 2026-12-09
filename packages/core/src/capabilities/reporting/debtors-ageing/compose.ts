import {
  round2,
  type AgeingBucket,
  type DebtorsAgeingReport,
  type DebtorAgeingRow,
} from '@pump/shared';
import type { DebtorAgeingSourceRow } from './ports.js';

export function ageingBucket(age: number): AgeingBucket {
  if (age <= 30) return '0-30';
  if (age <= 60) return '31-60';
  if (age <= 90) return '61-90';
  return '90+';
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function composeDebtorsAgeing(
  rows: DebtorAgeingSourceRow[],
  asOf: string,
): DebtorsAgeingReport {
  const reportRows: DebtorAgeingRow[] = rows.map((row) => {
    const ageing = { d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 };
    const creditDays = row.creditDays;
    const bills = row.bills.map((bill) => {
      const dueDate = creditDays == null ? bill.billDate : addDays(bill.billDate, creditDays);
      const age = Math.max(
        0,
        Math.round((Date.parse(asOf) - Date.parse(bill.billDate)) / 86400000),
      );
      const overdueDays = Math.max(
        0,
        Math.round((Date.parse(asOf) - Date.parse(dueDate)) / 86400000),
      );
      const bucket = ageingBucket(age);
      const amount = round2(bill.openAmount);
      if (bucket === '0-30') ageing.d0_30 += amount;
      else if (bucket === '31-60') ageing.d31_60 += amount;
      else if (bucket === '61-90') ageing.d61_90 += amount;
      else ageing.d90_plus += amount;
      ageing.total += amount;
      return {
        billId: bill.billId,
        billDate: bill.billDate,
        dueDate,
        reference: bill.reference,
        openAmount: amount,
        bucket,
        overdueDays,
      };
    });
    ageing.d0_30 = round2(ageing.d0_30);
    ageing.d31_60 = round2(ageing.d31_60);
    ageing.d61_90 = round2(ageing.d61_90);
    ageing.d90_plus = round2(ageing.d90_plus);
    ageing.total = round2(ageing.total);
    const balance = ageing.total;
    return {
      customerId: row.customerId,
      customerName: row.customerName,
      customerType: row.customerType,
      creditLimit: row.creditLimit,
      creditDays,
      balance,
      ageing,
      overLimit: row.creditLimit != null && balance > row.creditLimit,
      overdue: bills.some((b) => b.overdueDays > 0),
      bills,
    };
  });
  const totals = { d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 };
  for (const row of reportRows) {
    totals.d0_30 += row.ageing.d0_30;
    totals.d31_60 += row.ageing.d31_60;
    totals.d61_90 += row.ageing.d61_90;
    totals.d90_plus += row.ageing.d90_plus;
    totals.total += row.balance;
  }
  return {
    asOf,
    totals: {
      d0_30: round2(totals.d0_30),
      d31_60: round2(totals.d31_60),
      d61_90: round2(totals.d61_90),
      d90_plus: round2(totals.d90_plus),
      total: round2(totals.total),
    },
    customerCount: reportRows.length,
    overLimitCount: reportRows.filter((r) => r.overLimit).length,
    overdueCount: reportRows.filter((r) => r.overdue).length,
    rows: reportRows,
  };
}
