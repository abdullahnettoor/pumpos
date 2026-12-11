import type { LedgerSection } from '@pump/shared';
import { amt, C, dShort, type PRow } from './reportDocKit.js';

/** Closing supplied by the core read model. */
export const ledgerClosing = (l: LedgerSection): number => l.closing ?? l.opening;

/** Print opening, core-computed running balance, period totals and closing. */
export function ledgerRows(l: LedgerSection): PRow[] {
  const two = l.columns.credit !== null;
  const gap = two ? ['', '', '', ''] : ['', '', ''];
  const rows: PRow[] = [{ kind: 'lead', cells: [l.openingLabel, ...gap, amt(l.opening)] }];
  for (const r of l.rows) {
    const balance = r.balance ?? 0;
    rows.push({
      cells: [
        dShort(r.date),
        r.voucherNo,
        { text: r.particulars, detail: r.detail },
        r.debit ? amt(r.debit) : '',
        ...(two ? [r.credit ? amt(r.credit) : ''] : []),
        { text: amt(balance), color: balance < 0 ? C.danger : undefined },
      ],
    });
  }
  rows.push({
    kind: 'subtotal',
    cells: [
      `Total for the period · ${l.rows.length} entries`,
      '',
      '',
      amt(l.totals?.debit ?? 0),
      ...(two ? [amt(l.totals?.credit ?? 0)] : []),
      '',
    ],
  });
  rows.push({ kind: 'total', cells: ['Closing balance', ...gap, amt(ledgerClosing(l))] });
  return rows;
}
