import { describe, expect, it } from 'vite-plus/test';
import type { IncomeReportEntry, IncomeReportQuery } from '@pump/shared';
import { FixedClock, SequentialIdGenerator, type ExecutionContext } from '../../../kernel/index.js';
import { composeIncomeReport } from './compose.js';
import { GetIncomeReport } from './get-income-report.js';
import type { IncomeReportReader, IncomeReportSourceLine } from './ports.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const H1 = '33333333-3333-4333-8333-333333333301';
const H2 = '33333333-3333-4333-8333-333333333302';
const H3 = '33333333-3333-4333-8333-333333333303';
const A1 = '44444444-4444-4444-8444-444444444401';
const A2 = '44444444-4444-4444-8444-444444444402';

const query = (overrides: Partial<IncomeReportQuery> = {}): IncomeReportQuery => ({
  stationId: STATION,
  from: '2026-12-01',
  to: '2026-12-31',
  ...overrides,
});

const sourceLine = (overrides: Partial<IncomeReportSourceLine>): IncomeReportSourceLine => ({
  id: 'i1',
  date: '2026-12-01',
  headId: H1,
  head: 'Commission',
  type: 'DIRECT',
  payer: 'IOCL',
  accountId: A1,
  account: 'Bank',
  taxable: 1000,
  gstRate: 18,
  gst: 180,
  amount: 1180,
  ...overrides,
});

const SOURCE: IncomeReportSourceLine[] = [
  sourceLine({ id: 'i1', taxable: 1000, gst: 180, amount: 1180, accountId: A1, account: 'Bank' }),
  sourceLine({
    id: 'i2',
    date: '2026-12-02',
    taxable: 500,
    gst: 90,
    amount: 590,
    accountId: A2,
    account: 'Cash in Hand',
    payer: 'Pump',
  }),
  sourceLine({
    id: 'i3',
    date: '2026-12-03',
    headId: H2,
    head: 'Rent from ATM',
    type: 'INDIRECT',
    payer: 'Fresh Mart',
    taxable: 2000,
    gstRate: 18,
    gst: 360,
    amount: 2360,
    accountId: A2,
    account: 'Cash in Hand',
  }),
  sourceLine({
    id: 'i4',
    date: '2026-12-04',
    headId: H3,
    head: 'Scrap Sale',
    type: 'INDIRECT',
    payer: 'Kochi Scrap Traders',
    taxable: 4200,
    gstRate: 18,
    gst: 756,
    amount: 4956,
    accountId: A2,
    account: 'Cash in Hand',
  }),
];

