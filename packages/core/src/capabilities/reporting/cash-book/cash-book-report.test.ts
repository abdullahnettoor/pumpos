import { describe, expect, it } from 'vite-plus/test';
import { composeCashBookReport } from './compose.js';
import type { CashBookReportSource } from './ports.js';

const source: CashBookReportSource = {
  accounts: [
    { id: 'cash-1', name: 'Cash in Hand', accountType: 'CASH_IN_HAND', code: 'CASH_IN_HAND' },
  ],
  openings: { 'cash-1': 100 },
  entries: [
    {
      id: 'in-1',
      accountId: 'cash-1',
      date: '2026-05-01',
      voucher: 'COL-0001',
      voucherType: 'COL',
      type: 'Collection',
      particulars: 'Customer receipt',
      detail: null,
      receipt: 50,
      payment: 0,
      balance: 0,
    },
    {
      id: 'out-1',
      accountId: 'cash-1',
      date: '2026-05-01',
      voucher: 'EXP-0001',
      voucherType: 'EXP',
      type: 'Expense',
      particulars: 'Fuel for generator',
      detail: null,
      receipt: 0,
      payment: 20,
      balance: 0,
    },
    {
      id: 'in-2',
      accountId: 'cash-1',
      date: '2026-05-03',
      voucher: 'INC-0001',
      voucherType: 'INC',
      type: 'Income',
      particulars: 'Rent',
      detail: null,
      receipt: 10,
      payment: 0,
      balance: 0,
    },
  ],
};

describe('composeCashBookReport', () => {
  it('builds running balances and includes empty days in the day-wise summary', () => {
    const report = composeCashBookReport(source, {
      stationId: 'station-1',
      from: '2026-05-01',
      to: '2026-05-03',
      generatedAt: '2026-05-04T00:00:00Z',
    });
    expect(report).toMatchObject({ opening: 100, receipts: 60, payments: 20, closing: 140 });
    expect(report.days).toHaveLength(3);
    expect(report.days.map((day) => day.closing)).toEqual([130, 130, 140]);
    expect(report.days[0]?.entries.map((entry) => entry.balance)).toEqual([150, 130]);
  });

  it('keeps ledger totals and balances while filtering displayed entries', () => {
    const report = composeCashBookReport(
      source,
      {
        stationId: 'station-1',
        from: '2026-05-01',
        to: '2026-05-03',
        generatedAt: '2026-05-04T00:00:00Z',
      },
      { entryType: 'Collection' },
    );
    expect(report.days[0]?.entries.map((entry) => entry.voucher)).toEqual(['COL-0001']);
    expect(report.days[0]).toMatchObject({
      opening: 100,
      receipts: 50,
      payments: 20,
      closing: 130,
    });
    expect(report).toMatchObject({ receipts: 60, payments: 20, closing: 140 });
  });

  it('filters by account and voucher type', () => {
    const report = composeCashBookReport(
      source,
      {
        stationId: 'station-1',
        from: '2026-05-01',
        to: '2026-05-03',
        generatedAt: '2026-05-04T00:00:00Z',
      },
      { accountId: 'cash-1', voucherType: 'EXP' },
    );
    expect(report.days[0]?.entries.map((entry) => entry.type)).toEqual(['Expense']);
    expect(report.receipts).toBe(60);
    expect(report.payments).toBe(20);
  });
});
