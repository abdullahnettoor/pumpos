import { describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import { PgDialect } from 'drizzle-orm/pg-core';
import { reportsRouter } from './reports.js';

/**
 * Worker CPU budget for the Insights part 2 routes (#402): each is ONE
 * aggregate statement whatever the range or the history behind it, scoped to
 * the caller's organization and the station, and mapped to the wire without
 * any per-row work that grows with the data.
 */

const ORG = 'org-1';
const STATION = 'st-1';

function makeFakeDb(row: unknown[], stationSettings?: Record<string, unknown>) {
  const counter = { selects: 0, executes: 0 };
  const statements: unknown[] = [];
  const db = {
    select: () => {
      counter.selects += 1;
      const rows = [{ settings: stationSettings ?? {} }];
      const builder: any = {
        from: () => builder,
        innerJoin: () => builder,
        leftJoin: () => builder,
        where: () => builder,
        orderBy: () => builder,
        limit: () => builder,
        then: (resolve: (v: unknown[]) => void, reject?: (e: unknown) => void) =>
          Promise.resolve(rows).then(resolve, reject),
      };
      return builder;
    },
    execute: async (statement: unknown) => {
      counter.executes += 1;
      statements.push(statement);
      return row;
    },
  };
  return { db, counter, statements };
}

function makeApp(db: unknown, role = 'Owner') {
  const app = new Hono<{ Variables: { db: any; user: any } }>();
  app.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', {
      id: 'user-1',
      email: 'owner@example.com',
      fullName: 'Owner',
      organizationId: ORG,
      role,
      assignedStationIds: [STATION],
    });
    await next();
  });
  app.route('/reports', reportsRouter);
  return app;
}

const ATTENDANTS = [
  {
    attendantId: 'a-1',
    name: 'Ravi',
    shifts: 6,
    shortShifts: 3,
    overShifts: 0,
    netVariance: '-420.50',
  },
  {
    attendantId: 'a-2',
    name: 'Meena',
    shifts: 5,
    shortShifts: 0,
    overShifts: 2,
    netVariance: '75.00',
  },
];
const TANKS = [
  {
    tankId: 't-1',
    tankName: 'Tank 1',
    productCode: 'MS',
    varianceLitres: '-40.000',
    soldLitres: '20000.000',
    dips: 2,
    valueAtCost: '-3600.00',
  },
  {
    tankId: 't-2',
    tankName: 'Tank 2',
    productCode: 'HSD',
    varianceLitres: '0',
    soldLitres: '0',
    dips: 0,
    valueAtCost: '0',
  },
  {
    tankId: 't-3',
    tankName: 'Tank 3',
    productCode: 'HSD',
    varianceLitres: '-5.000',
    soldLitres: '1000.000',
    dips: 1,
    valueAtCost: null,
  },
];
const CREDIT = [
  {
    bounds: {
      to: '2026-03-10',
      from: '2026-03-04',
      previousTo: '2026-03-03',
      previousFrom: '2026-02-25',
    },
    current: { creditGiven: 50000, sales: 400000, closedDays: 5, draftDays: 0 },
    previous: { creditGiven: 40000, closedDays: 5, draftDays: 0 },
    collected: 30000,
    previous_collected: 25000,
    daily_credit: [{ date: '2026-03-04', creditGiven: 50000 }],
    daily_collected: [{ date: '2026-03-10', collected: 30000 }],
    aging_over_time: [
      {
        asOf: '2026-03-04',
        total: 50000,
        bucket0To30: 50000,
        bucket31To60: 0,
        bucket61To90: 0,
        bucket90Plus: 0,
      },
      {
        asOf: '2026-03-10',
        total: 20000,
        bucket0To30: 20000,
        bucket31To60: 0,
        bucket61To90: 0,
        bucket90Plus: 0,
      },
    ],
  },
];

const MARGIN = [
  {
    bounds: {
      to: '2026-03-10',
      from: '2026-03-04',
      previousTo: '2026-03-03',
      previousFrom: '2026-02-25',
    },
    days: [
      { date: '2026-03-04', revenue: 10000, cogs: 8500, grossMargin: 1500, draft: false },
      { date: '2026-03-05', revenue: 20000, cogs: 17000, grossMargin: 3000, draft: false },
      { date: '2026-03-06', revenue: 15000, cogs: 12000, grossMargin: 3000, draft: false },
    ],
    previous_days: [
      { date: '2026-02-25', revenue: 10000, cogs: 9000, grossMargin: 1000, draft: false },
      { date: '2026-02-26', revenue: 10000, cogs: 8000, grossMargin: 2000, draft: false },
      { date: '2026-02-27', revenue: 10000, cogs: 8000, grossMargin: 2000, draft: false },
    ],
    previous: { revenue: 30000, cogs: 25000, grossMargin: 5000, closedDays: 3, draftDays: 0 },
    by_product: [
      {
        productId: 'p-ms',
        productCode: 'MS',
        name: 'Petrol',
        kind: 'fuel',
        category: 'FUEL',
        revenue: 45000,
        cogs: 37500,
        grossMargin: 7500,
        previousGrossMargin: 5000,
      },
    ],
  },
];

