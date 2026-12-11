import { round2, type LedgerReportRow, type LedgerSection } from '@pump/shared';

/** How one posting moves the balance. */
export function ledgerMove(
  l: Pick<LedgerSection, 'raisedBy'>,
  r: Pick<LedgerReportRow, 'debit' | 'credit'>,
) {
  return (l.raisedBy === 'debit' ? 1 : -1) * ((r.debit ?? 0) - (r.credit ?? 0));
}

function financialYearOf(date: string): number {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  return month >= 4 ? year : year - 1;
}

/** Add chronological running balance, period totals and closing in core; screens only print. */
export function composeLedgerSection(l: LedgerSection, periodFrom?: string): LedgerSection {
  let bal = round2(l.opening);
  const financialYearHead = l.kind === 'Expense head' || l.kind === 'Income head';
  let activeFy =
    financialYearHead && periodFrom
      ? financialYearOf(periodFrom)
      : financialYearHead && l.rows[0]
        ? financialYearOf(l.rows[0].date)
        : null;
  const rows = l.rows.map((r) => {
    if (financialYearHead) {
      const rowFy = financialYearOf(r.date);
      if (activeFy !== null && rowFy > activeFy) bal = 0;
      activeFy = rowFy;
    }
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
