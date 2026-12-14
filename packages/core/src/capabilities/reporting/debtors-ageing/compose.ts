import {
  round2,
  shiftBusinessDate,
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

export function composeDebtorsAgeing(
  rows: DebtorAgeingSourceRow[],
  asOf: string,
  filters: {
    customerId?: string;
    customerType?: 'Regular' | 'Credit' | 'Fleet';
    bucket?: AgeingBucket;
    overLimit?: boolean;
  } = {},
): DebtorsAgeingReport {
  const reportRows: DebtorAgeingRow[] = rows
    .filter((row) => !filters.customerId || row.customerId === filters.customerId)
    .filter((row) => !filters.customerType || row.customerType === filters.customerType)
    .map((row) => {
      const ageing = { d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 };
      const creditDays = row.creditDays;
      const bills = row.bills
        .map((bill) => {
          const dueDate = creditDays == null ? null : shiftBusinessDate(bill.billDate, creditDays);
          const age = Math.max(
            0,
            Math.round((Date.parse(asOf) - Date.parse(bill.billDate)) / 86400000),
          );
          const overdueDays = dueDate
            ? Math.max(0, Math.round((Date.parse(asOf) - Date.parse(dueDate)) / 86400000))
            : 0;
          const bucket = ageingBucket(age);
          const amount = round2(bill.openAmount);
          if (!filters.bucket || bucket === filters.bucket) {
            if (bucket === '0-30') ageing.d0_30 += amount;
            else if (bucket === '31-60') ageing.d31_60 += amount;
            else if (bucket === '61-90') ageing.d61_90 += amount;
            else ageing.d90_plus += amount;
            ageing.total += amount;
          }
          return {
            billId: bill.billId,
            billDate: bill.billDate,
            dueDate,
            reference: bill.reference,
            openAmount: amount,
            bucket,
            overdueDays,
          };
        })
        .filter((bill) => !filters.bucket || bill.bucket === filters.bucket);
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
    })
    .filter((row) => !filters.overLimit || row.overLimit)
    .filter((row) => row.balance > 0);
  const totals = { d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 };
  const dueWindows = [
    { label: 'Overdue', bills: 0, amount: 0 },
    { label: 'Due 0–7 days', bills: 0, amount: 0 },
    { label: 'Due 8–30 days', bills: 0, amount: 0 },
    { label: 'Due 31+ days', bills: 0, amount: 0 },
  ];
  for (const row of reportRows) {
    totals.d0_30 += row.ageing.d0_30;
    totals.d31_60 += row.ageing.d31_60;
    totals.d61_90 += row.ageing.d61_90;
    totals.d90_plus += row.ageing.d90_plus;
    totals.total += row.balance;
    for (const bill of row.bills) {
      if (!bill.dueDate) continue;
      const daysToDue = Math.max(
        0,
        Math.round((Date.parse(bill.dueDate) - Date.parse(asOf)) / 86400000),
      );
      const window =
        bill.overdueDays > 0
          ? dueWindows[0]
          : daysToDue <= 7
            ? dueWindows[1]
            : daysToDue <= 30
              ? dueWindows[2]
              : dueWindows[3];
      window.bills += 1;
      window.amount = round2(window.amount + bill.openAmount);
    }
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
    due: dueWindows,
    rows: reportRows,
  };
}