const EXPENSES = [
  {
    bounds: {
      to: '2026-03-10',
      from: '2026-03-04',
      previousTo: '2026-03-03',
      previousFrom: '2026-02-25',
    },
    current: { sales: 100000, closedDays: 5, draftDays: 0 },
    previous: { sales: 80000, closedDays: 5, draftDays: 0 },
    daily: [{ date: '2026-03-04', total: 3000, byCategory: { 'cat-gen': 2000, 'cat-tea': 1000 } }],
    previous_daily: [{ date: '2026-02-25', total: 2000 }],
    by_category: [
      {
        categoryId: 'cat-gen',
        categoryName: 'Generator Diesel',
        kind: 'DIRECT',
        total: 2000,
        previousTotal: 1500,
      },
      {
        categoryId: 'cat-tea',
        categoryName: 'Staff Tea & Snacks',
        kind: 'INDIRECT',
        total: 1000,
        previousTotal: 500,
      },
    ],
  },
];

const ROUTES = [
  { name: 'attendant-variance', rows: ATTENDANTS },
  { name: 'stock-loss', rows: TANKS },
  { name: 'credit-health', rows: CREDIT },
  { name: 'margin', rows: MARGIN },
  { name: 'expenses', rows: EXPENSES },
] as const;

describe.each(ROUTES)('GET /reports/insights/$name', ({ name, rows }) => {
  const url = (days: number | string) =>
    `/reports/insights/${name}?stationId=${STATION}&days=${days}`;

  it('reads with ONE statement, the same for 7 and 90 days', async () => {
    const counts: number[] = [];
    for (const days of [7, 90]) {
      const { db, counter } = makeFakeDb(rows as unknown[]);
      const res = await makeApp(db).request(url(days));
      expect(res.status).toBe(200);
      counts.push(counter.executes);
    }
    expect(counts).toEqual([1, 1]);
  });

  it('scopes the statement to the caller organization, the station and the range length', async () => {
    const { db, statements } = makeFakeDb(rows as unknown[]);
    await makeApp(db).request(url(30));
    const { params } = new PgDialect().sqlToQuery(statements[0] as any);
    expect(params).toContain(ORG);
    expect(params).toContain(STATION);
    expect(params).toContain(30);
  });

  it('refuses a range length the tab does not offer, before reading', async () => {
    const { db, counter } = makeFakeDb(rows as unknown[]);
    for (const days of ['10', '', 'abc']) {
      expect((await makeApp(db).request(url(days))).status).toBe(400);
    }
    expect(counter.executes).toBe(0);
  });

  it('refuses a missing stationId and a foreign station', async () => {
    const { db, counter } = makeFakeDb(rows as unknown[]);
    expect((await makeApp(db).request(`/reports/insights/${name}?days=7`)).status).toBe(400);
    expect(
      (await makeApp(db, 'Manager').request(`/reports/insights/${name}?stationId=st-9&days=7`))
        .status,
    ).toBe(403);
    expect(counter.executes).toBe(0);
  });
});

describe('GET /reports/insights/attendant-variance', () => {
  const url = `/reports/insights/attendant-variance?stationId=${STATION}&days=30`;

  it('maps the aggregate rows to the wire, the most short first', async () => {
    const { db } = makeFakeDb(ATTENDANTS);
    const body = (await (await makeApp(db).request(url)).json()) as any;
    expect(body.success).toBe(true);
    expect(body.data).toEqual([
      {
        attendantId: 'a-1',
        name: 'Ravi',
        shifts: 6,
        shortShifts: 3,
        overShifts: 0,
        netVariance: -420.5,
      },
      {
        attendantId: 'a-2',
        name: 'Meena',
        shifts: 5,
        shortShifts: 0,
        overShifts: 2,
        netVariance: 75,
      },
    ]);
  });

  it('reads sealed Shift Summaries of closed Shifts only', async () => {
    const { db, statements } = makeFakeDb(ATTENDANTS);
    await makeApp(db).request(url);
    const { sql: text } = new PgDialect().sqlToQuery(statements[0] as any);
    expect(text).toContain('shift_summaries');
    expect(text).toContain('jsonb_to_recordset');
    expect(text).toContain("bd.status = 'CLOSED'");
    expect(text).toContain('LIMIT');
  });

  it('refuses a Role that may not see the Attendant Handover Report', async () => {
    for (const role of ['Staff', 'Attendant']) {
      const { db, counter } = makeFakeDb(ATTENDANTS);
      const res = await makeApp(db, role).request(url);
      expect(res.status).toBe(403);
      expect(((await res.json()) as any).error.code).toBe('FORBIDDEN');
      expect(counter.executes).toBe(0);
    }
  });
});

