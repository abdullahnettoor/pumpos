import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { Hono } from 'hono';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { schema, type DbClient } from '@pump/db';
import { transactionsRouter } from '../../../routes/transactions.js';
import { financeRouter } from '../../../routes/finance.js';
import type { AuthenticatedPrincipal } from '../../authenticated-principal.js';
import {
  DrizzleCustomerRepository,
  DrizzleSupplierRepository,
  DrizzleVehicleRepository,
} from '../crm-repositories.js';
import {
  DrizzleFinancialAccountRepository,
  DrizzleLedgerEntryRepository,
} from '../finance-account-repositories.js';
import {
  DrizzleExpenseRepository,
  DrizzleIncomeRepository,
  DrizzleIncomeCategoryRepository,
  DrizzleExpenseHeadRepository,
  DrizzleIncomeHeadRepository,
} from '../finance-repositories.js';

// Same shipped-migration harness as #716. No RLS crutch: exercise the API's
// privileged database connection and prove the adapters themselves scope SQL.
const CONNECTION = process.env.TEST_DATABASE_URL;
const TEST_SCHEMA = 'crm_finance_tenancy_it';
const ORG = '00000000-0000-4000-8000-00000000f101';
const FOREIGN = '00000000-0000-4000-8000-00000000f102';
const OWN_STATION = '00000000-0000-4000-8000-00000000f103';
const FOREIGN_STATION = '00000000-0000-4000-8000-00000000f104';
const FOREIGN_STATION_2 = '00000000-0000-4000-8000-00000000f105';
const ACTOR = '00000000-0000-4000-8000-00000000f106';
const CUSTOMER = '00000000-0000-4000-8000-00000000f107';
const SUPPLIER = '00000000-0000-4000-8000-00000000f108';
const VEHICLE = '00000000-0000-4000-8000-00000000f109';
const ACCOUNT = '00000000-0000-4000-8000-00000000f110';
const LEDGER_ENTRY = '00000000-0000-4000-8000-00000000f111';
const EXPENSE_HEAD = '00000000-0000-4000-8000-00000000f112';
const INCOME_HEAD = '00000000-0000-4000-8000-00000000f113';
const EXPENSE = '00000000-0000-4000-8000-00000000f114';
const INCOME = '00000000-0000-4000-8000-00000000f115';

const affectedRoutes = [
  ['PUT', `/transactions/customers/${CUSTOMER}`, { name: 'changed' }],
  ['DELETE', `/transactions/customers/${CUSTOMER}`, {}],
  ['GET', `/transactions/customers/${CUSTOMER}/ledger`, {}],
  ['GET', `/transactions/customers/${CUSTOMER}/vehicles`, {}],
  ['PUT', `/transactions/suppliers/${SUPPLIER}`, { name: 'changed' }],
  ['DELETE', `/transactions/suppliers/${SUPPLIER}`, {}],
  ['GET', `/transactions/suppliers/${SUPPLIER}/ledger`, {}],
  ['PUT', `/transactions/vehicles/${VEHICLE}`, { vehicleType: 'Bus' }],
  ['DELETE', `/transactions/vehicles/${VEHICLE}`, {}],
  ['PUT', `/transactions/expense-categories/${EXPENSE_HEAD}`, { name: 'changed' }],
  ['PUT', `/transactions/income-categories/${INCOME_HEAD}`, { name: 'changed' }],
  ['POST', `/transactions/expenses/${EXPENSE}/void`, { reason: 'cross-org' }],
  ['POST', `/transactions/income/${INCOME}/void`, { reason: 'cross-org' }],
  ['PUT', `/finance/accounts/${ACCOUNT}`, { name: 'changed' }],
  ['PUT', `/finance/accounts/${ACCOUNT}/opening`, { openingBalance: 999 }],
] as const;

