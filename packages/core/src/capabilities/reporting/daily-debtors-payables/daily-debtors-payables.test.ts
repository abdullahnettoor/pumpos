import { describe, expect, it } from 'vite-plus/test';
import {
  FixedClock,
  InMemoryEventStore,
  InProcessEventDispatcher,
  SequentialIdGenerator,
  type ExecutionContext,
} from '../../../kernel/index.js';
import type {
  PartyBalanceSnapshot,
  PartyBalanceSnapshotReader,
  PartyBalanceSnapshotRepository,
  PartyBalanceSnapshotSource,
} from '../party-balances/ports.js';
import { composeDailyDebtorsPayables, type DailyBalancePointSource } from './compose.js';
import { GetDailyDebtorsPayables } from './get-daily-debtors-payables.js';
import type { DailyDebtorsPayablesReader, DailyDebtorsPayablesSource } from './ports.js';

const CUST_1 = '11111111-1111-4111-8111-111111111111';
const CUST_2 = '22222222-2222-4222-8222-222222222222';
const SUPP_1 = '33333333-3333-4333-8333-333333333333';
const SUPP_2 = '44444444-4444-4444-8444-444444444444';

describe('composeDailyDebtorsPayables', () => {
  it('computes summary, dailyTrend, debtors ageing/flags, and payables due/overdue', () => {
    const source: DailyDebtorsPayablesSource = {
      debtors: [
        {
          customerId: CUST_1,
          customerName: 'Apex Logistics',
          creditLimit: 50000,
          creditDays: 15,
          opening: 40000,
          creditSales: 20000,
          paymentsReceived: 5000,
          bills: [
            { billId: 'b1', billDate: '2026-11-20', openAmount: 35000 },
            { billId: 'b2', billDate: '2026-12-08', openAmount: 20000 },
          ],
        },
        {
          customerId: CUST_2,
          customerName: 'Metro Fleet',
          creditLimit: 100000,
          creditDays: 30,
          opening: 10000,
          creditSales: 0,
          paymentsReceived: 10000,
          bills: [],
        },
      ],
      payables: [
        {
          supplierId: SUPP_1,
          supplierName: 'Bharat Lubricants',
          creditDays: 10,
          opening: 30000,
          purchases: 15000,
          paymentsMade: 5000,
          bills: [{ billId: 'p1', billDate: '2026-11-25', openAmount: 40000 }],
        },
        {
          supplierId: SUPP_2,
          supplierName: 'IndianOil Corp',
          creditDays: 7,
          opening: -10000,
          purchases: 5000,
          paymentsMade: 10000,
          bills: [],
        },
      ],
    };

    const snapshotsByDate = new Map<string, DailyBalancePointSource>([
      [
        '2026-12-07',
        {
          totalDebtors: 50000,
          totalPayables: 30000,
          perParty: {
            debtors: { [CUST_1]: 40000, [CUST_2]: 10000 },
            payables: { [SUPP_1]: 30000 },
          },
        },
      ],
      [
        '2026-12-08',
        {
          totalDebtors: 55000,
          totalPayables: 40000,
          perParty: { debtors: { [CUST_1]: 55000 }, payables: { [SUPP_1]: 40000 } },
        },
      ],
      [
        '2026-12-09',
        {
          totalDebtors: 55000,
          totalPayables: 40000,
          perParty: { debtors: { [CUST_1]: 55000 }, payables: { [SUPP_1]: 40000 } },
        },
      ],
    ]);

    const report = composeDailyDebtorsPayables({
      from: '2026-12-08',
      to: '2026-12-09',
      source,
      snapshotsByDate,
      yesterdayDate: '2026-12-08',
    });

    expect(report.summary).toEqual({
      totalDebtors: 55000,
      totalPayables: 40000,
      netPosition: 15000,
      yesterdayDebtors: 55000,
      yesterdayPayables: 40000,
      yesterdayNetPosition: 15000,
      changeFromYesterday: 0,
    });
    expect(report.dailyTrend).toEqual([
      { date: '2026-12-08', debtors: 55000, payables: 40000 },
      { date: '2026-12-09', debtors: 55000, payables: 40000 },
    ]);

    expect(report.debtors).toHaveLength(2);
    expect(report.debtors[0]).toMatchObject({
      customerId: CUST_1,
      opening: 40000,
      creditSales: 20000,
      paymentsReceived: 5000,
      closing: 55000,
      overLimit: true,
      overdue: true,
      ageing: { d0_30: 55000, d31_60: 0, d61_90: 0, d90_plus: 0, total: 55000 },
    });
    expect(report.debtors[1]).toMatchObject({
      customerId: CUST_2,
      closing: 0,
      overLimit: false,
      overdue: false,
    });

    expect(report.payables).toHaveLength(2);
    expect(report.payables[0]).toMatchObject({
      supplierId: SUPP_1,
      opening: 30000,
      purchases: 15000,
      paymentsMade: 5000,
      closing: 40000,
      dueDate: '2026-12-05',
      daysOverdue: 4,
    });
    expect(report.payables[1]).toMatchObject({
      supplierId: SUPP_2,
      closing: -15000,
      dueDate: null,
      daysOverdue: 0,
    });
  });

  it('filters dailyTrend and summary using perParty when customerId/supplierId are given', () => {
    const source: DailyDebtorsPayablesSource = {
      debtors: [
        {
          customerId: CUST_1,
          customerName: 'Apex',
          creditLimit: null,
          creditDays: null,
          opening: 1000,
          creditSales: 500,
          paymentsReceived: 0,
          bills: [{ billId: 'b1', billDate: '2026-12-09', openAmount: 1500 }],
        },
        {
          customerId: CUST_2,
          customerName: 'Metro',
          creditLimit: null,
          creditDays: null,
          opening: 2000,
          creditSales: 0,
          paymentsReceived: 0,
          bills: [{ billId: 'b2', billDate: '2026-12-01', openAmount: 2000 }],
        },
      ],
      payables: [],
    };
    const snapshotsByDate = new Map<string, DailyBalancePointSource>([
      [
        '2026-12-08',
        {
          totalDebtors: 3000,
          totalPayables: 500,
          perParty: { debtors: { [CUST_1]: 1000, [CUST_2]: 2000 }, payables: { [SUPP_1]: 500 } },
        },
      ],
      [
        '2026-12-09',
        {
          totalDebtors: 3500,
          totalPayables: 500,
          perParty: { debtors: { [CUST_1]: 1500, [CUST_2]: 2000 }, payables: { [SUPP_1]: 500 } },
        },
      ],
    ]);

    const report = composeDailyDebtorsPayables({
      from: '2026-12-08',
      to: '2026-12-09',
      source,
      snapshotsByDate,
      yesterdayDate: '2026-12-08',
      filters: { customerId: CUST_1, supplierId: SUPP_2 },
    });

    expect(report.debtors).toHaveLength(1);
    expect(report.summary).toEqual({
      totalDebtors: 1500,
      totalPayables: 0,
      netPosition: 1500,
      yesterdayDebtors: 1000,
      yesterdayPayables: 0,
      yesterdayNetPosition: 1000,
      changeFromYesterday: 500,
    });
    expect(report.dailyTrend).toEqual([
      { date: '2026-12-08', debtors: 1000, payables: 0 },
      { date: '2026-12-09', debtors: 1500, payables: 0 },
    ]);
  });
});

