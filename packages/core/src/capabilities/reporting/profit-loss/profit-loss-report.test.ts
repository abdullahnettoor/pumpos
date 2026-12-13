import { describe, expect, it } from 'vite-plus/test';
import { composeProfitLossStatement, resolvePreviousPeriod } from './compose-statement.js';
import { GetProfitLossReport } from './get-profit-loss-report.js';
import type { ProfitLossStatementReader, ProfitLossStatementSource } from './ports.js';
import { FixedClock, SequentialIdGenerator, type ExecutionContext } from '../../../kernel/index.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const STATION = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-10-31T18:00:00.000Z');

const ctx: ExecutionContext = {
  organizationId: ORG,
  stationId: STATION,
  actorId: '33333333-3333-4333-8333-333333333333',
  businessDayId: null,
  correlationId: 'corr-1',
  clock: new FixedClock(NOW),
  ids: new SequentialIdGenerator(),
};

describe('resolvePreviousPeriod', () => {
  it('maps a full calendar month to the previous full calendar month', () => {
    expect(resolvePreviousPeriod('2026-10-01', '2026-10-31')).toEqual({
      previousFrom: '2026-09-01',
      previousTo: '2026-09-30',
    });
    expect(resolvePreviousPeriod('2026-01-01', '2026-01-31')).toEqual({
      previousFrom: '2025-12-01',
      previousTo: '2025-12-31',
    });
  });

  it('maps an arbitrary span to the immediately preceding equal-length span', () => {
    expect(resolvePreviousPeriod('2026-10-10', '2026-10-16')).toEqual({
      previousFrom: '2026-10-03',
      previousTo: '2026-10-09',
    });
  });
});

