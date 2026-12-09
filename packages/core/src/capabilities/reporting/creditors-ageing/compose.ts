import { round2, type AgeingBucket, type CreditorsAgeingReport } from '@pump/shared';
import type { CreditorAgeingSourceRow } from './ports.js';

const bucket = (age: number): AgeingBucket =>
  age <= 30 ? '0-30' : age <= 60 ? '31-60' : age <= 90 ? '61-90' : '90+';
const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export function composeCreditorsAgeing(
  rows: CreditorAgeingSourceRow[],
  asOf: string,
): CreditorsAgeingReport {
  const reportRows = rows.map((row) => {
    const ageing = { d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 };
    const bills = row.bills.map((bill) => {
      const dueDate =
        row.creditDays == null ? bill.billDate : addDays(bill.billDate, row.creditDays);
      const age = Math.max(
        0,
        Math.round((Date.parse(asOf) - Date.parse(bill.billDate)) / 86400000),
      );
      const overdueDays = Math.max(
        0,
        Math.round((Date.parse(asOf) - Date.parse(dueDate)) / 86400000),
      );
      const group = bucket(age);
      const amount = round2(bill.openAmount);
      if (group === '0-30') ageing.d0_30 += amount;
      else if (group === '31-60') ageing.d31_60 += amount;
      else if (group === '61-90') ageing.d61_90 += amount;
      else ageing.d90_plus += amount;
      ageing.total += amount;
      return {
        billId: bill.billId,
        billDate: bill.billDate,
        dueDate,
        reference: bill.reference,
        openAmount: amount,
        bucket: group,
        overdueDays,
      };
    });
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
    advanceTotal: round2(reportRows.reduce((n, r) => n + r.advance, 0)),
    supplierCount: reportRows.length,
    overdueCount: reportRows.filter((r) => r.overdue).length,
    rows: reportRows,
  };
}
