import {
  DAY_BOOK_VOUCHER_TYPES,
  round2,
  calculateDayBookKpis,
  type DayBookReport,
  type DayBookReportFilters,
  type DayBookSummary,
  type DayBookVoucherType,
} from '@pump/shared';
import type { DayBookSource } from './ports.js';

const WORLD: Record<DayBookVoucherType, DayBookSummary['world']> = {
  Sale: 'Forecourt',
  'Credit sale': 'Forecourt',
  Collection: 'Office',
  Income: 'Office',
  Purchase: 'Office / stock',
  Decantation: 'Stock (no money)',
  Expense: 'Office',
  'Supplier payment': 'Office',
  Transfer: 'Own accounts',
  Settlement: 'Own accounts',
  'Bank charge': 'Own accounts',
  Adjustment: 'Own accounts',
};

export function composeDayBookReport(
  source: DayBookSource,
  meta: { stationId: string; date: string; generatedAt: string },
  filters: DayBookReportFilters = {},
): DayBookReport {
  const party = filters.party?.trim().toLowerCase();
  const accountId = filters.accountId?.trim();

  let baseEntries = source.entries.filter((entry) => {
    if (accountId) return entry.accountId === accountId;
    return true;
  });

  const creditByFuel = new Map<string, number>();
  for (const entry of baseEntries) {
    if (entry.type === 'Credit sale' && entry.sourceShiftId && entry.sourceProductId) {
      const key = `${entry.sourceShiftId}:${entry.sourceProductId}`;
      creditByFuel.set(key, round2((creditByFuel.get(key) ?? 0) + (entry.debit ?? 0)));
    }
  }

  baseEntries = baseEntries
    .map((entry) => {
      if (entry.grossAmount == null || !entry.sourceShiftId || !entry.sourceProductId) return entry;
      const key = `${entry.sourceShiftId}:${entry.sourceProductId}`;
      const net = round2(entry.grossAmount - (creditByFuel.get(key) ?? 0));
      return net > 0 ? { ...entry, debit: net } : null;
    })
    .filter((entry): entry is (typeof baseEntries)[number] => entry != null);

  const pairedTransferKeys = new Set<string>();
  baseEntries = baseEntries.flatMap((entry) => {
    if ((entry.type !== 'Transfer' && entry.type !== 'Settlement') || !entry.transferId) {
      return [entry];
    }
    const key = `${entry.type}:${entry.transferId}`;
    if (pairedTransferKeys.has(key)) return [];
    pairedTransferKeys.add(key);
    const legs = baseEntries.filter(
      (leg) => leg.type === entry.type && leg.transferId === entry.transferId,
    );
    const debit = round2(legs.reduce((sum, leg) => sum + (leg.debit ?? 0), 0));
    const credit = round2(legs.reduce((sum, leg) => sum + (leg.credit ?? 0), 0));
    const accountNames = [
      ...new Set(legs.map((leg) => leg.accountName ?? leg.party).filter(Boolean)),
    ];
    return [
      {
        ...entry,
        party: accountNames.join(' ↔ ') || 'Own accounts',
        debit: debit || null,
        credit: credit || null,
      },
    ];
  });

  const entries = baseEntries.filter((entry) => {
    if (filters.voucherType && entry.type !== filters.voucherType) return false;
    if (party) {
      const haystack = `${entry.party} ${entry.particulars} ${entry.detail ?? ''}`.toLowerCase();
      if (!haystack.includes(party)) return false;
    }
    return true;
  });

  const forecourt = entries
    .filter((entry) => entry.type === 'Sale' || entry.type === 'Credit sale')
    .sort((a, b) => a.time.localeCompare(b.time));
  const office = entries
    .filter((entry) => entry.type !== 'Sale' && entry.type !== 'Credit sale')
    .sort((a, b) => a.time.localeCompare(b.time));

  const summary: DayBookSummary[] = DAY_BOOK_VOUCHER_TYPES.map((type) => {
    const rows = entries.filter((entry) => entry.type === type);
    return {
      type,
      world: WORLD[type],
      entries: rows.length,
      debit: round2(rows.reduce((sum, entry) => sum + (entry.debit ?? 0), 0)),
      credit: round2(rows.reduce((sum, entry) => sum + (entry.credit ?? 0), 0)),
    };
  });

  return {
    ...meta,
    filters,
    forecourt,
    office,
    summary,
    forecourtDebit: round2(forecourt.reduce((sum, entry) => sum + (entry.debit ?? 0), 0)),
    forecourtCredit: round2(forecourt.reduce((sum, entry) => sum + (entry.credit ?? 0), 0)),
    officeDebit: round2(office.reduce((sum, entry) => sum + (entry.debit ?? 0), 0)),
    officeCredit: round2(office.reduce((sum, entry) => sum + (entry.credit ?? 0), 0)),
    totalDebit: round2(entries.reduce((sum, entry) => sum + (entry.debit ?? 0), 0)),
    totalCredit: round2(entries.reduce((sum, entry) => sum + (entry.credit ?? 0), 0)),
    kpis: calculateDayBookKpis(entries),
  };
}
