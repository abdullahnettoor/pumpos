import {
  round2,
  shiftBusinessDate,
  type AgeingBucket,
  type CreditorsAgeingReport,
} from '@pump/shared';
import type { CreditorAgeingSourceRow } from './ports.js';

const bucket = (age: number): AgeingBucket =>
  age <= 30 ? '0-30' : age <= 60 ? '31-60' : age <= 90 ? '61-90' : '90+';

export function composeCreditorsAgeing(
  rows: CreditorAgeingSourceRow[],
  asOf: string,
  filters: { supplierId?: string; bucket?: AgeingBucket } = {},
): CreditorsAgeingReport {
  const reportRows = rows
    .filter((row) => !filters.supplierId || row.supplierId === filters.supplierId)
    .map((row) => {
      const ageing = { d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 };
      const bills = row.bills
        .map((bill) => {
          const dueDate =
            row.creditDays == null ? null : shiftBusinessDate(bill.billDate, row.creditDays);
          const age = Math.max(
            0,
            Math.round((Date.parse(asOf) - Date.parse(bill.billDate)) / 86400000),
          );
          const overdueDays = dueDate
            ? Math.max(0, Math.round((Date.parse(asOf) - Date.parse(dueDate)) / 86400000))
            : 0;
          const group = bucket(age);
          const amount = round2(bill.openAmount);
          if (!filters.bucket || group === filters.bucket) {
            if (group === '0-30') ageing.d0_30 += amount;
            else if (group === '31-60') ageing.d31_60 += amount;
            else if (group === '61-90') ageing.d61_90 += amount;
            else ageing.d90_plus += amount;
            ageing.total += amount;
          }
          return {
            billId: bill.billId,
            billDate: bill.billDate,
            dueDate,
            reference: bill.reference,
            openAmount: amount,
            bucket: group,
            overdueDays,
          };
        })
        .filter((bill) => !filters.bucket || bill.bucket === filters.bucket);
      ageing.d0_30 = round2(ageing.d0_30);
      ageing.d31_60 = round2(ageing.d31_60);
      ageing.d61_90 = round2(ageing.d61_90);
      ageing.d90_plus = round2(ageing.d90_plus);
      ageing.total = round2(ageing.total);
      return {
        supplierId: row.supplierId,
        supplierName: row.supplierName,
        creditDays: row.creditDays,
        balance: ageing.total,
        advance: round2(row.paidAhead),
        ageing,
        overdue: bills.some((b) => b.overdueDays > 0),
        bills,
      };
    })
    .filter((row) => row.balance > 0 || row.advance > 0);
  const due = [
    { label: 'Overdue', bills: 0, amount: 0 },
    { label: 'Due 0–7 days', bills: 0, amount: 0 },
    { label: 'Due 8–30 days', bills: 0, amount: 0 },
    { label: 'Due 31+ days', bills: 0, amount: 0 },
  ];
  for (const row of reportRows) {
    for (const bill of row.bills) {
      if (!bill.dueDate) continue;
      const daysToDue = Math.round((Date.parse(bill.dueDate) - Date.parse(asOf)) / 86400000);
      const window =
        bill.overdueDays > 0 ? due[0] : daysToDue <= 7 ? due[1] : daysToDue <= 30 ? due[2] : due[3];
      window.bills += 1;
      window.amount = round2(window.amount + bill.openAmount);
    }
  }
  const movement = rows
    .filter((row) => !filters.supplierId || row.supplierId === filters.supplierId)
    .map((row) => ({
      supplier: row.supplierName,
      opening: round2(row.opening),
      purchases: round2(row.purchases),
      payments: round2(row.payments),
      closing: round2(row.opening + row.purchases - row.payments),
    }));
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
    advanceTotal: round2(reportRows.reduce((n, r) => n + r.advance, 0)),
    supplierCount: reportRows.length,
    overdueCount: reportRows.filter((r) => r.overdue).length,
    due,
    movement,
    rows: reportRows,
  };
}
