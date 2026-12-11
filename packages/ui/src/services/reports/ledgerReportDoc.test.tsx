import { describe, expect, it } from 'vite-plus/test';
import type { LedgerSection } from '@pump/shared';
import { ledgerClosing, ledgerRows } from './ledgerReportDocModel.js';

const ledger = (over: Partial<LedgerSection> = {}): LedgerSection => ({
  kind: 'Account',
  name: 'HDFC Bank',
  descriptor: 'Financial Account · BANK',
  period: '1–31 Dec 2026',
  columns: { debit: 'In', credit: 'Out', balance: 'Balance' },
  raisedBy: 'debit',
  caption: 'In raises the balance, Out lowers it.',
  openingLabel: 'Opening balance',
  opening: 100,
  rows: [
    {
      date: '2026-12-01',
      voucherNo: 'TRF-1',
      particulars: 'Transfer in',
      debit: 50,
      credit: null,
      balance: 150,
    },
    {
      date: '2026-12-02',
      voucherNo: 'EXP-1',
      particulars: 'Expense',
      debit: null,
      credit: 20,
      balance: 130,
    },
  ],
  totals: { debit: 50, credit: 20 },
  closing: 130,
  ...over,
});

function cells(row: ReturnType<typeof ledgerRows>[number]) {
  if (!('cells' in row)) throw new Error('expected cells row');
  return row.cells.map((cell) => (typeof cell === 'string' ? cell : cell.text));
}

describe('approved Ledger Report template', () => {
  it('prints opening, running balance, period totals and closing', () => {
    const l = ledger();
    const rows = ledgerRows(l);
    expect(rows).toHaveLength(5);
    expect(cells(rows[0]!)).toEqual(['Opening balance', '', '', '', '', '100.00']);
    expect(cells(rows[1]!)).toContain('150.00');
    expect(cells(rows[2]!)).toContain('130.00');
    expect(cells(rows[3]!).slice(3)).toEqual(['50.00', '20.00', '']);
    expect(cells(rows[4]!)).toEqual(['Closing balance', '', '', '', '', '130.00']);
    expect(ledgerClosing(l)).toBe(130);
  });

  it('drops the credit column for accumulating expense / income heads', () => {
    const l = ledger({
      kind: 'Expense head',
      columns: { debit: 'Amount', credit: null, balance: 'FY to date' },
      rows: [
        {
          date: '2026-12-06',
          voucherNo: 'EXP-1',
          particulars: 'Electricity',
          debit: 41.86,
          credit: null,
          balance: 141.86,
        },
      ],
      totals: { debit: 41.86, credit: 0 },
      closing: 141.86,
    });
    const rows = ledgerRows(l);
    expect(rows[0] && 'cells' in rows[0] ? rows[0].cells : []).toHaveLength(5);
    expect(cells(rows[1]!)[3]).toBe('41.86');
    expect(cells(rows[1]!)[4]).toBe('141.86');
  });
});
