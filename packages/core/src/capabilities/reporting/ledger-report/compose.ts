import {
  round2,
  type LedgerReportData,
  type LedgerReportRow,
  type LedgerSection,
} from '@pump/shared';

/** How one posting moves the balance. */
export function ledgerMove(
  l: Pick<LedgerSection, 'raisedBy'>,
  r: Pick<LedgerReportRow, 'debit' | 'credit'>,
) {
  return (l.raisedBy === 'debit' ? 1 : -1) * ((r.debit ?? 0) - (r.credit ?? 0));
}

/** Closing = opening + what raised it − what lowered it. */
export function ledgerClosing(l: LedgerSection): number {
  return round2(l.opening + l.rows.reduce((a, r) => a + ledgerMove(l, r), 0));
}

/** Add chronological running balance, period totals and closing in core; screens only print. */
export function composeLedgerSection(l: LedgerSection): LedgerSection {
  let bal = round2(l.opening);
  const rows = l.rows.map((r) => {
    bal = round2(bal + ledgerMove(l, r));
    return { ...r, balance: bal };
  });
  const totals = {
    debit: round2(l.rows.reduce((a, r) => a + (r.debit ?? 0), 0)),
    credit: round2(l.rows.reduce((a, r) => a + (r.credit ?? 0), 0)),
  };
  return {
    ...l,
    opening: round2(l.opening),
    rows,
    totals,
    closing: round2(bal),
  };
}

export function composeLedgerReportData(data: LedgerReportData): LedgerReportData {
  return { ...data, ledgers: data.ledgers.map(composeLedgerSection) };
}