describe('GET /reports/insights/stock-loss', () => {
  const url = `/reports/insights/stock-loss?stationId=${STATION}&days=7`;

  it('uses the requested Station limit in the returned judgment', async () => {
    const { db } = makeFakeDb(TANKS, { stock_variance_tolerance_pct: 0.1 });
    const response = await makeApp(db).request(url);
    const body = (await response.json()) as any;
    expect(response.status).toBe(200);
    expect(body.data.find((row: any) => row.tankId === 't-3')).toMatchObject({
      tolerancePct: 0.1,
      withinTolerance: false,
    });
  });

  it('maps the tank rows to litres, share of sold, rupees at cost and the tolerance flag', async () => {
    const { db } = makeFakeDb(TANKS);
    const body = (await (await makeApp(db).request(url)).json()) as any;
    expect(body.data).toEqual([
      {
        tankId: 't-1',
        tankName: 'Tank 1',
        productCode: 'MS',
        varianceLitres: -40,
        soldLitres: 20000,
        pctOfSold: -0.2,
        dips: 2,
        valueAtCost: -3600,
        tolerancePct: 0.5,
        withinTolerance: true,
      },
      {
        tankId: 't-3',
        tankName: 'Tank 3',
        productCode: 'HSD',
        varianceLitres: -5,
        soldLitres: 1000,
        pctOfSold: -0.5,
        dips: 1,
        // The snapshot froze no cost: unvalued, not zero rupees.
        valueAtCost: null,
        tolerancePct: 0.5,
        withinTolerance: true,
      },
      {
        tankId: 't-2',
        tankName: 'Tank 2',
        productCode: 'HSD',
        varianceLitres: 0,
        soldLitres: 0,
        pctOfSold: null,
        dips: 0,
        valueAtCost: 0,
        tolerancePct: 0.5,
        withinTolerance: true,
      },
    ]);
  });

  it('reads dips and sales from sealed DSSR snapshots only, never live stock_variances or cost', async () => {
    const { db, statements } = makeFakeDb(TANKS);
    await makeApp(db).request(url);
    const { sql: text } = new PgDialect().sqlToQuery(statements[0] as any);
    expect(text).not.toContain('stock_variances');
    expect(text).not.toContain('cost_basis');
    expect(text).toContain("'fuelStockVariance'");
    expect(text).toContain('dssr_snapshots');
    expect(text).toContain("bd.status = 'CLOSED'");
    // The DSSR counts a dip taken while a Shift was open, so the block does too.
    expect(text).not.toContain('openShiftAtRecording');
  });

  it('refuses roles that cannot view reports', async () => {
    for (const role of ['Staff', 'Attendant']) {
      const { db, counter } = makeFakeDb(TANKS);
      expect((await makeApp(db, role).request(url)).status).toBe(403);
      expect(counter.executes).toBe(0);
    }
  });
});

