import { describe, expect, it } from 'vite-plus/test';
import type { ExpenseReportEntry, ExpenseReportQuery } from '@pump/shared';
import { FixedClock, SequentialIdGenerator, type ExecutionContext } from '../../../kernel/index.js';
import { composeExpenseReport } from './compose.js';
import { GetExpenseReport } from './get-expense-report.js';
import type { ExpenseReportReader, ExpenseReportSourceLine } from './ports.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const H1 = '33333333-3333-4333-8333-333333333301';
const H2 = '33333333-3333-4333-8333-333333333302';
const H3 = '33333333-3333-4333-8333-333333333303';
const A1 = '44444444-4444-4444-8444-444444444401';
const A2 = '44444444-4444-4444-8444-444444444402';

const query = (overrides: Partial<ExpenseReportQuery> = {}): ExpenseReportQuery => ({
  stationId: STATION,
  from: '2026-12-01',
  to: '2026-12-31',
  ...overrides,
});

const sourceLine = (overrides: Partial<ExpenseReportSourceLine>): ExpenseReportSourceLine => ({
  id: 'e1',
  date: '2026-12-01',
  headId: H1,
  head: 'Generator Diesel',
  type: 'DIRECT',
  payee: 'Fuel depot',
  accountId: A1,
  account: 'Cash in Hand',
  amount: 1200,
  ...overrides,
});

it('includes internal consumption under the selected head without attributing it to cash', () => {
  const entries = [
    sourceLine({}),
    sourceLine({ id: 'own', mode: 'STOCK_OWN_USE', amount: 250, accountId: '', account: '' }),
  ];
  const report = composeExpenseReport(entries, query({ headId: H1 }), 'now');
  expect(report.entries[1]).toMatchObject({
    mode: 'STOCK_OWN_USE',
    account: 'Internal consumption (non-cash)',
  });
  expect(report.totals.grand).toBe(1450);
  expect(composeExpenseReport(entries, query({ fundingAccountId: A1 }), 'now').totals.grand).toBe(
    1200,
  );
});

const SOURCE: ExpenseReportSourceLine[] = [
  sourceLine({ id: 'e1', headId: H1, head: 'Generator Diesel', type: 'DIRECT', amount: 1200 }),
  sourceLine({
    id: 'e2',
    date: '2026-12-02',
    headId: H1,
    head: 'Generator Diesel',
    type: 'DIRECT',
    payee: 'Top-up',
    amount: 300,
  }),
  sourceLine({
    id: 'e3',
    date: '2026-12-03',
    headId: H2,
    head: 'Office Stationery',
    type: 'INDIRECT',
    payee: 'Paper',
    amount: 200,
  }),
  sourceLine({
    id: 'e4',
    date: '2026-12-04',
    headId: H2,
    head: 'Office Stationery',
    type: 'INDIRECT',
    payee: 'Ink',
    accountId: A2,
    account: 'Bank',
    amount: 450,
  }),
  sourceLine({
    id: 'e5',
    date: '2026-12-05',
    headId: H3,
    head: 'Cleaning & Hygiene',
    type: 'INDIRECT',
    payee: 'Supplies',
    accountId: A2,
    account: 'Bank',
    amount: 100,
  }),
];