describe('composeIncomeReport', () => {
  it('groups Income by head with taxable, GST and total; Direct / Indirect / Grand totals; Funding Account totals', () => {
    const report = composeIncomeReport(SOURCE, query(), '2026-12-31T06:00:00.000Z');

    expect(report.entries).toHaveLength(4);
    expect(report.totals).toEqual({
      direct: { taxable: 1500, gst: 270, amount: 1770 },
      indirect: { taxable: 6200, gst: 1116, amount: 7316 },
      grand: { taxable: 7700, gst: 1386, amount: 9086 },
      taxableAt18Gst: 7700,
      entries: 4,
    });
    expect(report.byHead).toEqual([
      {
        headId: H1,
        head: 'Commission',
        type: 'DIRECT',
        entries: 2,
        taxable: 1500,
        gst: 270,
        amount: 1770,
        share: 19.48,
      },
      {
        headId: H2,
        head: 'Rent from ATM',
        type: 'INDIRECT',
        entries: 1,
        taxable: 2000,
        gst: 360,
        amount: 2360,
        share: 25.97,
      },
      {
        headId: H3,
        head: 'Scrap Sale',
        type: 'INDIRECT',
        entries: 1,
        taxable: 4200,
        gst: 756,
        amount: 4956,
        share: 54.55,
      },
    ]);
    expect(report.registerGroups.map((g) => [g.head, g.taxable, g.gst, g.amount])).toEqual([
      ['Commission', 1500, 270, 1770],
      ['Rent from ATM', 2000, 360, 2360],
      ['Scrap Sale', 4200, 756, 4956],
    ]);
    expect(report.byAccount).toEqual([
      { accountId: A2, account: 'Cash in Hand', entries: 3, amount: 7906, share: 87.01 },
      { accountId: A1, account: 'Bank', entries: 1, amount: 1180, share: 12.99 },
    ]);
  });

  it('applies period, head, type, and Funding Account filters without inventing totals', () => {
    const report = composeIncomeReport(
      SOURCE,
      query({ headId: H1, type: 'DIRECT', fundingAccountId: A1 }),
      '2026-12-31T06:00:00.000Z',
    );

    expect(report.entries.map((e) => e.id)).toEqual(['i1']);
    expect(report.totals).toEqual({
      direct: { taxable: 1000, gst: 180, amount: 1180 },
      indirect: { taxable: 0, gst: 0, amount: 0 },
      grand: { taxable: 1000, gst: 180, amount: 1180 },
      taxableAt18Gst: 1000,
      entries: 1,
    });
    expect(report.byHead).toHaveLength(1);
    expect(report.byAccount).toEqual([
      { accountId: A1, account: 'Bank', entries: 1, amount: 1180, share: 100 },
    ]);
  });

  it('scopes inclusive Entry Date period before filters and returns print-ready empty totals', () => {
    const report = composeIncomeReport(
      [
        sourceLine({ id: 'before', date: '2025-12-31' }),
        sourceLine({ id: 'after', date: '2027-01-01' }),
      ],
      query({ type: 'DIRECT', headId: H1 }),
      '2026-12-31T06:00:00.000Z',
      {
        headName: 'Commission',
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
      direct: { taxable: 0, gst: 0, amount: 0 },
      indirect: { taxable: 0, gst: 0, amount: 0 },
      grand: { taxable: 0, gst: 0, amount: 0 },
      taxableAt18Gst: 0,
      entries: 0,
    });
    expect(report.filters).toEqual({
      period: '1 Dec 2026 – 31 Dec 2026',
      head: 'Commission',
      type: 'Direct',
      account: 'Bank',
    });
  });

  it('derives actual 18% taxable value and per-head GST-rate summaries for non-GST, non-18%, mixed, and Cess-only entries', () => {
    const report = composeIncomeReport(
      [
        sourceLine({ id: 'i18', headId: H1, taxable: 100, gstRate: 18, gst: 18, amount: 118 }),
        sourceLine({ id: 'i5', headId: H1, taxable: 200, gstRate: 5, gst: 10, amount: 210 }),
        sourceLine({ id: 'i0', headId: H2, taxable: 300, gstRate: 0, gst: 0, amount: 300 }),
        sourceLine({ id: 'cess', headId: H3, taxable: 400, gstRate: 0, gst: 5, amount: 405 }),
      ],
      query(),
      '2026-12-31T06:00:00.000Z',
    );

    expect(report.totals.taxableAt18Gst).toBe(100);
    expect(report.totals.grand.taxable).toBe(1000);
    expect(report.totals.grand.gst).toBe(33);
    expect(
      report.registerGroups.map((group) => [group.headId, group.gstRateSummary]),
    ).toContainEqual([H1, 'mixed GST rates']);
    expect(report.registerGroups).toContainEqual(
      expect.objectContaining({ headId: H2, gstRateSummary: 'no GST' }),
    );
    expect(report.registerGroups).toContainEqual(
      expect.objectContaining({ headId: H3, gstRateSummary: 'GST output · no GST rate' }),
    );
  });

  it('rounds money to paise without hidden fake values', () => {
    const report = composeIncomeReport(
      [sourceLine({ id: 'i1', taxable: 10.005, gst: 1.005, amount: 11.01 })],
      query(),
      '2026-12-31T06:00:00.000Z',
    );
    expect(report.entries[0]).toMatchObject({ taxable: 10.01, gst: 1.01, amount: 11.01 });
    expect(report.totals.grand).toEqual({ taxable: 10.01, gst: 1.01, amount: 11.01 });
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

describe('GetIncomeReport', () => {
  it('passes organization, station, inclusive Entry Date period, and applies current head type read by the repository', async () => {
    let received: unknown;
    const reader: IncomeReportReader = {
      read: async (input) => {
        received = input;
        return { entries: SOURCE };
      },
    };
    const result = await new GetIncomeReport({ reader }).execute(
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
    expect(result.data.totals.grand.amount).toBe(1180);
    expect(result.data.filters.head).toBe('Commission');
    expect(result.data.filters.type).toBe('Direct');
    expect(result.data.filters.account).toBe('Bank');
  });

  it('refuses invalid dates, reversed periods, invalid filter ids, invalid type, and missing station', async () => {
    const reader: IncomeReportReader = { read: async () => ({ entries: [] }) };
    const uc = new GetIncomeReport({ reader });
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

// Compile-time check: shared entry fields mirror what the PDF register prints.
const _entryShape: IncomeReportEntry | null = null;
void _entryShape;