describe('GET /reports/insights/credit-health', () => {
  const url = `/reports/insights/credit-health?stationId=${STATION}&days=7`;

  it('maps the summary row to the wire contract', async () => {
    const { db } = makeFakeDb(CREDIT);
    const body = (await (await makeApp(db).request(url)).json()) as any;
    expect(body.data).toEqual({
      range: { from: '2026-03-04', to: '2026-03-10' },
      previousRange: { from: '2026-02-25', to: '2026-03-03' },
      creditGiven: 50000,
      collected: 30000,
      previousCollected: 25000,
      collectedChangePct: 20,
      receivablesChange: 20000,
      creditShareOfSales: 12.5,
      closedDays: 5,
      draftDays: 0,
      previousCreditGiven: 40000,
      creditGivenChangePct: 25,
      trend: [
        { date: '2026-03-04', creditGiven: 50000, collected: 0 },
        { date: '2026-03-05', creditGiven: 0, collected: 0 },
        { date: '2026-03-06', creditGiven: 0, collected: 0 },
        { date: '2026-03-07', creditGiven: 0, collected: 0 },
        { date: '2026-03-08', creditGiven: 0, collected: 0 },
        { date: '2026-03-09', creditGiven: 0, collected: 0 },
        { date: '2026-03-10', creditGiven: 0, collected: 30000 },
      ],
      agingOverTime: [
        {
          asOf: '2026-03-04',
          total: 50000,
          bucket0To30: 50000,
          bucket31To60: 0,
          bucket61To90: 0,
          bucket90Plus: 0,
        },
        {
          asOf: '2026-03-10',
          total: 20000,
          bucket0To30: 20000,
          bucket31To60: 0,
          bucket61To90: 0,
          bucket90Plus: 0,
        },
      ],
    });
  });

  it('places Credit Sales by Business Date and Collections by Entry Date', async () => {
    const { db, statements } = makeFakeDb(CREDIT);
    await makeApp(db).request(url);
    const { sql: text } = new PgDialect().sqlToQuery(statements[0] as any);
    expect(text).toContain("ds.snapshot_data -> 'credit' ->> 'total'");
    expect(text).toContain('c.entry_date BETWEEN');
    expect(text).toContain("bd.status = 'CLOSED'");
    expect(text).toContain('aging_over_time');
    expect(text).toContain('generate_series');
    // Collections are Office Records: never reached through a Business Day or a Shift.
    expect(text).not.toMatch(/collections[^,]*business_day/);
    // Ledger debits & adjustments anchored to Business Days filter CLOSED by default.
    const closedFilterMatches = text.match(/bd\.status = 'CLOSED'/g) ?? [];
    expect(closedFilterMatches.length).toBeGreaterThanOrEqual(4);
    expect(text).toContain('COUNT(*) FILTER (WHERE NOT draft)');
    expect(text).toContain('COUNT(*) FILTER (WHERE draft)');
  });

  it('includes OPEN Business Days in ledger_debits and credit_adjustments when includeDrafts=true', async () => {
    const { db, statements } = makeFakeDb(CREDIT);
    await makeApp(db).request(
      `/reports/insights/credit-health?stationId=${STATION}&from=2026-03-04&to=2026-03-10&includeDrafts=true`,
    );
    const { sql: text } = new PgDialect().sqlToQuery(statements[0] as any);
    const openOrClosedMatches = text.match(/bd\.status IN \('CLOSED', 'OPEN'\)/g) ?? [];
    expect(openOrClosedMatches.length).toBeGreaterThanOrEqual(3);
  });

  it('answers zeros for a station with no closed day', async () => {
    const { db } = makeFakeDb([
      {
        bounds: null,
        current: null,
        previous: null,
        collected: 0,
        previous_collected: 0,
        daily_credit: [],
        daily_collected: [],
        aging_over_time: [],
      },
    ]);
    const body = (await (await makeApp(db).request(url)).json()) as any;
    expect(body.data).toMatchObject({
      range: null,
      previousRange: null,
      creditGiven: 0,
      collected: 0,
      previousCollected: 0,
      collectedChangePct: null,
      receivablesChange: 0,
      creditShareOfSales: null,
      creditGivenChangePct: null,
      trend: [],
      agingOverTime: [],
    });
  });

  it('refuses roles that cannot view reports', async () => {
    for (const role of ['Staff', 'Attendant']) {
      const { db, counter } = makeFakeDb(CREDIT);
      expect((await makeApp(db, role).request(url)).status).toBe(403);
      expect(counter.executes).toBe(0);
    }
  });
});

describe('GET /reports/insights/margin', () => {
  const url = `/reports/insights/margin?stationId=${STATION}&days=7`;

  it('returns 200 for Owner and 403 for Manager, Accountant, Staff and Attendant', async () => {
    const { db: ownerDb, counter: ownerCounter } = makeFakeDb(MARGIN);
    const ownerRes = await makeApp(ownerDb, 'Owner').request(url);
    expect(ownerRes.status).toBe(200);
    expect(ownerCounter.executes).toBe(1);

    for (const role of ['Manager', 'Accountant', 'Staff', 'Attendant']) {
      const { db, counter } = makeFakeDb(MARGIN);
      const res = await makeApp(db, role).request(url);
      expect(res.status).toBe(403);
      expect(((await res.json()) as any).error.code).toBe('FORBIDDEN');
      expect(counter.executes).toBe(0);
    }
  });

  it('reads pnl.byProduct from sealed DSSR snapshots and maps the contract', async () => {
    const { db, statements } = makeFakeDb(MARGIN);
    const body = (await (await makeApp(db, 'Owner').request(url)).json()) as any;
    const { sql: text } = new PgDialect().sqlToQuery(statements[0] as any);
    expect(text).toContain("ds.snapshot_data -> 'pnl' -> 'byProduct'");
    expect(text).toContain('dssr_snapshots');
    expect(text).toContain("bd.status = 'CLOSED'");
    expect(body.data).toMatchObject({
      range: { from: '2026-03-04', to: '2026-03-10' },
      previousRange: { from: '2026-02-25', to: '2026-03-03' },
      totalRevenue: 45000,
      totalCogs: 37500,
      grossMargin: 7500,
      marginPct: 16.7,
      previousGrossMargin: 5000,
      previousMarginPct: 16.7,
      marginPctDelta: 0,
      marginChangePct: 50,
    });
    expect(body.data.byProduct).toHaveLength(1);
    expect(body.data.trend).toHaveLength(7);
    expect(body.data.previousTrend).toHaveLength(7);
  });
});

