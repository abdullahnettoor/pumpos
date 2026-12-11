import {
  shiftBusinessDate,
  type CashBookReport,
  type CashBookReportFilters,
  type CashBookReportDay,
  type CashBookReportEntry,
} from '@pump/shared';
import type { CashBookReportSource } from './ports.js';

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function composeCashBookReport(
  source: CashBookReportSource,
  meta: { stationId: string; from: string; to: string; generatedAt: string },
  filters: CashBookReportFilters = {},
): CashBookReport {
  const account = source.accounts.find((a) => a.id === filters.accountId) ?? null;
  const selectedAccounts = filters.accountId ? (account ? [account] : []) : source.accounts;
  const allEntries = [...source.entries].sort((a, b) => a.date.localeCompare(b.date));
  const matchesFilters = (e: (typeof allEntries)[number]) =>
    (!filters.accountId || e.accountId === filters.accountId) &&
    (!filters.entryType || e.type === filters.entryType) &&
    (!filters.voucherType || e.voucherType === filters.voucherType);

  const days: CashBookReportDay[] = [];
  let periodOpening = 0;
  let periodReceipts = 0;
  let periodPayments = 0;
  for (const a of selectedAccounts) {
    periodOpening += source.openings[a.id] ?? 0;
  }
  const balanceByAccount = new Map(selectedAccounts.map((a) => [a.id, source.openings[a.id] ?? 0]));
  const allDates = new Set<string>();
  for (let d = meta.from; d <= meta.to; d = shiftBusinessDate(d, 1)) {
    allDates.add(d);
  }
  for (const e of allEntries) allDates.add(e.date);

  for (const date of [...allDates].sort()) {
    let opening = 0;
    for (const a of selectedAccounts) opening += balanceByAccount.get(a.id) ?? 0;
    const rows: CashBookReportEntry[] = [];
    let receipts = 0;
    let payments = 0;
    for (const e of allEntries.filter(
      (row) => row.date === date && selectedAccounts.some((a) => a.id === row.accountId),
    )) {
      const receipt = round2(e.receipt);
      const payment = round2(e.payment);
      receipts = round2(receipts + receipt);
      payments = round2(payments + payment);
      balanceByAccount.set(
        e.accountId,
        round2((balanceByAccount.get(e.accountId) ?? 0) + receipt - payment),
      );
      if (matchesFilters(e)) {
        const balance = round2(
          [...balanceByAccount.values()].reduce((total, value) => total + value, 0),
        );
        rows.push({ ...e, balance });
      }
    }
    let closing = 0;
    for (const a of selectedAccounts) closing += balanceByAccount.get(a.id) ?? 0;
    closing = round2(closing);
    days.push({ date, opening: round2(opening), receipts, payments, closing, entries: rows });
    if (date >= meta.from && date <= meta.to) {
      periodReceipts = round2(periodReceipts + receipts);
      periodPayments = round2(periodPayments + payments);
    }
  }
  const rangeDays = days.filter((day) => day.date >= meta.from && day.date <= meta.to);
  const opening = rangeDays[0]?.opening ?? round2(periodOpening);
  const closing = rangeDays.at(-1)?.closing ?? round2(opening + periodReceipts - periodPayments);

  return {
    ...meta,
    filters,
    accounts: source.accounts,
    account,
    opening,
    receipts: periodReceipts,
    payments: periodPayments,
    closing,
    days: rangeDays,
  };
}