describe.skipIf(!CONNECTION)('CRM and finance repository tenancy (#718), real Postgres', () => {
  const clients: postgres.Sql[] = [];
  let db: DbClient;
  let probe: postgres.Sql;

  const connect = () => {
    const client = postgres(CONNECTION!, {
      max: 1,
      onnotice: () => {},
      connection: { search_path: TEST_SCHEMA },
    });
    clients.push(client);
    return client;
  };

  beforeAll(async () => {
    const bootstrap = postgres(CONNECTION!, { max: 1, onnotice: () => {} });
    try {
      await bootstrap.unsafe('select pg_advisory_lock(872635)');
      await bootstrap.unsafe(`
        do $$ begin
          if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
          if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
        end $$;
        drop schema if exists ${TEST_SCHEMA} cascade; create schema ${TEST_SCHEMA};
      `);
      const dir = path.resolve(__dirname, '../../../../../../supabase/migrations');
      const migrations = readdirSync(dir)
        .filter((f) => f.endsWith('.sql'))
        .sort()
        .map((f) => readFileSync(path.join(dir, f), 'utf8'))
        .join('\n')
        .replace(/(?:"public"|public)\./g, `"${TEST_SCHEMA}".`)
        .replace(
          /create trigger on_auth_user_created/gi,
          'create or replace trigger on_auth_user_created',
        );
      await bootstrap.unsafe(`set search_path to ${TEST_SCHEMA};` + migrations);
      await bootstrap.unsafe('select pg_advisory_unlock(872635)');
    } finally {
      await bootstrap.end();
    }

    const conn = connect();
    db = drizzle(conn, { schema }) as unknown as DbClient;
    probe = connect();

    await db.insert(schema.organizations).values([
      { id: ORG, name: 'Caller Org', subscriptionStatus: 'ACTIVE' },
      { id: FOREIGN, name: 'Foreign Org', subscriptionStatus: 'ACTIVE' },
    ]);
    await db.insert(schema.users).values({
      id: ACTOR,
      organizationId: ORG,
      fullName: 'Owner',
      role: 'Owner',
    });
    await db.insert(schema.stations).values([
      { id: OWN_STATION, organizationId: ORG, name: 'Caller Station', code: 'OWN' },
      { id: FOREIGN_STATION, organizationId: FOREIGN, name: 'Foreign Station', code: 'FOR1' },
      { id: FOREIGN_STATION_2, organizationId: FOREIGN, name: 'Foreign Station 2', code: 'FOR2' },
    ]);
    await db.insert(schema.customers).values({
      id: CUSTOMER,
      organizationId: FOREIGN,
      stationId: FOREIGN_STATION,
      customerType: 'Credit',
      name: 'Foreign Customer',
      phone: '9999999999',
    });
    await db.insert(schema.suppliers).values({
      id: SUPPLIER,
      organizationId: FOREIGN,
      stationId: FOREIGN_STATION,
      name: 'Foreign Supplier',
      phone: '8888888888',
    });
    await db.insert(schema.customerVehicles).values({
      id: VEHICLE,
      organizationId: FOREIGN,
      customerId: CUSTOMER,
      registrationNumber: 'KL01AB1234',
      vehicleType: 'Truck',
    });
    await db.insert(schema.financialAccounts).values({
      id: ACCOUNT,
      organizationId: FOREIGN,
      stationId: FOREIGN_STATION,
      accountType: 'CASH_IN_HAND',
      name: 'Foreign Cash',
      openingBalance: '5000',
      openingDate: '2026-10-01',
    });
    await db.insert(schema.ledgerEntries).values({
      id: LEDGER_ENTRY,
      organizationId: FOREIGN,
      stationId: FOREIGN_STATION,
      accountId: ACCOUNT,
      direction: 'in',
      amount: '5000',
      entryDate: '2026-10-01',
      sourceType: 'OPENING',
      sourceId: ACCOUNT,
      notes: 'Opening balance',
    });
    await db.insert(schema.expenseCategories).values({
      id: EXPENSE_HEAD,
      organizationId: FOREIGN,
      name: 'Foreign Utilities',
      nature: 'INDIRECT',
      kind: 'INDIRECT',
      isSystem: false,
    });
    await db.insert(schema.incomeCategories).values({
      id: INCOME_HEAD,
      organizationId: FOREIGN,
      name: 'Foreign Rental',
      nature: 'INDIRECT',
      kind: 'INDIRECT',
      isSystem: false,
      isActive: true,
    });
    await db.insert(schema.expenses).values({
      id: EXPENSE,
      documentNumber: 'EXP-718',
      organizationId: FOREIGN,
      stationId: FOREIGN_STATION,
      entryDate: '2026-10-09',
      categoryId: EXPENSE_HEAD,
      amount: '250',
      fundingAccountId: ACCOUNT,
      affectsDrawer: false,
      description: 'Foreign expense',
      status: 'ACTIVE',
    });
    await db.insert(schema.otherIncome).values({
      id: INCOME,
      documentNumber: 'INC-718',
      organizationId: FOREIGN,
      stationId: FOREIGN_STATION,
      entryDate: '2026-10-09',
      categoryId: INCOME_HEAD,
      amount: '750',
      fundingAccountId: ACCOUNT,
      affectsDrawer: false,
      payer: 'Foreign payer',
      description: 'Foreign income',
      status: 'ACTIVE',
      taxableAmount: '750',
    });
  }, 60_000);

  afterAll(async () => {
    if (probe) {
      await probe.unsafe('select pg_advisory_lock(872635)');
      await probe.unsafe(`drop schema if exists ${TEST_SCHEMA} cascade`);
      await probe.unsafe('select pg_advisory_unlock(872635)');
    }
    await Promise.all(clients.map((c) => c.end()));
  });

  const principal: AuthenticatedPrincipal = {
    id: ACTOR,
    organizationId: ORG,
    role: 'Owner',
    fullName: 'Owner',
    email: 'owner@example.com',
    assignedStationIds: [],
  };

  function app(user: AuthenticatedPrincipal = principal) {
    const server = new Hono<{ Variables: { db: DbClient; user: AuthenticatedPrincipal } }>();
    server.use('*', async (c, next) => {
      c.set('db', db);
      c.set('user', user);
      await next();
    });
    server.route('/transactions', transactionsRouter);
    server.route('/finance', financeRouter);
    return server;
  }

  const request = (method: string, url: string, body: unknown) =>
    app().request(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
    });

  async function snapshot() {
    const result: Record<string, unknown> = {};
    for (const table of [
      'customers',
      'suppliers',
      'customer_vehicles',
      'financial_accounts',
      'ledger_entries',
      'expense_categories',
      'income_categories',
      'expenses',
      'other_income',
      'events',
    ]) {
      result[table] = await probe.unsafe(`select * from ${table} order by 1`);
    }
    return JSON.parse(JSON.stringify(result));
  }

  it.each(affectedRoutes)(
    '%s %s refuses a foreign row without any write',
    async (method, url, body) => {
      const before = await snapshot();
      const res = await request(method, url, body);
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({
        success: false,
        error: { code: 'NOT_FOUND' },
      });
      expect(await snapshot()).toEqual(before);
    },
  );

  const upsertRepos = () =>
    [
      ['Customer', new DrizzleCustomerRepository(db), CUSTOMER],
      ['Supplier', new DrizzleSupplierRepository(db), SUPPLIER],
      ['Vehicle', new DrizzleVehicleRepository(db), VEHICLE],
      ['FinancialAccount', new DrizzleFinancialAccountRepository(db), ACCOUNT],
      ['Expense', new DrizzleExpenseRepository(db), EXPENSE],
      ['Income', new DrizzleIncomeRepository(db), INCOME],
      ['ExpenseHead', new DrizzleExpenseHeadRepository(db), EXPENSE_HEAD],
      ['IncomeHead', new DrizzleIncomeHeadRepository(db), INCOME_HEAD],
    ] as const;

  const repoNames = [
    'Customer',
    'Supplier',
    'Vehicle',
    'FinancialAccount',
    'Expense',
    'Income',
    'ExpenseHead',
    'IncomeHead',
  ] as const;

  for (let i = 0; i < repoNames.length; i++) {
    const name = repoNames[i]!;
    it(`repository ${name} refuses a foreign findById`, async () => {
      const [, repo, id] = upsertRepos()[i]!;
      expect(await repo.findById(id, ORG)).toBeNull();
      expect((await repo.findById(id, FOREIGN))?.id).toBe(id);
    });

    it(`repository ${name} cannot upsert over another tenant`, async () => {
      const [, repo, id] = upsertRepos()[i]!;
      const row = await repo.findById(id, FOREIGN);
      expect(row?.id).toBe(id);
      const before = await snapshot();
      await repo.save({
        ...row,
        organizationId: ORG,
        name: 'hijacked',
        vehicleType: 'Hijacked',
        description: 'hijacked',
        status: 'VOIDED',
      } as never);
      expect(await snapshot()).toEqual(before);
    });
  }

  it('repository Expense cannot upsert across stations within the same org', async () => {
    const repo = new DrizzleExpenseRepository(db);
    const row = await repo.findById(EXPENSE, FOREIGN);
    expect(row?.id).toBe(EXPENSE);
    const before = await snapshot();
    await repo.save({
      ...row!,
      stationId: FOREIGN_STATION_2,
      description: 'cross-station hijack',
      status: 'VOIDED',
    });
    expect(await snapshot()).toEqual(before);
  });

  it('repository Income cannot upsert across stations within the same org', async () => {
    const repo = new DrizzleIncomeRepository(db);
    const row = await repo.findById(INCOME, FOREIGN);
    expect(row?.id).toBe(INCOME);
    const before = await snapshot();
    await repo.save({
      ...row!,
      stationId: FOREIGN_STATION_2,
      description: 'cross-station hijack',
      status: 'VOIDED',
    });
    expect(await snapshot()).toEqual(before);
  });

  it('repository IncomeCategory refuses a foreign findById', async () => {
    const repo = new DrizzleIncomeCategoryRepository(db);
    expect(await repo.findById(INCOME_HEAD, ORG)).toBeNull();
    expect((await repo.findById(INCOME_HEAD, FOREIGN))?.id).toBe(INCOME_HEAD);
  });

  it('repository Vehicle.listByCustomer refuses a foreign org', async () => {
    const repo = new DrizzleVehicleRepository(db);
    expect(await repo.listByCustomer(CUSTOMER, ORG, false)).toEqual([]);
    const own = await repo.listByCustomer(CUSTOMER, FOREIGN, false);
    expect(own.map((v) => v.id)).toEqual([VEHICLE]);
  });

  it('repository LedgerEntry.deleteByAccountAndSource refuses a foreign org', async () => {
    const repo = new DrizzleLedgerEntryRepository(db);
    const before = await snapshot();
    await repo.deleteByAccountAndSource(ACCOUNT, 'OPENING', ORG);
    expect(await snapshot()).toEqual(before);
  });
});