describe('composeProfitLossStatement', () => {
  it('composes trading, other income, Direct/Indirect expenses, changes, and margins', () => {
    const source: ProfitLossStatementSource = {
      stationName: 'Sree Lakshmi Fuels',
      productUnits: { ms: 'L', oil: 'Nos' },
      salesDays: [
        {
          date: '2026-10-05',
          live: false,
          pnl: {
            byProduct: [
              {
                productId: 'ms',
                name: 'Petrol (MS)',
                code: 'MS',
                kind: 'fuel',
                quantity: 1000,
                revenue: 100000,
                cogs: 96000,
                margin: 4000,
              },
              {
                productId: 'oil',
                name: 'Engine Oil 1L',
                code: 'OIL',
                kind: 'merchandise',
                quantity: 20,
                revenue: 10000,
                cogs: 8000,
                margin: 2000,
              },
            ],
          },
        },
        {
          date: '2026-09-05',
          live: false,
          pnl: {
            byProduct: [
              {
                productId: 'ms',
                name: 'Petrol (MS)',
                code: 'MS',
                kind: 'fuel',
                quantity: 800,
                revenue: 80000,
                cogs: 76800,
                margin: 3200,
              },
              {
                productId: 'oil',
                name: 'Engine Oil 1L',
                code: 'OIL',
                kind: 'merchandise',
                quantity: 10,
                revenue: 5000,
                cogs: 4000,
                margin: 1000,
              },
            ],
          },
        },
      ],
      incomeLines: [
        { date: '2026-10-10', headId: 'inc-rent', headName: 'Shop Rent', amount: 15000 },
        { date: '2026-09-10', headId: 'inc-rent', headName: 'Shop Rent', amount: 12000 },
      ],
      expenseLines: [
        {
          date: '2026-10-12',
          headId: 'exp-power',
          headName: 'Generator Diesel',
          kind: 'DIRECT',
          amount: 2000,
        },
        {
          date: '2026-09-12',
          headId: 'exp-power',
          headName: 'Generator Diesel',
          kind: 'DIRECT',
          amount: 1500,
        },
        {
          date: '2026-10-15',
          headId: 'exp-salary',
          headName: 'Staff Salary',
          kind: 'INDIRECT',
          amount: 5000,
        },
        {
          date: '2026-09-15',
          headId: 'exp-salary',
          headName: 'Staff Salary',
          kind: 'INDIRECT',
          amount: 5000,
        },
      ],
    };

    const report = composeProfitLossStatement(
      source,
      {
        organizationId: ORG,
        stationId: STATION,
        from: '2026-10-01',
        to: '2026-10-31',
        previousFrom: '2026-09-01',
        previousTo: '2026-09-30',
      },
      NOW.toISOString(),
    );

    expect(report.periods).toEqual({ now: 'Oct 2026', prev: 'Sep 2026' });
    expect(report.hasPreview).toBe(false);
    expect(report.revenue.fuel[0]).toMatchObject({
      label: 'Petrol (MS)',
      detail: '1,000 L',
      now: 100000,
      prev: 80000,
      change: 20000,
      changePct: 25,
    });
    expect(report.revenue.products[0]).toMatchObject({
      label: 'Engine Oil 1L',
      detail: '20 Nos',
      now: 10000,
      prev: 5000,
      change: 5000,
      changePct: 100,
    });
    expect(report.totals.revenue).toMatchObject({ now: 110000, prev: 85000, change: 25000 });
    expect(report.totals.cost).toMatchObject({ now: 104000, prev: 80800, change: 23200 });
    expect(report.totals.gross).toMatchObject({ now: 6000, prev: 4200, change: 1800 });
    expect(report.totals.income).toMatchObject({ now: 15000, prev: 12000, change: 3000 });
    expect(report.totals.direct).toMatchObject({ now: 2000, prev: 1500, change: 500 });
    expect(report.totals.indirect).toMatchObject({
      now: 5000,
      prev: 5000,
      change: 0,
      changePct: 0,
    });
    expect(report.totals.expenses).toMatchObject({ now: 7000, prev: 6500, change: 500 });
    expect(report.totals.net).toMatchObject({ now: 14000, prev: 9700, change: 4300 });
    expect(report.totals.grossMargin).toEqual({
      label: 'Gross margin %',
      nowPct: 5.45,
      prevPct: 4.94,
      ptsChange: 0.51,
    });
    expect(report.totals.netMargin).toEqual({
      label: 'Net profit % (of revenue)',
      nowPct: 12.73,
      prevPct: 11.41,
      ptsChange: 1.32,
    });
  });

  it('strips merchandise output GST so Product Sales are reported net of GST while fuel remains VAT-inclusive', () => {
    const report = composeProfitLossStatement(
      {
        stationName: 'Sree Lakshmi Fuels',
        productUnits: { ms: 'L', oil: 'Nos' },
        salesDays: [
          {
            date: '2026-10-05',
            live: false,
            pnl: {
              byProduct: [
                {
                  productId: 'ms',
                  name: 'Petrol (MS)',
                  code: 'MS',
                  kind: 'fuel',
                  quantity: 100,
                  revenue: 10000,
                  cogs: 9600,
                  margin: 400,
                },
                {
                  productId: 'oil',
                  name: 'Engine Oil 1L',
                  code: 'OIL',
                  kind: 'merchandise',
                  quantity: 10,
                  revenue: 11800,
                  cogs: 8000,
                  margin: 3800,
                },
              ],
            },
          },
        ],
        productGstLines: [{ date: '2026-10-05', productId: 'oil', gst: 1800 }],
        incomeLines: [],
        expenseLines: [],
      },
      {
        organizationId: ORG,
        stationId: STATION,
        from: '2026-10-01',
        to: '2026-10-31',
        previousFrom: '2026-09-01',
        previousTo: '2026-09-30',
      },
      NOW.toISOString(),
    );

    expect(report.revenue.fuel[0]).toMatchObject({ now: 10000 });
    expect(report.revenue.products[0]).toMatchObject({ now: 10000 });
    expect(report.totals.revenue).toMatchObject({ now: 20000 });
    expect(report.totals.gross).toMatchObject({ now: 2400 });
  });

  it('handles zero denominators safely, marks open-day previews, and falls back when byProduct is absent', () => {
    const source: ProfitLossStatementSource = {
      stationName: 'Highway Fuels',
      salesDays: [
        {
          date: '2026-10-31',
          live: true,
          pnl: { revenueFuel: 50000, cogsFuel: 48000, revenueMerch: 0, cogsMerch: 0 },
        },
      ],
      incomeLines: [],
      expenseLines: [
        { date: '2026-10-31', headId: 'e1', headName: 'Misc', kind: 'INDIRECT', amount: 3000 },
      ],
    };

    const report = composeProfitLossStatement(
      source,
      {
        organizationId: ORG,
        stationId: STATION,
        from: '2026-10-01',
        to: '2026-10-31',
        previousFrom: '2026-09-01',
        previousTo: '2026-09-30',
      },
      NOW.toISOString(),
    );

    expect(report.hasPreview).toBe(true);
    expect(report.previewDates).toEqual(['2026-10-31']);
    expect(report.revenue.fuel).toHaveLength(1);
    expect(report.totals.revenue).toMatchObject({ now: 50000, prev: 0, changePct: null });
    expect(report.totals.net).toMatchObject({ now: -1000, prev: 0, changePct: null });
    expect(report.totals.grossMargin).toEqual({
      label: 'Gross margin %',
      nowPct: 4,
      prevPct: null,
      ptsChange: null,
    });
    expect(report.totals.netMargin).toEqual({
      label: 'Net profit % (of revenue)',
      nowPct: -2,
      prevPct: null,
      ptsChange: null,
    });
  });
});