describe('GetDailyDebtorsPayables', () => {
  it('backfills missing past snapshots lazily and reads today live without persisting', async () => {
    const savedSnapshots = new Map<string, PartyBalanceSnapshot>();
    savedSnapshots.set('2026-12-07', {
      id: 's1',
      organizationId: 'org-1',
      stationId: 'st-1',
      businessDate: '2026-12-07',
      totalDebtors: 1000,
      totalPayables: 400,
      perParty: { debtors: {}, payables: {} },
      generatedAt: '2026-12-07T23:00:00.000Z',
    });

    const snapshots: PartyBalanceSnapshotRepository = {
      async findByStationDate(_org, _st, date) {
        return savedSnapshots.get(date) ?? null;
      },
      async save(snap) {
        savedSnapshots.set(snap.businessDate, snap);
      },
    };

    const readAtDates: string[] = [];
    const snapshotReader: PartyBalanceSnapshotReader = {
      async readAtDate(_org, _st, date): Promise<PartyBalanceSnapshotSource> {
        readAtDates.push(date);
        return {
          totalDebtors: date === '2026-12-09' ? 1500 : 1200,
          totalPayables: 500,
          perParty: { debtors: {}, payables: {} },
        };
      },
    };

    const reader: DailyDebtorsPayablesReader = {
      async read() {
        return { debtors: [], payables: [] };
      },
      async readSnapshots(_org, _st, from, to) {
        return [...savedSnapshots.values()].filter(
          (s) => s.businessDate >= from && s.businessDate <= to,
        );
      },
    };

    const events = new InProcessEventDispatcher({ store: new InMemoryEventStore() });
    const ctx: ExecutionContext = {
      organizationId: 'org-1',
      stationId: 'st-1',
      businessDayId: 'bd-1',
      actorId: 'u',
      correlationId: null,
      clock: new FixedClock(new Date('2026-12-09T12:00:00.000Z')),
      ids: new SequentialIdGenerator('snap'),
      timeZone: 'Asia/Kolkata',
      businessDayStartsAt: '06:00',
    };

    const result = await new GetDailyDebtorsPayables({
      reader,
      snapshots,
      snapshotReader,
      events,
    }).execute({ stationId: 'st-1', from: '2026-12-08', to: '2026-12-09' }, ctx);

    expect(result.success).toBe(true);
    // 2026-12-08 was missing and past -> backfilled and saved; 2026-12-09 is today -> read live, not saved
    expect(savedSnapshots.has('2026-12-08')).toBe(true);
    expect(savedSnapshots.has('2026-12-09')).toBe(false);
    expect(readAtDates).toEqual(['2026-12-08', '2026-12-09']);
    if (result.success) {
      expect(result.data.dailyTrend).toEqual([
        { date: '2026-12-08', debtors: 1200, payables: 500 },
        { date: '2026-12-09', debtors: 1500, payables: 500 },
      ]);
      expect(result.data.summary.yesterdayDebtors).toBe(1200);
    }
  });

  it('rejects from > to', async () => {
    const useCase = new GetDailyDebtorsPayables({
      reader: {
        async read() {
          return { debtors: [], payables: [] };
        },
        async readSnapshots() {
          return [];
        },
      },
      snapshots: {
        async findByStationDate() {
          return null;
        },
        async save() {},
      },
      snapshotReader: {
        async readAtDate() {
          return { totalDebtors: 0, totalPayables: 0, perParty: { debtors: {}, payables: {} } };
        },
      },
      events: new InProcessEventDispatcher({ store: new InMemoryEventStore() }),
    });
    const res = await useCase.execute(
      { stationId: 'st-1', from: '2026-12-10', to: '2026-12-08' },
      {
        organizationId: 'org-1',
        stationId: 'st-1',
        businessDayId: 'bd-1',
        actorId: 'u',
        correlationId: null,
        clock: new FixedClock(new Date('2026-12-09T12:00:00.000Z')),
        ids: new SequentialIdGenerator('snap'),
      },
    );
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.code).toBe('VALIDATION_ERROR');
    }
  });
});