describe('composeExpenseReport', () => {
  it('groups Expenses by head with per-head subtotals, Direct / Indirect / Grand totals, and Funding Account totals', () => {
    const report = composeExpenseReport(SOURCE, query(), '2026-12-31T06:00:00.000Z');

    expect(report.entries).toHaveLength(5);
    expect(report.totals).toEqual({
      direct: 1500,
      indirect: 750,
      grand: 2250,
      entries: 5,
      directShare: 66.67,
      indirectShare: 33.33,
    });
    expect(report.byHead).toEqual([
      {
        headId: H1,
        head: 'Generator Diesel',
        type: 'DIRECT',
        entries: 2,
        amount: 1500,
        share: 66.67,
      },
      {
        headId: H3,
        head: 'Cleaning & Hygiene',
        type: 'INDIRECT',
        entries: 1,
        amount: 100,
        share: 4.44,
      },
      {
        headId: H2,
        head: 'Office Stationery',
        type: 'INDIRECT',
        entries: 2,
        amount: 650,
        share: 28.89,
      },
    ]);
    expect(report.registerGroups.map((g) => [g.head, g.subtotal])).toEqual([
      ['Generator Diesel', 1500],
      ['Cleaning & Hygiene', 100],
      ['Office Stationery', 650],
    ]);
    expect(report.registerGroups[0]!.entries.map((e: ExpenseReportEntry) => e.id)).toEqual([
      'e1',
      'e2',
    ]);
    expect(report.byAccount).toEqual([
      { accountId: A1, account: 'Cash in Hand', entries: 3, amount: 1700, share: 75.56 },
      { accountId: A2, account: 'Bank', entries: 2, amount: 550, share: 24.44 },
    ]);
  });

  it('applies period-independent head, type, and Funding Account filters without inventing totals', () => {
    const report = composeExpenseReport(
      SOURCE,
      query({ headId: H1, type: 'DIRECT', fundingAccountId: A1 }),
      '2026-12-31T06:00:00.000Z',
    );

    expect(report.entries.map((e) => e.id)).toEqual(['e1', 'e2']);
    expect(report.totals).toMatchObject({ direct: 1500, indirect: 0, grand: 1500, entries: 2 });
    expect(report.byHead).toHaveLength(1);
    expect(report.byAccount).toEqual([
      { accountId: A1, account: 'Cash in Hand', entries: 2, amount: 1500, share: 100 },
    ]);
  });

  it('returns zero shares and empty groups when no Expenses match, with filters ready for printing', () => {
    const report = composeExpenseReport(
      SOURCE,
      query({ type: 'DIRECT', headId: H2 }),
      '2026-12-31T06:00:00.000Z',
      {
        headName: 'Office Stationery',
        typeName: 'Direct',
        accountName: 'Bank',
        period: '1 Dec 2026 – 31 Dec 2026',
      },
    );

    expect(report.entries).toEqual([]);
    expect(report.registerGroups).toEqual([]);
    expect(report.byHead).toEqual([]);
    expect(report.byAccount).toEqual([]);
    expect(report.totals).toEqual({
      direct: 0,
      indirect: 0,
      grand: 0,
      entries: 0,
      directShare: 0,
      indirectShare: 0,
    });
    expect(report.filters).toEqual({
      period: '1 Dec 2026 – 31 Dec 2026',
      head: 'Office Stationery',
      type: 'Direct',
      account: 'Bank',
    });
  });

  it('rounds money to paise without hidden fake values', () => {
    const report = composeExpenseReport(
      [sourceLine({ amount: 10.005 }), sourceLine({ id: 'e2', amount: 20.005 })],
      query(),
      '2026-12-31T06:00:00.000Z',
    );
    expect(report.entries.map((e) => e.amount)).toEqual([10.01, 20.01]);
    expect(report.totals.grand).toBe(30.02);
  });
});

function makeCtx(): ExecutionContext {
  return {
    organizationId: ORG,
    stationId: STATION,
    actorId: A1,
    businessDayId: null,
    correlationId: 'corr-test',
    clock: new FixedClock(new Date('2026-12-31T06:00:00.000Z')),
    ids: new SequentialIdGenerator(),
  };
}

describe('GetExpenseReport', () => {
  it('passes organization, station, inclusive Entry Date period, and applies current head type read by the repository', async () => {
    let received: unknown;
    const reader: ExpenseReportReader = {
      read: async (input) => {
        received = input;
        return { entries: SOURCE };
      },
    };
    const result = await new GetExpenseReport({ reader }).execute(
      query({ headId: H1, type: 'DIRECT', fundingAccountId: A1 }),
      makeCtx(),
    );

    expect(result.success).toBe(true);
    expect(received).toEqual({
      organizationId: ORG,
      stationId: STATION,
      from: '2026-12-01',
      to: '2026-12-31',
    });
    if (!result.success) throw new Error(result.error.message);
    expect(result.data.totals.grand).toBe(1500);
    expect(result.data.filters.head).toBe('Generator Diesel');
    expect(result.data.filters.type).toBe('Direct');
    expect(result.data.filters.account).toBe('Cash in Hand');
  });

  it('refuses invalid dates, reversed periods, invalid filter ids, invalid type, and missing station', async () => {
    const reader: ExpenseReportReader = { read: async () => ({ entries: [] }) };
    const uc = new GetExpenseReport({ reader });
    for (const input of [
      query({ from: '2026-02-30' }),
      query({ to: '31-12-2026' }),
      query({ from: '2026-12-31', to: '2026-12-01' }),
      query({ headId: 'not-a-uuid' }),
      query({ fundingAccountId: 'not-a-uuid' }),
      query({ type: 'Direct' as never }),
      query({ stationId: '' }),
    ]) {
      const result = await uc.execute(input, makeCtx());
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.code).toBe('VALIDATION_ERROR');
    }
  });
});