describe('GetProfitLossReport', () => {
  it('validates stationId and date range before reading', async () => {
    let reads = 0;
    const reader: ProfitLossStatementReader = {
      async read() {
        reads++;
        return { stationName: 'S', salesDays: [], incomeLines: [], expenseLines: [] };
      },
    };
    const uc = new GetProfitLossReport({ reader });

    const badDate = await uc.execute(
      { stationId: STATION, from: '2026-02-31', to: '2026-03-01' },
      ctx,
    );
    expect(badDate.success).toBe(false);

    const inverted = await uc.execute(
      { stationId: STATION, from: '2026-10-31', to: '2026-10-01' },
      ctx,
    );
    expect(inverted.success).toBe(false);

    const badStation = await uc.execute(
      { stationId: 'not-a-uuid', from: '2026-10-01', to: '2026-10-31' },
      ctx,
    );
    expect(badStation.success).toBe(false);
    expect(reads).toBe(0);
  });

  it('accepts Postgres-valid non-RFC-4122 station UUIDs', async () => {
    let seenStationId: string | undefined;
    const reader: ProfitLossStatementReader = {
      async read(q) {
        seenStationId = q.stationId;
        return { stationName: 'Main Station', salesDays: [], incomeLines: [], expenseLines: [] };
      },
    };
    const uc = new GetProfitLossReport({ reader });
    const nonRfcUuid = '00000000-0000-0000-0000-00000000c102';
    const res = await uc.execute(
      { stationId: nonRfcUuid, from: '2026-10-01', to: '2026-10-31' },
      ctx,
    );
    expect(res.success).toBe(true);
    expect(seenStationId).toBe(nonRfcUuid);
  });

  it('passes resolved previous period to reader and returns composed report', async () => {
    let seen: unknown;
    const reader: ProfitLossStatementReader = {
      async read(q) {
        seen = q;
        return { stationName: 'Main Station', salesDays: [], incomeLines: [], expenseLines: [] };
      },
    };
    const uc = new GetProfitLossReport({ reader });
    const res = await uc.execute({ stationId: STATION, from: '2026-10-01', to: '2026-10-31' }, ctx);
    expect(res.success).toBe(true);
    expect(seen).toEqual({
      organizationId: ORG,
      stationId: STATION,
      from: '2026-10-01',
      to: '2026-10-31',
      previousFrom: '2026-09-01',
      previousTo: '2026-09-30',
    });
  });
});
