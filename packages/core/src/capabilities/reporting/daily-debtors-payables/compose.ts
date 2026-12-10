import {
  round2,
  shiftBusinessDate,
  type DailyDebtorStatementRow,
  type DailyDebtorsPayablesPoint,
  type DailyDebtorsPayablesReport,
  type DailyPayableStatementRow,
} from '@pump/shared';
import { ageingBucket } from '../debtors-ageing/compose.js';
import type { PartyBalanceSnapshot, PartyBalanceSnapshotSource } from '../party-balances/ports.js';
import type { DailyDebtorsPayablesSource } from './ports.js';

export type DailyBalancePointSource = Pick<
  PartyBalanceSnapshot | PartyBalanceSnapshotSource,
  'totalDebtors' | 'totalPayables' | 'perParty'
>;

export function extractFilteredBalances(
  source: DailyBalancePointSource | undefined,
  filters: { customerId?: string; supplierId?: string },
): { debtors: number; payables: number } {
  if (!source) return { debtors: 0, payables: 0 };
  const debtors = filters.customerId
    ? round2(source.perParty.debtors[filters.customerId] ?? 0)
    : round2(source.totalDebtors);
  const payables = filters.supplierId
    ? round2(source.perParty.payables[filters.supplierId] ?? 0)
    : round2(source.totalPayables);
  return { debtors, payables };
}

export function enumerateBusinessDates(from: string, to: string): string[] {
  const dates: string[] = [];
  let cursor = from;
  while (cursor <= to) {
    dates.push(cursor);
    cursor = shiftBusinessDate(cursor, 1);
  }
  return dates;
}

export function composeDailyDebtorsPayables(params: {
  from: string;
  to: string;
  source: DailyDebtorsPayablesSource;
  snapshotsByDate: Map<string, DailyBalancePointSource>;
  yesterdayDate: string;
  filters?: { customerId?: string; supplierId?: string };
}): DailyDebtorsPayablesReport {
  const filters = params.filters ?? {};
  const { from, to, source, snapshotsByDate, yesterdayDate } = params;

  const debtors: DailyDebtorStatementRow[] = source.debtors
    .filter((row) => !filters.customerId || row.customerId === filters.customerId)
    .map((row) => {
      const opening = round2(row.opening);
      const creditSales = round2(row.creditSales);
      const paymentsReceived = round2(row.paymentsReceived);
      const closing = round2(opening + creditSales - paymentsReceived);

      const ageing = { d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 };
      let overdue = false;
      for (const bill of row.bills) {
        const age = Math.max(
          0,
          Math.round((Date.parse(to) - Date.parse(bill.billDate)) / 86400000),
        );
        const bucket = ageingBucket(age);
        const amount = round2(bill.openAmount);
        if (bucket === '0-30') ageing.d0_30 += amount;
        else if (bucket === '31-60') ageing.d31_60 += amount;
        else if (bucket === '61-90') ageing.d61_90 += amount;
        else ageing.d90_plus += amount;
        ageing.total += amount;

        if (row.creditDays != null) {
          const dueDate = shiftBusinessDate(bill.billDate, row.creditDays);
          if (dueDate < to) overdue = true;
        }
      }
      ageing.d0_30 = round2(ageing.d0_30);
      ageing.d31_60 = round2(ageing.d31_60);
      ageing.d61_90 = round2(ageing.d61_90);
      ageing.d90_plus = round2(ageing.d90_plus);
      ageing.total = round2(ageing.total);

      return {
        customerId: row.customerId,
        customerName: row.customerName,
        creditLimit: row.creditLimit,
        opening,
        creditSales,
        paymentsReceived,
        closing,
        ageing,
        overLimit: row.creditLimit !== null && closing > row.creditLimit,
        overdue,
      };
    })
    .filter(
      (row) =>
        row.opening !== 0 ||
        row.creditSales !== 0 ||
        row.paymentsReceived !== 0 ||
        row.closing !== 0,
    );

  const payables: DailyPayableStatementRow[] = source.payables
    .filter((row) => !filters.supplierId || row.supplierId === filters.supplierId)
    .map((row) => {
      const opening = round2(row.opening);
      const purchases = round2(row.purchases);
      const paymentsMade = round2(row.paymentsMade);
      const closing = round2(opening + purchases - paymentsMade);

      const earliestBill = closing > 0 && row.bills.length > 0 ? row.bills[0] : undefined;
      const dueDate =
        earliestBill && row.creditDays != null
          ? shiftBusinessDate(earliestBill.billDate, row.creditDays)
          : null;
      const daysOverdue = dueDate
        ? Math.max(0, Math.round((Date.parse(to) - Date.parse(dueDate)) / 86400000))
        : 0;

      return {
        supplierId: row.supplierId,
        supplierName: row.supplierName,
        opening,
        purchases,
        paymentsMade,
        closing,
        dueDate,
        daysOverdue,
      };
    })
    .filter(
      (row) =>
        row.opening !== 0 || row.purchases !== 0 || row.paymentsMade !== 0 || row.closing !== 0,
    );

  const totalDebtors = round2(
    debtors.reduce((acc, row) => acc + (row.closing > 0 ? row.closing : 0), 0),
  );
  const totalPayables = round2(
    payables.reduce((acc, row) => acc + (row.closing > 0 ? row.closing : 0), 0),
  );
  const netPosition = round2(totalDebtors - totalPayables);

  const yesterday = extractFilteredBalances(snapshotsByDate.get(yesterdayDate), filters);
  const yesterdayNetPosition = round2(yesterday.debtors - yesterday.payables);
  const changeFromYesterday = round2(netPosition - yesterdayNetPosition);

  const dailyTrend: DailyDebtorsPayablesPoint[] = enumerateBusinessDates(from, to).map((date) => {
    const bal = extractFilteredBalances(snapshotsByDate.get(date), filters);
    return {
      date,
      debtors: bal.debtors,
      payables: bal.payables,
    };
  });

  return {
    from,
    to,
    asOf: to,
    summary: {
      totalDebtors,
      totalPayables,
      netPosition,
      yesterdayDebtors: yesterday.debtors,
      yesterdayPayables: yesterday.payables,
      yesterdayNetPosition,
      changeFromYesterday,
    },
    dailyTrend,
    debtors,
    payables,
  };
}