describe('GET /reports/insights/expenses', () => {
  const url = `/reports/insights/expenses?stationId=${STATION}&days=7`;

  it('filters voided expenses by entry_date and joins closed-day sales for expense ratio', async () => {
    const { db, statements } = makeFakeDb(EXPENSES);
    const body = (await (await makeApp(db, 'Accountant').request(url)).json()) as any;
    const { sql: text } = new PgDialect().sqlToQuery(statements[0] as any);
    expect(text).toContain("e.status <> 'VOIDED'");
    expect(text).toContain('e.entry_date BETWEEN');
    expect(text).toContain('expense_categories');
    expect(text).toContain("bd.status = 'CLOSED'");
    expect(body.data).toMatchObject({
      totalExpenses: 3000,
      previousTotalExpenses: 2000,
      changePct: 50,
      totalSales: 100000,
      previousTotalSales: 80000,
      expenseRatio: 3,
      previousExpenseRatio: 2.5,
      expenseRatioDelta: 0.5,
      draftDays: 0,
    });
    expect(text).toContain('COUNT(*) FILTER (WHERE draft)');
    expect(body.data.byCategory).toHaveLength(2);
    expect(body.data.trend).toHaveLength(7);
    expect(body.data.previousTrend).toHaveLength(7);
  });

  it('refuses roles that cannot view reports', async () => {
    for (const role of ['Staff', 'Attendant']) {
      const { db, counter } = makeFakeDb(EXPENSES);
      expect((await makeApp(db, role).request(url)).status).toBe(403);
      expect(counter.executes).toBe(0);
    }
  });
});

describe.each([
  { name: 'attendant-variance', rows: ATTENDANTS },
  { name: 'stock-loss', rows: TANKS },
  { name: 'credit-health', rows: CREDIT },
  { name: 'margin', rows: MARGIN },
  { name: 'expenses', rows: EXPENSES },
] as const)('GET /reports/insights/$name with from/to', ({ name, rows }) => {
  it('reads with ONE statement for both a 7-day and a 365-day from/to range', async () => {
    const counts: number[] = [];
    for (const qs of [
      `stationId=${STATION}&from=2026-03-04&to=2026-03-10`,
      `stationId=${STATION}&from=2025-03-11&to=2026-03-10`,
    ]) {
      const { db, counter } = makeFakeDb(rows as unknown[]);
      const res = await makeApp(db).request(`/reports/insights/${name}?${qs}`);
      expect(res.status).toBe(200);
      counts.push(counter.executes);
    }
    expect(counts).toEqual([1, 1]);
  });

  it('passes from/to and includeDrafts into the SQL statement', async () => {
    const { db, statements } = makeFakeDb(rows as unknown[]);
    const res = await makeApp(db).request(
      `/reports/insights/${name}?stationId=${STATION}&from=2026-03-04&to=2026-03-10&includeDrafts=true`,
    );
    expect(res.status).toBe(200);
    const { sql: text, params } = new PgDialect().sqlToQuery(statements[0] as any);
    expect(params).toContain('2026-03-04');
    expect(params).toContain('2026-03-10');
    expect(text).toContain("bd.status IN ('CLOSED', 'OPEN')");
  });

  it('refuses invalid from/to ranges before executing SQL', async () => {
    const { db, counter } = makeFakeDb(rows as unknown[]);
    for (const qs of [
      `stationId=${STATION}&from=2026-03-10&to=2026-03-01`,
      `stationId=${STATION}&from=2026-03-01`,
      `stationId=${STATION}&from=2025-01-01&to=2026-01-02`,
    ]) {
      expect((await makeApp(db).request(`/reports/insights/${name}?${qs}`)).status).toBe(400);
    }
    expect(counter.executes).toBe(0);
  });
});
