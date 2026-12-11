import type { LedgerReportRow, LedgerSection } from '@pump/shared';
import { amt, C, dShort, type PRow } from './reportDocKit.js';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** How one posting moves the balance. */
const move = (l: LedgerSection, r: LedgerReportRow) =>
  (l.raisedBy === 'debit' ? 1 : -1) * ((r.debit ?? 0) - (r.credit ?? 0));

const sum = <T>(xs: readonly T[], f: (x: T) => number): number => xs.reduce((a, x) => a + f(x), 0);

/** Closing = opening + what raised it − what lowered it. */
export const ledgerClosing = (l: LedgerSection) =>
  r2(l.closing ?? l.opening + l.rows.reduce((a, r) => a + move(l, r), 0));

/** Opening, every posting with its running balance, the period totals, then the closing. */
export function ledgerRows(l: LedgerSection): PRow[] {
  const two = l.columns.credit !== null;
  const gap = two ? ['', '', '', ''] : ['', '', ''];
  let bal = l.opening;
  const rows: PRow[] = [{ kind: 'lead', cells: [l.openingLabel, ...gap, amt(l.opening)] }];
  for (const r of l.rows) {
    bal = r2(bal + move(l, r));
    rows.push({
      cells: [
        dShort(r.date),
        r.voucherNo,
        { text: r.particulars, detail: r.detail },
        r.debit ? amt(r.debit) : '',
        ...(two ? [r.credit ? amt(r.credit) : ''] : []),
        { text: amt(r.balance ?? bal), color: (r.balance ?? bal) < 0 ? C.danger : undefined },
      ],
    });
  }
  rows.push({
    kind: 'subtotal',
    cells: [
      `Total for the period · ${l.rows.length} entries`,
      '',
      '',
      amt(l.totals?.debit ?? sum(l.rows, (r) => r.debit ?? 0)),
      ...(two ? [amt(l.totals?.credit ?? sum(l.rows, (r) => r.credit ?? 0))] : []),
      '',
    ],
  });
  rows.push({ kind: 'total', cells: ['Closing balance', ...gap, amt(ledgerClosing(l))] });
  return rows;
}

export { sum };
