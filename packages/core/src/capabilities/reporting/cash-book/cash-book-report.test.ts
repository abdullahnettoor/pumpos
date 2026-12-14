import { describe, expect, it } from 'vite-plus/test';
import { FixedClock, SequentialIdGenerator, type ExecutionContext } from '../../../kernel/index.js';
import { composeCashBookReport } from './compose.js';
import { GetCashBookReport } from './get-cash-book-report.js';
import type { CashBookReportReader, CashBookReportSource } from './ports.js';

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

  it('defaults to Cash in Hand and keeps Petty Cash out of its balances', () => {
    const sourceWithPettyCash: CashBookReportSource = {
      ...source,
      accounts: [
        ...source.accounts,
        { id: 'petty-1', name: 'Petty Cash', accountType: 'PETTY_CASH', code: 'PETTY_CASH' },
      ],
      openings: { ...source.openings, 'petty-1': 500 },
      entries: [
        ...source.entries,
        {
          id: 'petty-in',
          accountId: 'petty-1',
          date: '2026-05-01',
          voucher: 'INC-0002',
          voucherType: 'INC',
          type: 'Income',
          particulars: 'Parking',
          detail: null,
          receipt: 70,
          payment: 0,
          balance: 0,
        },
      ],
    };
    const report = composeCashBookReport(sourceWithPettyCash, {
      stationId: 'station-1',
      from: '2026-05-01',
      to: '2026-05-03',
      generatedAt: '2026-05-04T00:00:00Z',
    });

    expect(report.account?.accountType).toBe('CASH_IN_HAND');
    expect(report).toMatchObject({ opening: 100, receipts: 60, payments: 20, closing: 140 });
    expect(report.days[0]?.entries.map((entry) => entry.voucher)).toEqual(['COL-0001', 'EXP-0001']);
  });
});

describe('GetCashBookReport', () => {
  const ctx: ExecutionContext = {
    organizationId: 'org-1',
    stationId: 'station-1',
    businessDayId: null,
    actorId: 'user-1',
    correlationId: 'corr-1',
    clock: new FixedClock(new Date('2026-05-04T12:34:56.000Z')),
    ids: new SequentialIdGenerator(),
  };

  it('validates dates and filters, enforces station scope, and uses the fixed clock', async () => {
    const reads: unknown[] = [];
    const reader: CashBookReportReader = {
      read: async (query) => {
        reads.push(query);
        return source;
      },
    };
    const useCase = new GetCashBookReport(reader);

    const invalidDate = await useCase.execute(
      { stationId: 'station-1', from: '2026-02-31', to: '2026-03-01' },
      ctx,
    );
    expect(invalidDate.success).toBe(false);
    if (!invalidDate.success) expect(invalidDate.error.code).toBe('VALIDATION_ERROR');

    const reversedRange = await useCase.execute(
      { stationId: 'station-1', from: '2026-05-03', to: '2026-05-01' },
      ctx,
    );
    expect(reversedRange.success).toBe(false);
    if (!reversedRange.success) expect(reversedRange.error.code).toBe('VALIDATION_ERROR');

    const invalidFilter = await useCase.execute(
      {
        stationId: 'station-1',
        from: '2026-05-01',
        to: '2026-05-03',
        entryType: 'Not an entry type' as never,
      },
      ctx,
    );
    expect(invalidFilter.success).toBe(false);

    const wrongStation = await useCase.execute(
      { stationId: 'station-2', from: '2026-05-01', to: '2026-05-03' },
      ctx,
    );
    expect(wrongStation.success).toBe(false);
    if (!wrongStation.success) expect(wrongStation.error.code).toBe('FORBIDDEN');
    expect(reads).toHaveLength(0);

    const result = await useCase.execute(
      { stationId: 'station-1', from: '2026-05-01', to: '2026-05-03' },
      ctx,
    );
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.generatedAt).toBe('2026-05-04T12:34:56.000Z');
    expect(reads).toEqual([
      { organizationId: 'org-1', stationId: 'station-1', from: '2026-05-01', to: '2026-05-03' },
    ]);
  });
});
