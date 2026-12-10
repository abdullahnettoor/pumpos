import { Hono, type Context } from 'hono';
import { DrizzleTenantReferenceReader } from '../infra/repositories/tenant-reference-reader.js';
import {
  DrizzlePurchaseStationLegalReader,
  readInvoiceCustomer,
  readStationLegal,
} from '../infra/transaction-reference-sql.js';
import { z } from 'zod';
import { validateJson, validateParams } from '../utils/validator.js';
import { and, desc, eq, gte, ilike, inArray, lte, ne, sql, type SQL } from 'drizzle-orm';
import { schema, type DbClient } from '@pump/db';
import {
  can,
  DEFAULT_EXPENSE_HEADS,
  DEFAULT_INCOME_HEADS,
  hasOrganizationWideStationAccess,
  categoryKindOf,
  ATTENDANT_PHONE_HANDOVER_CAPABILITY,
  isAttendant,
  isAuthorizedForStation,
  isHandoverSelfScoped,
  redactPurchaseCosts,
  redactSupplierBalances,
  type Role,
} from '@pump/shared';
import {
  CreateCustomer,
  UpdateCustomer,
  SetCustomerOpeningBalance,
  CreateSupplier,
  UpdateSupplier,
  SetSupplierOpeningBalance,
  suppliersAtStation,
  err,
  validationError,
  notFoundError,
  AddVehicle,
  UpdateVehicle,
  CreateHead,
  UpdateHead,
  RecordExpense,
  VoidExpense,
  RecordIncome,
  VoidIncome,
  RecordCollection,
  RecordCreditSale,
  VoidCreditSale,
  RecordOmcCardSale,
  VoidOmcCardSale,
  RecordPurchase,
  RecordSupplierPayment,
  CreateSale,
  RecordStockCount,
  GenerateInvoice,
  RecordMerchandiseHandover,
  GetTankDaysOfCover,
  GetDailyTankDips,
} from '@pump/core';
import { buildContext, createCommandTrace } from '../infra/context.js';
import type { AuthenticatedPrincipal } from '../infra/authenticated-principal.js';
import { loadStationClock, stationExistsInOrg, stationNotFound } from '../infra/station-clock.js';
import { authorizeShiftStation, findShiftStation } from '../infra/shift-station.js';
import { authorizeRowStation, type BusinessDayAnchoredTable } from '../infra/row-station.js';
import { lockStationInventory, runInTransaction } from '../infra/transaction.js';
import { refreshShiftSummaryForShift } from '../infra/shift-summary-projection.js';
import {
  SequenceDocumentNumberGenerator,
  TimestampDocumentNumberGenerator,
} from '../infra/doc-numbers.js';
import {
  DrizzleCustomerRepository,
  DrizzleCustomerLedgerRepository,
  DrizzleCollectionRepository,
  DrizzleSupplierRepository,
  DrizzleVehicleRepository,
} from '../infra/repositories/crm-repositories.js';
import {
  DrizzlePurchaseRepository,
  DrizzlePurchaseItemRepository,
  DrizzleSupplierTransactionRepository,
} from '../infra/repositories/purchasing-repositories.js';
import {
  DrizzleExpenseRepository,
  DrizzleIncomeRepository,
  DrizzleIncomeCategoryRepository,
  DrizzleExpenseHeadRepository,
  DrizzleIncomeHeadRepository,
} from '../infra/repositories/finance-repositories.js';
import {
  DrizzleDailyTankDipsReader,
  DrizzleStockMovementRepository,
  DrizzleStockVarianceRepository,
  DrizzleTankSalesWindowReader,
} from '../infra/repositories/inventory-repositories.js';
import { createDecantationMeasurement } from '../infra/repositories/decantation-repositories.js';
import {
  DrizzleSaleRepository,
  DrizzleMerchandiseHandoverRepository,
} from '../infra/repositories/retail-repositories.js';
import {
  DrizzleInvoiceRepository,
  DrizzleDocumentSequenceRepository,
} from '../infra/repositories/invoicing-repositories.js';
import { DrizzleProductRepository } from '../infra/repositories/product.repo.js';
import { DrizzleTankRepository } from '../infra/repositories/setup-repositories.js';
import { LedgerPostingService } from '../infra/ledger-posting.js';
import {
  DrizzleFinancialAccountRepository,
  DrizzlePaymentTerminalLookup,
} from '../infra/repositories/finance-account-repositories.js';
import { onCustomerLedger } from '../infra/customer-ledger-sql.js';
import { supplierSignedAmount } from '../infra/supplier-ledger-sql.js';
import { sendResult } from '../infra/send-result.js';
import { requireCapabilityGuard } from '../infra/capability-guard.js';
import { writePolicyGuard } from '../infra/write-policy-guard.js';
import {
  DrizzleShiftRepository,
  DrizzleBusinessDayRepository,
  DrizzleShiftWriteGateReader,
} from '../infra/repositories/station-ops-repositories.js';
import {
  DrizzleCustomerLedgerReader,
  DrizzleSupplierLedgerReader,
  parsePartyLedgerRange,
} from '../infra/repositories/party-ledger-readers.js';

type Variables = {
  db: DbClient;
  user: AuthenticatedPrincipal;
};

export const transactionsRouter = new Hono<{ Variables: Variables }>();

const docNumbers = new TimestampDocumentNumberGenerator();

/**
 * Tenant guard for business-day-anchored rows (expenses / income): the row's
 * business day must belong to the caller's organization before it can be
 * mutated. Repository ports look records up by id alone, so scope here.
 */
/**
 * The station's own GST state (supplier side of place-of-supply). Resolves from
 * an explicit stationId, else via the shift the entry is anchored to.
 */
async function loadStationStateCode(
  db: DbClient,
  organizationId: string,
  stationId?: string | null,
  shiftId?: string | null,
): Promise<string | null> {
  // One home for "which station does this shift belong to", shared with the
  // station guard below — the two must never disagree about the answer.
  const sid = stationId ?? (shiftId ? await findShiftStation(db, organizationId, shiftId) : null);
  if (!sid) return null;
  const [row] = await db
    .select({ settings: schema.stations.settings })
    .from(schema.stations)
    .where(and(eq(schema.stations.id, sid), eq(schema.stations.organizationId, organizationId)))
    .limit(1);
  const legal = (row?.settings as any)?.legal || {};
  return typeof legal.stateCode === 'string' && legal.stateCode.trim()
    ? legal.stateCode.trim()
    : null;
}

/**
 * Station guard for a Shift-anchored write, and the station its context must
 * carry (#243).
 *
 * Deliberately one call returning both halves. When they were two steps, one
 * route (`/supplier-payments`) got the refusal but kept `body?.stationId` in
 * its context, so the core's defence-in-depth clause still no-opped there.
 * Returning the station the caller must use makes that impossible to forget.
 */
async function guardShiftStation(
  c: Context<{ Variables: Variables }>,
  body: { shiftId?: string | null; stationId?: string | null },
): Promise<{ ok: true; stationId: string | undefined } | { ok: false; response: Response }> {
  const user = c.var.user;
  const decision = await authorizeShiftStation(
    c.var.db,
    user,
    body?.shiftId,
    body?.stationId ?? null,
  );
  if (decision.authorized) {
    return { ok: true, stationId: decision.stationId ?? body?.stationId ?? undefined };
  }
  return {
    ok: false,
    response:
      decision.reason === 'FORBIDDEN'
        ? c.json(
            { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
            403,
          )
        : c.json(
            {
              success: false,
              error: {
                code: 'VALIDATION_ERROR',
                message: 'stationId does not match the station of the shift',
              },
            },
            400,
          ),
  };
}

/**
 * Station guard for a mutation that names only a row id, and the station its
 * context must carry (#247).
 *
 * Replaces the old organization-only `belongsToOrg`: same organization but the
 * wrong station still lets a Manager change another station's Business Day.
 * Shaped like `guardShiftStation` above — one call returning both the refusal
 * and the station to anchor to, so a route cannot take one and miss the other.
 */
async function guardRowStation(
  c: Context<{ Variables: Variables }>,
  table: BusinessDayAnchoredTable,
  id: string,
  notFoundMessage: string,
): Promise<{ ok: true; stationId: string } | { ok: false; response: Response }> {
  const decision = await authorizeRowStation(c.var.db, c.var.user, table, id);
  if (decision.authorized) return { ok: true, stationId: decision.stationId };
  return {
    ok: false,
    response:
      decision.reason === 'FORBIDDEN'
        ? c.json(
            { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
            403,
          )
        : c.json({ success: false, error: { code: 'NOT_FOUND', message: notFoundMessage } }, 404),
  };
}

/**
 * Station guard + clock for an Office Record write (ADR 0005). Office records
 * name their station directly — there is no Shift to derive it from — so the
 * station is required, must belong to the organization, and must be one the
 * caller may act on.
 */
async function guardOfficeStation(
  c: Context<{ Variables: Variables }>,
  body: { stationId?: string | null },
): Promise<
  | {
      ok: true;
      stationId: string;
      clock: NonNullable<Awaited<ReturnType<typeof loadStationClock>>>;
    }
  | { ok: false; response: Response }
> {
  const user = c.var.user;
  const stationId = body?.stationId;
  if (!stationId) {
    return {
      ok: false,
      response: c.json(
        { success: false, error: { code: 'VALIDATION_ERROR', message: 'stationId is required' } },
        400,
      ),
    };
  }
  if (!isAuthorizedForStation(user, { organizationId: user.organizationId, stationId })) {
    return {
      ok: false,
      response: c.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
        403,
      ),
    };
  }
  const clock = await loadStationClock(c.var.db, user.organizationId, stationId);
  if (!clock) return { ok: false, response: stationNotFound(c) };
  return { ok: true, stationId, clock };
}

const forbiddenInsufficient = (c: Context) =>
  c.json(
    { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
    403,
  );

// ====================================================
// MASTER DATA — Suppliers
// ====================================================

/**
 * The Station a supplier read is scoped to (#575) must be one of the caller's
 * Organization and one the caller may access. Resolved under
 * `organization_id` FIRST: `isAuthorizedForStation` waves Owners through
 * without looking at the station, so it alone would let another
 * Organization's Station id through (#235). Null when the read may go ahead.
 */
async function refuseSupplierStation(
  c: Context<{ Variables: Variables }>,
  stationId: string,
): Promise<Response | null> {
  const user = c.var.user;
  if (!(await stationExistsInOrg(c.var.db, user.organizationId, stationId))) {
    return stationNotFound(c);
  }
  if (!isAuthorizedForStation(user, { organizationId: user.organizationId, stationId })) {
    return c.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
      403,
    );
  }
  return null;
}

/**
 * GET /transactions/suppliers?activeOnly=&stationId=
 *
 * The supplier list with each supplier's `currentBalance` (Σ purchases − Σ
 * payments). With a `stationId` (the Suppliers page, Reports, the mobile Money
 * tab) it is that Station's list (#575): its own and shared suppliers, plus any
 * it has ledger entries with (`suppliersAtStation`), each balanced on the
 * Station's own ledger only, as `/reports/payables` is. Without one it is the
 * Organization's list and balances, for pickers and older clients.
 */
transactionsRouter.get('/suppliers', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const activeOnly = c.req.query('activeOnly') !== 'false';
  const stationId = c.req.query('stationId') || undefined;
  if (stationId) {
    const refused = await refuseSupplierStation(c, stationId);
    if (refused) return refused;
  }

  // Aggregated in SQL (one row per supplier) + run alongside the list query.
  const balanceScope = [eq(schema.supplierTransactions.organizationId, user.organizationId)];
  if (stationId) balanceScope.push(eq(schema.supplierTransactions.stationId, stationId));
  const [list, balanceRows] = await Promise.all([
    new DrizzleSupplierRepository(db).listByOrganization(user.organizationId, activeOnly),
    db
      .select({
        supplierId: schema.supplierTransactions.supplierId,
        balance: sql<string>`COALESCE(SUM(${supplierSignedAmount('supplier_transactions')}), 0)`,
      })
      .from(schema.supplierTransactions)
      .where(and(...balanceScope))
      .groupBy(schema.supplierTransactions.supplierId),
  ]);

  const balances = new Map<string, number>();
  for (const r of balanceRows) balances.set(r.supplierId, Number(r.balance));
  const shown = stationId ? suppliersAtStation(list, stationId, new Set(balances.keys())) : list;
  return c.json({
    success: true,
    data: redactSupplierBalances(
      shown.map((s) => ({ ...s, currentBalance: balances.get(s.id) ?? 0 })),
      user,
    ),
  });
});

transactionsRouter.post(
  '/suppliers',
  writePolicyGuard('POST /transactions/suppliers'),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'suppliers.manage')) {
      return c.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        403,
      );
    }
    const body = await c.req.json().catch(() => ({}));
    const openingDue = Number(body?.openingDue ?? 0);
    const openingStationId: string | undefined =
      body?.openingStationId ?? body?.stationId ?? undefined;
    // The record itself is anchored to body.stationId even when there is no
    // opening balance, so any caller-supplied station must resolve inside the
    // organization (#235), not just the opening-balance one.
    for (const stationId of new Set([body?.stationId, openingStationId])) {
      if (stationId == null) continue;
      if (!stationId || !(await stationExistsInOrg(c.var.db, user.organizationId, stationId)))
        return stationNotFound(c);
    }
    const clock = await loadStationClock(
      c.var.db,
      user.organizationId,
      openingDue > 0 ? openingStationId : undefined,
    );
    if (!clock) return stationNotFound(c);
    const result = await runInTransaction(c.var.db, async (tx, events) => {
      const trace = createCommandTrace();
      const created = await new CreateSupplier({
        repository: new DrizzleSupplierRepository(tx),
        events,
      }).execute(
        body,
        buildContext(user, { correlationId: trace.correlationId, groupingRole: 'primary' }),
      );
      if (!created.success || !(openingDue > 0)) return created;
      if (!openingStationId)
        return err(validationError('A station is required to record an opening balance.'));
      const ob = await new SetSupplierOpeningBalance({
        supplierTxns: new DrizzleSupplierTransactionRepository(tx),
        suppliers: new DrizzleSupplierRepository(tx),
        businessDays: new DrizzleBusinessDayRepository(tx),
        events,
      }).execute(
        {
          supplierId: created.data.id,
          amount: openingDue,
          stationId: openingStationId,
          asOfDate: body?.openingAsOf,
        },
        buildContext(user, {
          stationId: openingStationId,
          correlationId: trace.correlationId,
          groupingRole: 'related',
          ...clock,
        }),
      );
      return ob.success ? created : ob;
    });
    return sendResult(c, result);
  },
);

transactionsRouter.put(
  '/suppliers/:id',
  writePolicyGuard('PUT /transactions/suppliers/:id'),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'suppliers.manage')) {
      return c.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        403,
      );
    }
    const body = await c.req.json().catch(() => ({}));
    const result = await runInTransaction(c.var.db, (tx, events) =>
      new UpdateSupplier({ repository: new DrizzleSupplierRepository(tx), events }).execute(
        { ...body, id: c.req.param('id') },
        buildContext(user),
      ),
    );
    return sendResult(c, result);
  },
);

transactionsRouter.delete(
  '/suppliers/:id',
  writePolicyGuard('DELETE /transactions/suppliers/:id'),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'suppliers.archive')) {
      return c.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        403,
      );
    }
    const result = await runInTransaction(c.var.db, (tx, events) =>
      new UpdateSupplier({ repository: new DrizzleSupplierRepository(tx), events }).execute(
        { id: c.req.param('id'), isActive: false },
        buildContext(user),
      ),
    );
    return sendResult(c, result);
  },
);

/**
 * GET /transactions/suppliers/:id/ledger?stationId=&from=&to=
 *
 * A supplier's statement. With a `stationId` only that Station's ledger with
 * the supplier is read (#575): its opening balance, purchases, payments and
 * adjustments, never another Station's. With `from`/`to` it is the ranged
 * statement; without, the legacy all-time rows.
 */
transactionsRouter.get('/suppliers/:id/ledger', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  if (!can(user, 'purchases.viewCosts')) {
    return c.json(
      {
        success: false,
        error: { code: 'FORBIDDEN', message: 'Insufficient permissions to view purchase costs' },
      },
      403,
    );
  }
  const supplierId = c.req.param('id');
  const stationId = c.req.query('stationId') || undefined;
  if (stationId) {
    const refused = await refuseSupplierStation(c, stationId);
    if (refused) return refused;
  }
  const supplier = await new DrizzleSupplierRepository(db).findById(supplierId);
  if (!supplier || supplier.organizationId !== user.organizationId) {
    return c.json(
      { success: false, error: { code: 'NOT_FOUND', message: 'Supplier not found' } },
      404,
    );
  }
  const from = c.req.query('from');
  const to = c.req.query('to');
  const parsedRange = parsePartyLedgerRange(from, to);
  if (parsedRange && 'error' in parsedRange) {
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: parsedRange.error } },
      400,
    );
  }
  if (parsedRange) {
    const statement = await new DrizzleSupplierLedgerReader(db).statement(
      user.organizationId,
      supplierId,
      parsedRange.range,
      stationId,
    );
    return c.json({
      success: true,
      data: {
        periodOpeningBalance: statement.periodOpeningBalance,
        closingBalance: statement.closingBalance,
        hasEarlier: statement.hasEarlier,
        entries: statement.entries,
      },
    });
  }

  // Keep the legacy all-time response shape for desktop and older mobile clients.
  const list = await db
    .select({
      id: schema.supplierTransactions.id,
      documentNumber: schema.supplierTransactions.documentNumber,
      transactionType: schema.supplierTransactions.transactionType,
      amount: schema.supplierTransactions.amount,
      fundingAccountId: schema.supplierTransactions.fundingAccountId,
      accountName: schema.financialAccounts.name,
      notes: schema.supplierTransactions.notes,
      createdAt: schema.supplierTransactions.createdAt,
      // The ledger date: Entry Date for a payment, Business Date for a payable.
      businessDate: schema.supplierTransactions.entryDate,
    })
    .from(schema.supplierTransactions)
    .leftJoin(
      schema.financialAccounts,
      eq(schema.financialAccounts.id, schema.supplierTransactions.fundingAccountId),
    )
    .where(
      and(
        eq(schema.supplierTransactions.supplierId, supplierId),
        eq(schema.supplierTransactions.organizationId, user.organizationId),
        stationId ? eq(schema.supplierTransactions.stationId, stationId) : undefined,
      ),
    )
    .orderBy(schema.supplierTransactions.createdAt);
  return c.json({ success: true, data: list });
});

// ====================================================
// MASTER DATA — Customers
// ====================================================

transactionsRouter.get('/customers', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const activeOnly = c.req.query('activeOnly') !== 'false';

  // Receivable = Σ credit sales/adjustments (customer_transactions) − Σ
  // collections (the `collections` Office Records, ADR 0005). OMC fleet-card
  // sales are a CMS-settled payment channel (never a receivable), so they are
  // excluded. Aggregated in SQL (one row per customer) alongside the list query.
  const [list, balanceRows] = await Promise.all([
    new DrizzleCustomerRepository(db).listByOrganization(user.organizationId, activeOnly),
    db.execute(sql`
      SELECT customer_id AS "customerId", SUM(amount)::text AS balance FROM (
        SELECT ct.customer_id, ct.amount
          FROM customer_transactions ct
          JOIN business_days bd ON bd.id = ct.business_day_id
         WHERE bd.organization_id = ${user.organizationId}
           AND ${onCustomerLedger('ct')}
        UNION ALL
        SELECT co.customer_id, -co.amount
          FROM collections co
         WHERE co.organization_id = ${user.organizationId}
      ) t
      WHERE customer_id IS NOT NULL
      GROUP BY customer_id
    `) as unknown as Promise<Array<{ customerId: string; balance: string }>>,
  ]);

  const balances: Record<string, number> = {};
  for (const r of balanceRows) if (r.customerId) balances[r.customerId] = Number(r.balance);
  return c.json({
    success: true,
    data: list.map((cust) => ({ ...cust, currentBalance: balances[cust.id] ?? 0 })),
  });
});

transactionsRouter.post(
  '/customers',
  writePolicyGuard('POST /transactions/customers'),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'customers.manage')) {
      return c.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        403,
      );
    }
    const body = await c.req.json().catch(() => ({}));
    const openingDue = Number(body?.openingDue ?? 0);
    const openingStationId: string | undefined =
      body?.openingStationId ?? body?.stationId ?? undefined;
    // The record itself is anchored to body.stationId even when there is no
    // opening balance, so any caller-supplied station must resolve inside the
    // organization (#235), not just the opening-balance one.
    for (const stationId of new Set([body?.stationId, openingStationId])) {
      if (stationId == null) continue;
      if (!stationId || !(await stationExistsInOrg(c.var.db, user.organizationId, stationId)))
        return stationNotFound(c);
    }
    const clock = await loadStationClock(
      c.var.db,
      user.organizationId,
      openingDue > 0 ? openingStationId : undefined,
    );
    if (!clock) return stationNotFound(c);
    const result = await runInTransaction(c.var.db, async (tx, events) => {
      const trace = createCommandTrace();
      const created = await new CreateCustomer({
        repository: new DrizzleCustomerRepository(tx),
        events,
      }).execute(
        body,
        buildContext(user, { correlationId: trace.correlationId, groupingRole: 'primary' }),
      );
      if (!created.success || !(openingDue > 0)) return created;
      if (!openingStationId)
        return err(validationError('A station is required to record an opening balance.'));
      const ob = await new SetCustomerOpeningBalance({
        ledger: new DrizzleCustomerLedgerRepository(tx),
        customers: new DrizzleCustomerRepository(tx),
        businessDays: new DrizzleBusinessDayRepository(tx),
        events,
      }).execute(
        {
          customerId: created.data.id,
          amount: openingDue,
          stationId: openingStationId,
          asOfDate: body?.openingAsOf,
        },
        buildContext(user, {
          stationId: openingStationId,
          correlationId: trace.correlationId,
          groupingRole: 'related',
          ...clock,
        }),
      );
      return ob.success ? created : ob;
    });
    return sendResult(c, result);
  },
);

transactionsRouter.put(
  '/customers/:id',
  writePolicyGuard('PUT /transactions/customers/:id'),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'customers.manage')) {
      return c.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        403,
      );
    }
    const body = await c.req.json().catch(() => ({}));
    const result = await runInTransaction(c.var.db, (tx, events) =>
      new UpdateCustomer({ repository: new DrizzleCustomerRepository(tx), events }).execute(
        { ...body, id: c.req.param('id') },
        buildContext(user),
      ),
    );
    return sendResult(c, result);
  },
);

transactionsRouter.delete(
  '/customers/:id',
  writePolicyGuard('DELETE /transactions/customers/:id'),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'customers.archive')) {
      return c.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        403,
      );
    }
    const result = await runInTransaction(c.var.db, (tx, events) =>
      new UpdateCustomer({ repository: new DrizzleCustomerRepository(tx), events }).execute(
        { id: c.req.param('id'), isActive: false },
        buildContext(user),
      ),
    );
    return sendResult(c, result);
  },
);

transactionsRouter.get('/customers/:id/ledger', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const customerId = c.req.param('id');
  const customer = await new DrizzleCustomerRepository(db).findById(customerId);
  if (!customer || customer.organizationId !== user.organizationId) {
    return c.json(
      { success: false, error: { code: 'NOT_FOUND', message: 'Customer not found' } },
      404,
    );
  }
  const from = c.req.query('from');
  const to = c.req.query('to');
  const parsedRange = parsePartyLedgerRange(from, to);
  if (parsedRange && 'error' in parsedRange) {
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: parsedRange.error } },
      400,
    );
  }
  if (parsedRange) {
    const statement = await new DrizzleCustomerLedgerReader(db).statement(
      user.organizationId,
      customerId,
      parsedRange.range,
    );
    return c.json({
      success: true,
      data: {
        periodOpeningBalance: statement.periodOpeningBalance,
        closingBalance: statement.closingBalance,
        hasEarlier: statement.hasEarlier,
        entries: statement.entries,
      },
    });
  }

  // Keep the legacy all-time response shape for desktop and older mobile clients.
  // Credit sales / adjustments come from the customer ledger; collections are
  // Office Records read from `collections` (ADR 0005). `businessDate` is the
  // ledger date: Business Date for a sale, Entry Date for a collection.
  const [sales, collections] = await Promise.all([
    db
      .select({
        id: schema.customerTransactions.id,
        transactionType: schema.customerTransactions.transactionType,
        amount: schema.customerTransactions.amount,
        notes: schema.customerTransactions.notes,
        createdAt: schema.customerTransactions.createdAt,
        shiftId: schema.customerTransactions.shiftId,
        businessDate: schema.businessDays.businessDate,
      })
      .from(schema.customerTransactions)
      .innerJoin(
        schema.businessDays,
        eq(schema.customerTransactions.businessDayId, schema.businessDays.id),
      )
      .where(
        and(
          eq(schema.customerTransactions.customerId, customerId),
          eq(schema.businessDays.organizationId, user.organizationId),
          ne(schema.customerTransactions.transactionType, 'OMC Sale'),
          ne(schema.customerTransactions.transactionType, 'Collection'),
        ),
      ),
    db
      .select({
        id: schema.collections.id,
        amount: schema.collections.amount,
        notes: schema.collections.notes,
        createdAt: schema.collections.createdAt,
        businessDate: schema.collections.entryDate,
      })
      .from(schema.collections)
      .where(
        and(
          eq(schema.collections.customerId, customerId),
          eq(schema.collections.organizationId, user.organizationId),
        ),
      ),
  ]);
  const list = [
    ...sales,
    ...collections.map((r) => ({
      ...r,
      transactionType: 'Collection',
      shiftId: null as string | null,
    })),
  ].sort(
    (a, b) =>
      a.businessDate.localeCompare(b.businessDate) || a.createdAt.getTime() - b.createdAt.getTime(),
  );
  return c.json({ success: true, data: list });
});

// ====================================================
// MASTER DATA — Vehicles
// ====================================================

transactionsRouter.get('/customers/:id/vehicles', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const customerId = c.req.param('id');
  const activeOnly = c.req.query('activeOnly') !== 'false';
  const customer = await new DrizzleCustomerRepository(db).findById(customerId);
  if (!customer || customer.organizationId !== user.organizationId) {
    return c.json(
      { success: false, error: { code: 'NOT_FOUND', message: 'Customer not found' } },
      404,
    );
  }
  const rows = await db
    .select({
      id: schema.customerVehicles.id,
      organizationId: schema.customerVehicles.organizationId,
      customerId: schema.customerVehicles.customerId,
      registrationNumber: schema.customerVehicles.registrationNumber,
      vehicleType: schema.customerVehicles.vehicleType,
      defaultProductId: schema.customerVehicles.defaultProductId,
      isActive: schema.customerVehicles.isActive,
      createdAt: schema.customerVehicles.createdAt,
      updatedAt: schema.customerVehicles.updatedAt,
      defaultProductName: schema.products.name,
      defaultProductCode: schema.products.code,
    })
    .from(schema.customerVehicles)
    .leftJoin(
      schema.products,
      and(
        eq(schema.customerVehicles.defaultProductId, schema.products.id),
        eq(schema.products.organizationId, user.organizationId),
      ),
    )
    .where(
      and(
        eq(schema.customerVehicles.customerId, customerId),
        eq(schema.customerVehicles.organizationId, user.organizationId),
        ...(activeOnly ? [eq(schema.customerVehicles.isActive, true)] : []),
      ),
    )
    .orderBy(desc(schema.customerVehicles.updatedAt));
  return c.json({ success: true, data: rows });
});

// GET /transactions/vehicles?activeOnly=  — all vehicles across the org, each
// with its owning customer + default product. Backs the Customers → Vehicles
// tab's "show all" view (filter client-side by customer / registration).
transactionsRouter.get('/vehicles', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const activeOnly = c.req.query('activeOnly') === 'true';
  const rows = await db
    .select({
      id: schema.customerVehicles.id,
      organizationId: schema.customerVehicles.organizationId,
      customerId: schema.customerVehicles.customerId,
      customerName: schema.customers.name,
      customerType: schema.customers.customerType,
      registrationNumber: schema.customerVehicles.registrationNumber,
      vehicleType: schema.customerVehicles.vehicleType,
      defaultProductId: schema.customerVehicles.defaultProductId,
      defaultProductName: schema.products.name,
      defaultProductCode: schema.products.code,
      isActive: schema.customerVehicles.isActive,
      createdAt: schema.customerVehicles.createdAt,
      updatedAt: schema.customerVehicles.updatedAt,
    })
    .from(schema.customerVehicles)
    .innerJoin(
      schema.customers,
      and(
        eq(schema.customerVehicles.customerId, schema.customers.id),
        eq(schema.customers.organizationId, user.organizationId),
      ),
    )
    .leftJoin(
      schema.products,
      and(
        eq(schema.customerVehicles.defaultProductId, schema.products.id),
        eq(schema.products.organizationId, user.organizationId),
      ),
    )
    .where(
      and(
        eq(schema.customerVehicles.organizationId, user.organizationId),
        ...(activeOnly ? [eq(schema.customerVehicles.isActive, true)] : []),
      ),
    )
    .orderBy(desc(schema.customerVehicles.updatedAt));
  return c.json({ success: true, data: rows });
});

transactionsRouter.post(
  '/customers/:id/vehicles',
  writePolicyGuard('POST /transactions/customers/:id/vehicles'),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'customers.manage')) {
      return c.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        403,
      );
    }
    const body = await c.req.json().catch(() => ({}));
    const result = await runInTransaction(c.var.db, (tx, events) =>
      new AddVehicle({
        references: new DrizzleTenantReferenceReader(tx),
        repository: new DrizzleVehicleRepository(tx),
        customers: new DrizzleCustomerRepository(tx),
        events,
      }).execute({ ...body, customerId: c.req.param('id') }, buildContext(user)),
    );
    return sendResult(c, result);
  },
);

transactionsRouter.put(
  '/vehicles/:id',
  writePolicyGuard('PUT /transactions/vehicles/:id'),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'customers.manage')) {
      return c.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        403,
      );
    }
    const body = await c.req.json().catch(() => ({}));
    const result = await runInTransaction(c.var.db, (tx, events) =>
      new UpdateVehicle({
        references: new DrizzleTenantReferenceReader(tx),
        repository: new DrizzleVehicleRepository(tx),
        customers: new DrizzleCustomerRepository(tx),
        events,
      }).execute({ ...body, id: c.req.param('id') }, buildContext(user)),
    );
    return sendResult(c, result);
  },
);

transactionsRouter.delete(
  '/vehicles/:id',
  writePolicyGuard('DELETE /transactions/vehicles/:id'),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'customers.archive')) {
      return c.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        403,
      );
    }
    const result = await runInTransaction(c.var.db, (tx, events) =>
      new UpdateVehicle({
        references: new DrizzleTenantReferenceReader(tx),
        repository: new DrizzleVehicleRepository(tx),
        customers: new DrizzleCustomerRepository(tx),
        events,
      }).execute({ id: c.req.param('id'), isActive: false }, buildContext(user)),
    );
    return sendResult(c, result);
  },
);

transactionsRouter.get('/vehicles/search', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const q = (c.req.query('q') || '').trim();
  const limit = Math.min(Number(c.req.query('limit') || 20), 50);
  if (q.length < 1) return c.json({ success: true, data: [] });
  const rows = await db
    .select({
      id: schema.customerVehicles.id,
      registrationNumber: schema.customerVehicles.registrationNumber,
      vehicleType: schema.customerVehicles.vehicleType,
      defaultProductId: schema.customerVehicles.defaultProductId,
      customerId: schema.customerVehicles.customerId,
      customerName: schema.customers.name,
      customerType: schema.customers.customerType,
      isPrepaid: schema.customers.isPrepaid,
      creditLimit: schema.customers.creditLimit,
      defaultProductName: schema.products.name,
      defaultProductCode: schema.products.code,
      defaultProductUnit: schema.products.unit,
    })
    .from(schema.customerVehicles)
    .innerJoin(
      schema.customers,
      and(
        eq(schema.customerVehicles.customerId, schema.customers.id),
        eq(schema.customers.organizationId, user.organizationId),
      ),
    )
    .leftJoin(
      schema.products,
      and(
        eq(schema.customerVehicles.defaultProductId, schema.products.id),
        eq(schema.products.organizationId, user.organizationId),
      ),
    )
    .where(
      and(
        eq(schema.customerVehicles.organizationId, user.organizationId),
        eq(schema.customerVehicles.isActive, true),
        eq(schema.customers.isActive, true),
        ilike(schema.customerVehicles.registrationNumber, `%${q}%`),
      ),
    )
    .orderBy(
      sql`CASE WHEN ${schema.customerVehicles.registrationNumber} ILIKE ${q + '%'} THEN 0 ELSE 1 END`,
      desc(schema.customerVehicles.updatedAt),
    )
    .limit(limit);
  return c.json({ success: true, data: rows });
});

// ====================================================
// EXPENSE CATEGORIES
// ====================================================

const categoryKindSchema = z.enum(['DIRECT', 'INDIRECT', 'Direct', 'Indirect']);
const categoryCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  nature: categoryKindSchema.optional(),
  kind: categoryKindSchema.optional(),
  taxConfig: z.record(z.string(), z.unknown()).nullable().optional(),
  isActive: z.boolean().optional(),
});
const categoryUpdateSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  nature: categoryKindSchema.optional(),
  kind: categoryKindSchema.optional(),
  taxConfig: z.record(z.string(), z.unknown()).nullable().optional(),
  isActive: z.boolean().optional(),
});
const categoryParamsSchema = z.object({ id: z.string().uuid() });

transactionsRouter.get('/expense-categories', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  let list = await db
    .select()
    .from(schema.expenseCategories)
    .where(eq(schema.expenseCategories.organizationId, user.organizationId));
  if (list.length === 0) {
    await db
      .insert(schema.expenseCategories)
      .values(
        DEFAULT_EXPENSE_HEADS.map(({ name, nature }) => ({
          organizationId: user.organizationId,
          name,
          nature,
          kind: nature,
          isSystem: true,
        })),
      )
      .onConflictDoNothing();
    list = await db
      .select()
      .from(schema.expenseCategories)
      .where(eq(schema.expenseCategories.organizationId, user.organizationId));
  }
  return c.json({
    success: true,
    data: list.map((row) => ({
      ...row,
      kind: categoryKindOf(row.kind ?? row.nature),
      nature: categoryKindOf(row.kind ?? row.nature),
    })),
  });
});

// Create a custom expense head (org-scoped, deduped by name). `nature` (Direct /
// Indirect) is optional and defaults to INDIRECT.
transactionsRouter.post(
  '/expense-categories',
  writePolicyGuard('POST /transactions/expense-categories'),
  validateJson(categoryCreateSchema),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'expenses.categories')) return forbiddenInsufficient(c);
    const body = await c.req.json().catch(() => ({}));
    const result = await runInTransaction(c.var.db, (tx, events) =>
      new CreateHead('expense', { heads: new DrizzleExpenseHeadRepository(tx), events }).execute(
        body,
        buildContext(user),
      ),
    );
    return sendResult(c, result);
  },
);

// Rename an expense head and/or change its Type (custom or seeded default — both are editable).
// TODO (archive): add an `is_active` column + PATCH to soft-delete categories
// (expenses reference categoryId, so hard delete isn't safe). Deferred for now.
transactionsRouter.put(
  '/expense-categories/:id',
  writePolicyGuard('PUT /transactions/expense-categories/:id'),
  validateParams(categoryParamsSchema),
  validateJson(categoryUpdateSchema),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'expenses.categories')) return forbiddenInsufficient(c);
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const result = await runInTransaction(c.var.db, (tx, events) =>
      new UpdateHead('expense', { heads: new DrizzleExpenseHeadRepository(tx), events }).execute(
        { ...body, id },
        buildContext(user),
      ),
    );
    return sendResult(c, result);
  },
);

// ====================================================
// OPERATIONAL TRANSACTIONS (write via use-cases)
// ====================================================

// ---- Income categories (mirror expense categories + per-category tax_config) ----
transactionsRouter.get('/income-categories', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  let list = await db
    .select()
    .from(schema.incomeCategories)
    .where(eq(schema.incomeCategories.organizationId, user.organizationId));
  if (list.length === 0) {
    await db
      .insert(schema.incomeCategories)
      .values(
        DEFAULT_INCOME_HEADS.map(({ name, nature }) => ({
          organizationId: user.organizationId,
          name,
          nature,
          kind: nature,
          isSystem: true,
        })),
      )
      .onConflictDoNothing();
    list = await db
      .select()
      .from(schema.incomeCategories)
      .where(eq(schema.incomeCategories.organizationId, user.organizationId));
  }
  return c.json({
    success: true,
    data: list.map((row) => ({
      ...row,
      kind: categoryKindOf(row.kind ?? row.nature),
      nature: categoryKindOf(row.kind ?? row.nature),
    })),
  });
});

transactionsRouter.post(
  '/income-categories',
  writePolicyGuard('POST /transactions/income-categories'),
  validateJson(categoryCreateSchema),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'expenses.categories')) return forbiddenInsufficient(c);
    const body = await c.req.json().catch(() => ({}));
    const result = await runInTransaction(c.var.db, (tx, events) =>
      new CreateHead('income', { heads: new DrizzleIncomeHeadRepository(tx), events }).execute(
        body,
        buildContext(user),
      ),
    );
    return sendResult(c, result);
  },
);

transactionsRouter.put(
  '/income-categories/:id',
  writePolicyGuard('PUT /transactions/income-categories/:id'),
  validateParams(categoryParamsSchema),
  validateJson(categoryUpdateSchema),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'expenses.categories')) return forbiddenInsufficient(c);
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const result = await runInTransaction(c.var.db, (tx, events) =>
      new UpdateHead('income', { heads: new DrizzleIncomeHeadRepository(tx), events }).execute(
        { ...body, id },
        buildContext(user),
      ),
    );
    return sendResult(c, result);
  },
);

// ---- Other income (indirect income; money IN to drawer/bank/owner) ----
transactionsRouter.post('/income', writePolicyGuard('POST /transactions/income'), async (c) => {
  const user = c.var.user;
  if (!can(user, 'income.record')) {
    return c.json(
      {
        success: false,
        error: { code: 'FORBIDDEN', message: 'Insufficient permissions to record income' },
      },
      403,
    );
  }
  const body = await c.req.json().catch(() => ({}));
  const office = await guardOfficeStation(c, body);
  if (!office.ok) return office.response;
  // FI4 — place of supply: station state is the supplier side; the payer state
  // (when the operator knows it) makes the entry inter-state (IGST).
  const supplierStateCode = await loadStationStateCode(
    c.var.db,
    user.organizationId,
    office.stationId,
    undefined,
  );
  const result = await runInTransaction(c.var.db, async (tx, events) => {
    const r = await new RecordIncome({
      references: new DrizzleTenantReferenceReader(tx),
      income: new DrizzleIncomeRepository(tx),
      accounts: new DrizzleFinancialAccountRepository(tx),
      terminals: new DrizzlePaymentTerminalLookup(tx),
      incomeCategories: new DrizzleIncomeCategoryRepository(tx),
      docNumbers: new SequenceDocumentNumberGenerator(tx, user.organizationId),
      events,
    }).execute(
      { ...body, supplierStateCode: supplierStateCode ?? undefined },
      buildContext(user, { stationId: office.stationId, ...office.clock }),
    );
    if (r.success) await new LedgerPostingService(tx).postIncome(r.data);
    return r;
  });
  return sendResult(c, result);
});

transactionsRouter.post(
  '/income/:id/void',
  writePolicyGuard('POST /transactions/income/:id/void'),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'expenses.void')) {
      return c.json(
        {
          success: false,
          error: { code: 'FORBIDDEN', message: 'Insufficient permissions to void income' },
        },
        403,
      );
    }
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const rowStation = await guardRowStation(c, schema.otherIncome, id, 'Income entry not found');
    if (!rowStation.ok) return rowStation.response;
    const result = await runInTransaction(c.var.db, async (tx, events) => {
      const r = await new VoidIncome({
        income: new DrizzleIncomeRepository(tx),
        events,
      }).execute(
        { id, reason: body?.reason },
        buildContext(user, { stationId: rowStation.stationId }),
      );
      if (r.success) await new LedgerPostingService(tx).reverseIncome(id);
      return r;
    });
    return sendResult(c, result);
  },
);

transactionsRouter.get('/income', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const from = c.req.query('from');
  const to = c.req.query('to');
  const conds = [eq(schema.otherIncome.organizationId, user.organizationId)];
  const stationId = c.req.query('stationId');
  if (stationId) conds.push(eq(schema.otherIncome.stationId, stationId));
  if (from) conds.push(gte(schema.otherIncome.entryDate, from));
  if (to) conds.push(lte(schema.otherIncome.entryDate, to));
  const rows = await db
    .select({
      id: schema.otherIncome.id,
      documentNumber: schema.otherIncome.documentNumber,
      amount: schema.otherIncome.amount,
      categoryId: schema.otherIncome.categoryId,
      categoryName: schema.incomeCategories.name,
      categoryNature: schema.incomeCategories.nature,
      categoryKind: schema.incomeCategories.kind,
      fundingAccountId: schema.otherIncome.fundingAccountId,
      accountName: schema.financialAccounts.name,
      accountType: schema.financialAccounts.accountType,
      payer: schema.otherIncome.payer,
      description: schema.otherIncome.description,
      status: schema.otherIncome.status,
      taxCategory: schema.otherIncome.taxCategory,
      gstRate: schema.otherIncome.gstRate,
      hsnCode: schema.otherIncome.hsnCode,
      taxableAmount: schema.otherIncome.taxableAmount,
      cgst: schema.otherIncome.cgst,
      sgst: schema.otherIncome.sgst,
      igst: schema.otherIncome.igst,
      cess: schema.otherIncome.cess,
      entryDate: schema.otherIncome.entryDate,
      createdAt: schema.otherIncome.createdAt,
    })
    .from(schema.otherIncome)
    .leftJoin(
      schema.financialAccounts,
      eq(schema.financialAccounts.id, schema.otherIncome.fundingAccountId),
    )
    .leftJoin(
      schema.incomeCategories,
      eq(schema.incomeCategories.id, schema.otherIncome.categoryId),
    )
    .where(and(...conds))
    .orderBy(desc(schema.otherIncome.createdAt));
  // The head's current Type, read live: re-classifying a head re-classifies its entries.
  return c.json({
    success: true,
    data: rows.map((r) => ({
      ...r,
      categoryKind: categoryKindOf(r.categoryKind ?? r.categoryNature),
      categoryNature: categoryKindOf(r.categoryKind ?? r.categoryNature),
    })),
  });
});

/**
 * FI4 — GST-on-income register: every GST-bearing income entry in the window
 * with its frozen taxable value + CGST/SGST/IGST split and HSN/SAC. Mirrors
 * `GET /purchases/gst-register` (input side) for the output side.
 */
transactionsRouter.get('/income/gst-register', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const from = c.req.query('from');
  const to = c.req.query('to');
  const stationId = c.req.query('stationId');
  const conds = [
    eq(schema.otherIncome.organizationId, user.organizationId),
    eq(schema.otherIncome.taxCategory, 'GST'),
    ne(schema.otherIncome.status, 'VOIDED'),
  ];
  if (stationId) conds.push(eq(schema.otherIncome.stationId, stationId));
  if (from) conds.push(gte(schema.otherIncome.entryDate, from));
  if (to) conds.push(lte(schema.otherIncome.entryDate, to));
  const rows = await db
    .select({
      id: schema.otherIncome.id,
      entryDate: schema.otherIncome.entryDate,
      categoryName: schema.incomeCategories.name,
      payer: schema.otherIncome.payer,
      description: schema.otherIncome.description,
      amount: schema.otherIncome.amount,
      gstRate: schema.otherIncome.gstRate,
      cessRate: schema.otherIncome.cessRate,
      hsnCode: schema.otherIncome.hsnCode,
      taxableAmount: schema.otherIncome.taxableAmount,
      cgst: schema.otherIncome.cgst,
      sgst: schema.otherIncome.sgst,
      igst: schema.otherIncome.igst,
      cess: schema.otherIncome.cess,
    })
    .from(schema.otherIncome)
    .leftJoin(
      schema.incomeCategories,
      eq(schema.incomeCategories.id, schema.otherIncome.categoryId),
    )
    .where(and(...conds))
    .orderBy(desc(schema.otherIncome.entryDate));
  const data = rows.map((r) => ({
    ...r,
    // Inter-state is derivable — IGST is only ever charged across states.
    interState: Number(r.igst || 0) > 0,
    categoryName: r.categoryName ?? 'Other Income',
  }));
  return c.json({ success: true, data });
});

transactionsRouter.post('/expenses', writePolicyGuard('POST /transactions/expenses'), async (c) => {
  const user = c.var.user;
  if (!can(user, 'expenses.create')) {
    return c.json(
      {
        success: false,
        error: { code: 'FORBIDDEN', message: 'Insufficient permissions to record expenses' },
      },
      403,
    );
  }
  const body = await c.req.json().catch(() => ({}));
  const office = await guardOfficeStation(c, body);
  if (!office.ok) return office.response;
  const result = await runInTransaction(c.var.db, async (tx, events) => {
    const r = await new RecordExpense({
      references: new DrizzleTenantReferenceReader(tx),
      expenses: new DrizzleExpenseRepository(tx),
      accounts: new DrizzleFinancialAccountRepository(tx),
      docNumbers: new SequenceDocumentNumberGenerator(tx, user.organizationId),
      events,
    }).execute(body, buildContext(user, { stationId: office.stationId, ...office.clock }));
    if (r.success) await new LedgerPostingService(tx).postExpense(r.data);
    return r;
  });
  return sendResult(c, result);
});

transactionsRouter.post(
  '/expenses/:id/void',
  writePolicyGuard('POST /transactions/expenses/:id/void'),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'expenses.void')) {
      return c.json(
        {
          success: false,
          error: { code: 'FORBIDDEN', message: 'Insufficient permissions to void expenses' },
        },
        403,
      );
    }
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const rowStation = await guardRowStation(c, schema.expenses, id, 'Expense not found');
    if (!rowStation.ok) return rowStation.response;
    const result = await runInTransaction(c.var.db, async (tx, events) => {
      const r = await new VoidExpense({
        expenses: new DrizzleExpenseRepository(tx),
        events,
      }).execute(
        { id, reason: body?.reason },
        buildContext(user, { stationId: rowStation.stationId }),
      );
      if (r.success) await new LedgerPostingService(tx).reverseExpense(id);
      return r;
    });
    return sendResult(c, result);
  },
);

transactionsRouter.post(
  '/collections',
  writePolicyGuard('POST /transactions/collections'),
  async (c) => {
    const user = c.var.user;
    const body = await c.req.json().catch(() => ({}));
    // A 'Credit'/'OMC' "collection" is really a credit sale declared during a
    // DU handover — Attendants may record those. True payment collections are
    // desk operations and exclude the mobile-only Attendant.
    const isHandoverCreditSale = body?.paymentMethod === 'Credit' || body?.paymentMethod === 'OMC';
    if (isHandoverCreditSale ? !can(user, 'handover.record') : !can(user, 'collections.record')) {
      return c.json(
        {
          success: false,
          error: { code: 'FORBIDDEN', message: 'Insufficient permissions to record collections' },
        },
        403,
      );
    }
    if (
      body?.stationId &&
      !isAuthorizedForStation(user, {
        organizationId: user.organizationId,
        stationId: body.stationId,
      })
    ) {
      return c.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
        403,
      );
    }
    const clock = await loadStationClock(c.var.db, user.organizationId, body?.stationId);
    if (!clock) return stationNotFound(c);
    // The Shift owns the station; a body stationId is only cross-checked (#243).
    const shiftStation = await guardShiftStation(c, body);
    if (!shiftStation.ok) return shiftStation.response;
    // A "Credit" collection is a credit SALE (a receivable), not a payment. It is
    // recorded on the customer ledger with no drawer/stock impact.
    if (body?.paymentMethod === 'Credit') {
      const result = await runInTransaction(c.var.db, async (tx, events) => {
        const r = await new RecordCreditSale({
          references: new DrizzleTenantReferenceReader(tx),
          ledger: new DrizzleCustomerLedgerRepository(tx),
          customers: new DrizzleCustomerRepository(tx),
          shifts: new DrizzleShiftRepository(tx),
          businessDays: new DrizzleBusinessDayRepository(tx),
          shiftWriteGate: new DrizzleShiftWriteGateReader(tx),
          events,
        }).execute(body, buildContext(user, { stationId: shiftStation.stationId, ...clock }));
        if (r.success)
          await refreshShiftSummaryForShift(tx, events, user, (r.data as any)?.shiftId);
        return r;
      });
      return sendResult(c, result);
    }
    // An "OMC" sale is paid by the Oil Company's fleet card and settled to the
    // station's CMS account (money IN to CMS) — not a receivable, not drawer cash.
    if (body?.paymentMethod === 'OMC') {
      const result = await runInTransaction(c.var.db, async (tx, events) => {
        const r = await new RecordOmcCardSale({
          references: new DrizzleTenantReferenceReader(tx),
          ledger: new DrizzleCustomerLedgerRepository(tx),
          customers: new DrizzleCustomerRepository(tx),
          shifts: new DrizzleShiftRepository(tx),
          businessDays: new DrizzleBusinessDayRepository(tx),
          shiftWriteGate: new DrizzleShiftWriteGateReader(tx),
          events,
        }).execute(body, buildContext(user, { stationId: shiftStation.stationId, ...clock }));
        if (r.success) {
          await new LedgerPostingService(tx).postOmcCardSale(user.organizationId, r.data);
          await refreshShiftSummaryForShift(tx, events, user, (r.data as any)?.shiftId);
        }
        return r;
      });
      return sendResult(c, result);
    }
    // A payment collection is an Office Record (ADR 0005): station + Entry
    // Date + Funding Account, never a Shift.
    const office = await guardOfficeStation(c, body);
    if (!office.ok) return office.response;
    const result = await runInTransaction(c.var.db, async (tx, events) => {
      const r = await new RecordCollection({
        references: new DrizzleTenantReferenceReader(tx),
        collections: new DrizzleCollectionRepository(tx),
        customers: new DrizzleCustomerRepository(tx),
        accounts: new DrizzleFinancialAccountRepository(tx),
        terminals: new DrizzlePaymentTerminalLookup(tx),
        docNumbers,
        events,
      }).execute(body, buildContext(user, { stationId: office.stationId, ...office.clock }));
      if (r.success) await new LedgerPostingService(tx).postCollection(r.data);
      return r;
    });
    return sendResult(c, result);
  },
);

/**
 * Authorization for in-shift ledger voids (credit / OMC card sales): the caller
 * needs handover-recording permission, and the entry must resolve — through its
 * owning Business Day — to a station the caller may act on within their
 * organization.
 *
 * Returns the resolved station so the void is anchored to it. It used to return
 * only null-or-Response, which authorized correctly but left the context with
 * no station at all (#247).
 */
async function authorizeLedgerVoid(
  c: Context<{ Variables: Variables }>,
  id: string,
): Promise<{ ok: true; stationId: string } | { ok: false; response: Response }> {
  if (!can(c.var.user, 'handover.record')) {
    return {
      ok: false,
      response: c.json(
        {
          success: false,
          error: { code: 'FORBIDDEN', message: 'Insufficient permissions to void this entry' },
        },
        403,
      ),
    };
  }
  return guardRowStation(c, schema.customerTransactions, id, 'Entry not found');
}

// Void a credit fuel sale (correction while the shift is still open). The
// receivable is removed; allowed only before the originating shift closes.
transactionsRouter.delete(
  '/credit-sales/:id',
  writePolicyGuard('DELETE /transactions/credit-sales/:id'),
  async (c) => {
    const user = c.var.user;
    const id = c.req.param('id');
    const guard = await authorizeLedgerVoid(c, id);
    if (!guard.ok) return guard.response;
    const result = await runInTransaction(c.var.db, (tx, events) =>
      new VoidCreditSale({
        ledger: new DrizzleCustomerLedgerRepository(tx),
        shifts: new DrizzleShiftRepository(tx),
        events,
      }).execute({ id }, buildContext(user, { stationId: guard.stationId })),
    );
    return sendResult(c, result);
  },
);

// Void an OMC fleet-card sale (correction while the shift is still open). Removes
// the sale row AND reverses the CMS money-in posting.
transactionsRouter.delete(
  '/omc-card-sales/:id',
  writePolicyGuard('DELETE /transactions/omc-card-sales/:id'),
  async (c) => {
    const user = c.var.user;
    const id = c.req.param('id');
    const guard = await authorizeLedgerVoid(c, id);
    if (!guard.ok) return guard.response;
    const result = await runInTransaction(c.var.db, async (tx, events) => {
      const r = await new VoidOmcCardSale({
        ledger: new DrizzleCustomerLedgerRepository(tx),
        shifts: new DrizzleShiftRepository(tx),
        events,
      }).execute({ id }, buildContext(user, { stationId: guard.stationId }));
      if (r.success) await new LedgerPostingService(tx).reverseOmcCardSale(id);
      return r;
    });
    return sendResult(c, result);
  },
);

transactionsRouter.post(
  '/purchases',
  writePolicyGuard('POST /transactions/purchases'),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'purchases.record')) {
      return c.json(
        {
          success: false,
          error: { code: 'FORBIDDEN', message: 'Insufficient permissions to record purchases' },
        },
        403,
      );
    }
    const body = await c.req.json().catch(() => ({}));
    const office = await guardOfficeStation(c, body);
    if (!office.ok) return office.response;
    const { stationId, clock } = office;
    const result = await runInTransaction(c.var.db, async (tx, events) => {
      const trace = createCommandTrace();
      const ctx = buildContext(user, {
        stationId,
        correlationId: trace.correlationId,
        groupingRole: 'primary',
        ...clock,
      });
      const r = await new RecordPurchase({
        references: new DrizzleTenantReferenceReader(tx),
        purchases: new DrizzlePurchaseRepository(tx),
        purchaseItems: new DrizzlePurchaseItemRepository(tx),
        stock: new DrizzleStockMovementRepository(tx),
        supplierTxns: new DrizzleSupplierTransactionRepository(tx),
        suppliers: new DrizzleSupplierRepository(tx),
        products: new DrizzleProductRepository(tx),
        stationLegal: new DrizzlePurchaseStationLegalReader(tx),
        shifts: new DrizzleShiftRepository(tx),
        businessDays: new DrizzleBusinessDayRepository(tx),
        shiftWriteGate: new DrizzleShiftWriteGateReader(tx),
        docNumbers,
        events,
      }).execute(body, ctx);

      // Optional "pay now" — record a supplier payment (an Office Record on
      // today's Entry Date, from the chosen Funding Account) atomically with the
      // purchase (partial allowed); both commit or roll back together.
      if (r.success && body?.payment && Number(body.payment.amount) > 0) {
        const pr = await new RecordSupplierPayment({
          supplierTxns: new DrizzleSupplierTransactionRepository(tx),
          suppliers: new DrizzleSupplierRepository(tx),
          accounts: new DrizzleFinancialAccountRepository(tx),
          docNumbers: new SequenceDocumentNumberGenerator(tx, user.organizationId),
          events,
        }).execute(
          {
            supplierId: body.supplierId,
            amount: Number(body.payment.amount),
            stationId: r.data.payable.stationId,
            entryDate: body.payment.entryDate,
            fundingAccountId: body.payment.fundingAccountId,
            notes: body.payment.notes,
          },
          buildContext(user, {
            stationId: r.data.payable.stationId,
            correlationId: trace.correlationId,
            groupingRole: 'related',
            ...clock,
          }),
        );
        if (!pr.success) return pr; // roll the whole purchase back
        await new LedgerPostingService(tx).postSupplierPayment(pr.data);
      }

      return r;
    });
    return sendResult(c, result);
  },
);

transactionsRouter.post(
  '/supplier-payments',
  writePolicyGuard('POST /transactions/supplier-payments'),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'purchases.record')) {
      return c.json(
        {
          success: false,
          error: {
            code: 'FORBIDDEN',
            message: 'Insufficient permissions to record supplier payments',
          },
        },
        403,
      );
    }
    const body = await c.req.json().catch(() => ({}));
    const office = await guardOfficeStation(c, body);
    if (!office.ok) return office.response;
    const result = await runInTransaction(c.var.db, async (tx, events) => {
      const r = await new RecordSupplierPayment({
        supplierTxns: new DrizzleSupplierTransactionRepository(tx),
        suppliers: new DrizzleSupplierRepository(tx),
        accounts: new DrizzleFinancialAccountRepository(tx),
        docNumbers: new SequenceDocumentNumberGenerator(tx, user.organizationId),
        events,
      }).execute(body, buildContext(user, { stationId: office.stationId, ...office.clock }));
      if (r.success) await new LedgerPostingService(tx).postSupplierPayment(r.data);
      return r;
    });
    return sendResult(c, result);
  },
);

transactionsRouter.post('/sales', writePolicyGuard('POST /transactions/sales'), async (c) => {
  const user = c.var.user;
  const body = await c.req.json().catch(() => ({}));
  if (
    body?.stationId &&
    !isAuthorizedForStation(user, {
      organizationId: user.organizationId,
      stationId: body.stationId,
    })
  ) {
    return c.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
      403,
    );
  }
  // isAuthorizedForStation short-circuits for Owners, so the stationId must
  // also resolve inside the caller's organization before the sale is anchored
  // to it (#235) — loadStationStateCode silently yields null for a foreign
  // station and would let the write through.
  if (
    body?.stationId &&
    !(await stationExistsInOrg(c.var.db, user.organizationId, body.stationId))
  ) {
    return stationNotFound(c);
  }
  // Both checks above are conditional on the caller sending a stationId, which
  // made them optional: a request carrying only a shiftId skipped them and
  // reached the core with no station in context, where the station clause is
  // itself conditional and no-ops (#243). The shift owns the station.
  const shiftStation = await guardShiftStation(c, body);
  if (!shiftStation.ok) return shiftStation.response;
  const rawBuyer = body.buyer && typeof body.buyer === 'object' ? body.buyer : null;
  const saveAsCustomer = !!body.saveAsCustomer;
  // T5 — supplier side of place of supply for the frozen line-tax split.
  const supplierStateCode = await loadStationStateCode(
    c.var.db,
    user.organizationId,
    body?.stationId,
    body?.shiftId,
  );
  const result = await runInTransaction(c.var.db, async (tx, events) => {
    const trace = createCommandTrace();
    let customerId: string | null = body.customerId ?? null;
    let buyerDetails: {
      name: string;
      phone: string | null;
      gstin: string | null;
      stateCode: string | null;
    } | null = null;

    const saleUseCase = new CreateSale({
      references: new DrizzleTenantReferenceReader(tx),
      sales: new DrizzleSaleRepository(tx),
      stock: new DrizzleStockMovementRepository(tx),
      ledger: new DrizzleCustomerLedgerRepository(tx),
      customers: new DrizzleCustomerRepository(tx),
      shifts: new DrizzleShiftRepository(tx),
      businessDays: new DrizzleBusinessDayRepository(tx),
      shiftWriteGate: new DrizzleShiftWriteGateReader(tx),
      products: new DrizzleProductRepository(tx),
      docNumbers,
      events,
    });

    // Ad-hoc walk-in buyer (no saved customer selected). Either save/dedup them
    // into the customer registry (link customerId) or stash bill-to on the sale.
    if (!customerId && rawBuyer && typeof rawBuyer.name === 'string' && rawBuyer.name.trim()) {
      const name = rawBuyer.name.trim();
      const phone = (typeof rawBuyer.phone === 'string' && rawBuyer.phone.trim()) || null;
      const gstin = (typeof rawBuyer.gstin === 'string' && rawBuyer.gstin.trim()) || null;
      const stateCode =
        (typeof rawBuyer.stateCode === 'string' && rawBuyer.stateCode.trim()) || null;
      if (saveAsCustomer) {
        const custRepo = new DrizzleCustomerRepository(tx);
        const digits = (v: string | null) => (v ? v.replace(/\D/g, '') : '');
        const existing = (await custRepo.listByOrganization(user.organizationId, false)).find(
          (x) => {
            const md = (x.metadata as Record<string, any>) || {};
            if (gstin && md.gstin && String(md.gstin).toLowerCase() === gstin.toLowerCase())
              return true;
            if (phone && x.phone && digits(x.phone) === digits(phone)) return true;
            return x.name.trim().toLowerCase() === name.toLowerCase();
          },
        );
        // An existing Vehicle cannot belong to a Customer that has not been
        // created yet. For a deduplicated buyer, check against THAT Customer
        // before any Customer or event write, not just against the Organization.
        if (!existing && body.vehicleId) return err(notFoundError('Vehicle', body.vehicleId));
        const references = await saleUseCase.validateReferences(
          { ...body, customerId: existing?.id ?? null },
          buildContext(user, { stationId: shiftStation.stationId }),
          shiftStation.stationId!,
        );
        if (!references.success) return references;
        if (existing) {
          customerId = existing.id;
        } else {
          const created = await new CreateCustomer({ repository: custRepo, events }).execute(
            {
              name,
              customerType: 'Regular',
              phone,
              metadata: { ...(gstin ? { gstin } : {}), ...(stateCode ? { stateCode } : {}) },
            },
            buildContext(user, { correlationId: trace.correlationId, groupingRole: 'related' }),
          );
          if (!created.success) return created;
          customerId = created.data.id;
        }
      } else {
        buyerDetails = { name, phone, gstin, stateCode };
      }
    }

    return saleUseCase.execute(
      { ...body, customerId, buyerDetails, supplierStateCode },
      buildContext(user, {
        // The resolved station, so the core's own station clause engages
        // instead of no-opping on an absent context station (#243).
        stationId: shiftStation.stationId,
        correlationId: trace.correlationId,
        groupingRole: 'primary',
      }),
    );
  });
  return sendResult(c, result);
});

// ====================================================
// TRANSACTION READ PROJECTIONS
// ====================================================

transactionsRouter.get('/expenses', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const rows = await db
    .select({
      expense: schema.expenses,
      categoryName: schema.expenseCategories.name,
      categoryNature: schema.expenseCategories.nature,
      categoryKind: schema.expenseCategories.kind,
      accountName: schema.financialAccounts.name,
      accountType: schema.financialAccounts.accountType,
    })
    .from(schema.expenses)
    .leftJoin(schema.expenseCategories, eq(schema.expenses.categoryId, schema.expenseCategories.id))
    .leftJoin(
      schema.financialAccounts,
      eq(schema.financialAccounts.id, schema.expenses.fundingAccountId),
    )
    .where(eq(schema.expenses.organizationId, user.organizationId))
    .orderBy(desc(schema.expenses.entryDate), desc(schema.expenses.createdAt));
  return c.json({
    success: true,
    data: rows.map((r) => ({
      ...r.expense,
      categoryName: r.categoryName ?? 'General',
      categoryKind: categoryKindOf(r.categoryKind ?? r.categoryNature),
      categoryNature: categoryKindOf(r.categoryKind ?? r.categoryNature),
      accountName: r.accountName,
      accountType: r.accountType,
    })),
  });
});

/**
 * Station predicate for the purchase reads. A named station is authorized by
 * the caller; an omitted one never widens to the whole organization for a user
 * who is not authorized for every station — it narrows to their assigned ones
 * (none assigned → no rows). Owners see the organization.
 */
export function purchaseStationScope(
  user: { role: Role; assignedStationIds: string[] },
  stationId: string | undefined,
) {
  if (stationId) return eq(schema.purchases.stationId, stationId);
  if (hasOrganizationWideStationAccess(user)) return undefined;
  return user.assignedStationIds.length
    ? inArray(schema.purchases.stationId, user.assignedStationIds)
    : sql`false`;
}

transactionsRouter.get('/purchases', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const stationId = c.req.query('stationId');
  if (
    stationId &&
    !isAuthorizedForStation(user, { organizationId: user.organizationId, stationId })
  )
    return c.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
      403,
    );
  const rows = await db
    .select({
      id: schema.purchases.id,
      documentNumber: schema.purchases.documentNumber,
      businessDayId: schema.purchases.businessDayId,
      organizationId: schema.purchases.organizationId,
      stationId: schema.purchases.stationId,
      entryDate: schema.purchases.entryDate,
      supplierId: schema.purchases.supplierId,
      invoiceNumber: schema.purchases.invoiceNumber,
      amount: schema.purchases.amount,
      taxableAmount: schema.purchases.taxableAmount,
      cgstTotal: schema.purchases.cgstTotal,
      sgstTotal: schema.purchases.sgstTotal,
      igstTotal: schema.purchases.igstTotal,
      vatTotal: schema.purchases.vatTotal,
      cessTotal: schema.purchases.cessTotal,
      notes: schema.purchases.notes,
      createdAt: schema.purchases.createdAt,
      businessDate: schema.businessDays.businessDate,
      awaitingDecantation: sql<boolean>`(
        ${schema.purchases.businessDayId} IS NULL
        AND EXISTS (
          SELECT 1 FROM purchase_items pi
          JOIN products pr ON pr.id = pi.product_id AND pr.organization_id = ${user.organizationId}
          WHERE pi.purchase_id = ${schema.purchases.id} AND pr.product_type = 'FUEL'
        )
        AND NOT EXISTS (SELECT 1 FROM decantation_purchases dp JOIN decantations dd ON dd.id = dp.decantation_id WHERE dp.purchase_id = ${schema.purchases.id} AND dd.status <> 'DISCARDED')
      )`,
      supplierName: schema.suppliers.name,
      // Comma-joined distinct product names on the invoice — a quick "what was
      // bought" hint for the list, without fetching each purchase's line items.
      itemsSummary: sql<string | null>`(
        SELECT string_agg(DISTINCT pr.name, ', ')
        FROM purchase_items pi
        LEFT JOIN products pr ON pr.id = pi.product_id AND pr.organization_id = ${user.organizationId}
        WHERE pi.purchase_id = ${schema.purchases.id}
      )`,
      itemCount: sql<number>`(
        SELECT COUNT(*)::int FROM purchase_items pi WHERE pi.purchase_id = ${schema.purchases.id}
      )`,
    })
    .from(schema.purchases)
    .leftJoin(schema.businessDays, eq(schema.purchases.businessDayId, schema.businessDays.id))
    .leftJoin(
      schema.suppliers,
      and(
        eq(schema.purchases.supplierId, schema.suppliers.id),
        eq(schema.suppliers.organizationId, user.organizationId),
      ),
    )
    .where(
      and(
        eq(schema.purchases.organizationId, user.organizationId),
        purchaseStationScope(user, stationId),
      ),
    )
    .orderBy(desc(schema.purchases.createdAt));
  return c.json({
    success: true,
    data: rows.map((r) =>
      redactPurchaseCosts(
        {
          ...r,
          awaitingDecantation: Boolean(r.awaitingDecantation),
          supplierName: r.supplierName ?? 'Unknown Supplier',
          itemCount: Number(r.itemCount || 0),
        },
        user,
      ),
    ),
  });
});

transactionsRouter.get('/purchases/:id/items', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const purchaseId = c.req.param('id');
  const [owner] = await db
    .select({ stationId: schema.purchases.stationId })
    .from(schema.purchases)
    .where(
      and(
        eq(schema.purchases.id, purchaseId),
        eq(schema.purchases.organizationId, user.organizationId),
      ),
    )
    .limit(1);
  if (
    owner &&
    !isAuthorizedForStation(user, {
      organizationId: user.organizationId,
      stationId: owner.stationId,
    })
  )
    return c.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
      403,
    );
  const rows = await db
    .select({
      item: schema.purchaseItems,
      productName: schema.products.name,
      productCode: schema.products.code,
      unit: schema.products.unit,
      businessDate: schema.businessDays.businessDate,
      entryDate: schema.purchases.entryDate,
    })
    .from(schema.purchaseItems)
    .innerJoin(schema.purchases, eq(schema.purchaseItems.purchaseId, schema.purchases.id))
    .leftJoin(schema.businessDays, eq(schema.purchases.businessDayId, schema.businessDays.id))
    .leftJoin(
      schema.products,
      and(
        eq(schema.purchaseItems.productId, schema.products.id),
        eq(schema.products.organizationId, user.organizationId),
      ),
    )
    .where(
      and(
        eq(schema.purchaseItems.purchaseId, purchaseId),
        eq(schema.purchases.organizationId, user.organizationId),
      ),
    )
    .orderBy(schema.purchaseItems.createdAt);
  return c.json({
    success: true,
    data: rows.map((r) =>
      redactPurchaseCosts(
        {
          ...r.item,
          businessDate: r.businessDate,
          entryDate: r.entryDate,
          productName: r.productName ?? 'Product',
          productCode: r.productCode ?? null,
          unit: r.unit ?? null,
        },
        user,
      ),
    ),
  });
});

// GST input-tax-credit (ITC) register: GST purchase lines over a date range.
// Fuel (VAT) and exempt lines carry no input credit and are excluded.
/**
 * T5 — output-tax register for sales: every taxed sale line in the window with
 * its frozen split. GST (merchandise) and VAT (fuel) are returned together but
 * tagged by `taxCategory`, because fuel VAT is outside GST and must never be
 * summed into GST totals. Mirrors the purchase ITC and income GST registers.
 */
transactionsRouter.get('/sales/tax-register', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const from = c.req.query('from');
  const to = c.req.query('to');
  const stationId = c.req.query('stationId');
  const category = c.req.query('taxCategory');
  const conds = [
    eq(schema.businessDays.organizationId, user.organizationId),
    category
      ? eq(schema.saleItems.taxCategory, category)
      : ne(schema.saleItems.taxCategory, 'NON_TAXABLE'),
  ];
  if (stationId) conds.push(eq(schema.businessDays.stationId, stationId));
  if (from) conds.push(gte(schema.businessDays.businessDate, from));
  if (to) conds.push(lte(schema.businessDays.businessDate, to));
  const rows = await db
    .select({
      id: schema.saleItems.id,
      businessDate: schema.businessDays.businessDate,
      documentNumber: schema.sales.documentNumber,
      paymentMethod: schema.sales.paymentMethod,
      customerName: schema.customers.name,
      productName: schema.products.name,
      productCode: schema.products.code,
      quantity: schema.saleItems.quantity,
      taxCategory: schema.saleItems.taxCategory,
      gstRate: schema.saleItems.gstRate,
      vatRate: schema.saleItems.vatRate,
      cessRate: schema.saleItems.cessRate,
      hsnCode: schema.saleItems.hsnCode,
      taxableAmount: schema.saleItems.taxableAmount,
      cgst: schema.saleItems.cgst,
      sgst: schema.saleItems.sgst,
      igst: schema.saleItems.igst,
      vat: schema.saleItems.vat,
      cess: schema.saleItems.cess,
      lineTotal: schema.saleItems.lineTotal,
    })
    .from(schema.saleItems)
    .innerJoin(schema.sales, eq(schema.saleItems.saleId, schema.sales.id))
    .innerJoin(schema.businessDays, eq(schema.sales.businessDayId, schema.businessDays.id))
    .leftJoin(
      schema.customers,
      and(
        eq(schema.sales.customerId, schema.customers.id),
        eq(schema.customers.organizationId, user.organizationId),
      ),
    )
    .leftJoin(
      schema.products,
      and(
        eq(schema.saleItems.productId, schema.products.id),
        eq(schema.products.organizationId, user.organizationId),
      ),
    )
    .where(and(...conds))
    .orderBy(desc(schema.businessDays.businessDate));
  const data = rows.map((r) => ({
    ...r,
    productName: r.productName ?? 'Product',
    customerName: r.customerName ?? 'Walk-in',
    // IGST is only ever charged across states.
    interState: Number(r.igst || 0) > 0,
  }));
  return c.json({ success: true, data });
});

transactionsRouter.get('/purchases/gst-register', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  if (!can(user, 'purchases.viewCosts')) {
    return c.json(
      {
        success: false,
        error: { code: 'FORBIDDEN', message: 'Insufficient permissions to view purchase costs' },
      },
      403,
    );
  }
  const from = c.req.query('from');
  const to = c.req.query('to');
  const stationId = c.req.query('stationId');
  if (
    stationId &&
    !isAuthorizedForStation(user, { organizationId: user.organizationId, stationId })
  )
    return c.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
      403,
    );
  const conds: SQL[] = [
    eq(schema.purchases.organizationId, user.organizationId),
    eq(schema.purchaseItems.taxCategory, 'GST'),
  ];
  const scope = purchaseStationScope(user, stationId);
  if (scope) conds.push(scope);
  if (from)
    conds.push(
      gte(sql`COALESCE(${schema.businessDays.businessDate}, ${schema.purchases.entryDate})`, from),
    );
  if (to)
    conds.push(
      lte(sql`COALESCE(${schema.businessDays.businessDate}, ${schema.purchases.entryDate})`, to),
    );
  const rows = await db
    .select({
      item: schema.purchaseItems,
      businessDate: schema.businessDays.businessDate,
      entryDate: schema.purchases.entryDate,
      supplierName: schema.suppliers.name,
      supplierGstin: schema.suppliers.metadata,
      invoiceNumber: schema.purchases.invoiceNumber,
      documentNumber: schema.purchases.documentNumber,
      productName: schema.products.name,
      productCode: schema.products.code,
    })
    .from(schema.purchaseItems)
    .innerJoin(schema.purchases, eq(schema.purchaseItems.purchaseId, schema.purchases.id))
    .leftJoin(schema.businessDays, eq(schema.purchases.businessDayId, schema.businessDays.id))
    .leftJoin(
      schema.suppliers,
      and(
        eq(schema.purchases.supplierId, schema.suppliers.id),
        eq(schema.suppliers.organizationId, user.organizationId),
      ),
    )
    .leftJoin(
      schema.products,
      and(
        eq(schema.purchaseItems.productId, schema.products.id),
        eq(schema.products.organizationId, user.organizationId),
      ),
    )
    .where(and(...conds))
    .orderBy(
      desc(sql`COALESCE(${schema.businessDays.businessDate}, ${schema.purchases.entryDate})`),
    );
  const data = rows.map((r) => ({
    ...r.item,
    businessDate: r.businessDate,
    entryDate: r.entryDate,
    supplierName: r.supplierName ?? 'Unknown Supplier',
    supplierGstin: (r.supplierGstin as Record<string, unknown> | null)?.gstin ?? null,
    invoiceNumber: r.invoiceNumber,
    documentNumber: r.documentNumber,
    productName: r.productName ?? 'Product',
    productCode: r.productCode ?? null,
  }));
  return c.json({ success: true, data });
});

/**
 * GET /transactions/supplier-payments?stationId=&from=&to= — the Supplier
 * Payments, newest Entry Date first, each with its supplier and the Funding
 * Account it came from. Backs the Suppliers → Payments tab (#528). Office
 * Records (ADR 0005): dated by Entry Date, never a shift; `from`/`to` bound the
 * Entry Date (inclusive). Read-only; open to the Roles that record them
 * (`purchases.record`), scoped to stations like the purchases list.
 */
transactionsRouter.get('/supplier-payments', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  if (!can(user, 'purchases.record'))
    return c.json(
      {
        success: false,
        error: { code: 'FORBIDDEN', message: 'Insufficient permissions to view supplier payments' },
      },
      403,
    );
  const stationId = c.req.query('stationId');
  const from = c.req.query('from');
  const to = c.req.query('to');
  if (
    stationId &&
    !isAuthorizedForStation(user, { organizationId: user.organizationId, stationId })
  )
    return c.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
      403,
    );
  const t = schema.supplierTransactions;
  const stationScope = stationId
    ? eq(t.stationId, stationId)
    : hasOrganizationWideStationAccess(user)
      ? undefined
      : user.assignedStationIds.length
        ? inArray(t.stationId, user.assignedStationIds)
        : sql`false`;
  const rows = await db
    .select({
      id: t.id,
      documentNumber: t.documentNumber,
      stationId: t.stationId,
      supplierId: t.supplierId,
      entryDate: t.entryDate,
      amount: t.amount,
      notes: t.notes,
      createdAt: t.createdAt,
      supplierName: schema.suppliers.name,
      accountName: schema.financialAccounts.name,
      accountType: schema.financialAccounts.accountType,
    })
    .from(t)
    .leftJoin(
      schema.suppliers,
      and(
        eq(schema.suppliers.id, t.supplierId),
        eq(schema.suppliers.organizationId, user.organizationId),
      ),
    )
    .leftJoin(schema.financialAccounts, eq(schema.financialAccounts.id, t.fundingAccountId))
    .where(
      and(
        eq(t.organizationId, user.organizationId),
        eq(t.transactionType, 'Payment'),
        stationScope,
        from ? gte(t.entryDate, from) : undefined,
        to ? lte(t.entryDate, to) : undefined,
      ),
    )
    .orderBy(desc(t.entryDate), desc(t.createdAt));
  return c.json({
    success: true,
    data: rows.map((r) => ({ ...r, supplierName: r.supplierName ?? 'Unknown Supplier' })),
  });
});

transactionsRouter.get('/collections', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const rows = await db
    .select({
      collection: schema.collections,
      customerName: schema.customers.name,
      accountName: schema.financialAccounts.name,
    })
    .from(schema.collections)
    .leftJoin(
      schema.customers,
      and(
        eq(schema.collections.customerId, schema.customers.id),
        eq(schema.customers.organizationId, user.organizationId),
      ),
    )
    .leftJoin(
      schema.financialAccounts,
      eq(schema.financialAccounts.id, schema.collections.fundingAccountId),
    )
    .where(eq(schema.collections.organizationId, user.organizationId))
    .orderBy(desc(schema.collections.entryDate), desc(schema.collections.createdAt));
  return c.json({
    success: true,
    data: rows.map((r) => ({
      ...r.collection,
      customerName: r.customerName ?? 'Walk-in Customer',
      accountName: r.accountName,
    })),
  });
});

// GET /transactions/credit-sales — org-wide credit-sale ledger debits (fuel-on-
// credit + merchandise on credit), each with customer / product / vehicle. Backs
// the Customers → Sales tab. Credit sales are receivables (never touch the drawer).
transactionsRouter.get('/credit-sales', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const rows = await db
    .select({
      id: schema.customerTransactions.id,
      customerId: schema.customerTransactions.customerId,
      customerName: schema.customers.name,
      customerType: schema.customers.customerType,
      amount: schema.customerTransactions.amount,
      quantity: schema.customerTransactions.quantity,
      unitPrice: schema.customerTransactions.unitPrice,
      notes: schema.customerTransactions.notes,
      shiftId: schema.customerTransactions.shiftId,
      createdAt: schema.customerTransactions.createdAt,
      businessDate: schema.businessDays.businessDate,
      productName: schema.products.name,
      productCode: schema.products.code,
      vehicleReg: schema.customerVehicles.registrationNumber,
    })
    .from(schema.customerTransactions)
    .innerJoin(
      schema.businessDays,
      eq(schema.customerTransactions.businessDayId, schema.businessDays.id),
    )
    .leftJoin(
      schema.customers,
      and(
        eq(schema.customerTransactions.customerId, schema.customers.id),
        eq(schema.customers.organizationId, user.organizationId),
      ),
    )
    .leftJoin(
      schema.products,
      and(
        eq(schema.customerTransactions.productId, schema.products.id),
        eq(schema.products.organizationId, user.organizationId),
      ),
    )
    .leftJoin(
      schema.customerVehicles,
      and(
        eq(schema.customerTransactions.vehicleId, schema.customerVehicles.id),
        eq(schema.customerVehicles.organizationId, user.organizationId),
      ),
    )
    .where(
      and(
        eq(schema.businessDays.organizationId, user.organizationId),
        eq(schema.customerTransactions.transactionType, 'Credit Sale'),
      ),
    )
    .orderBy(desc(schema.customerTransactions.createdAt));
  return c.json({
    success: true,
    data: rows.map((r) => ({ ...r, customerName: r.customerName ?? 'Unknown Customer' })),
  });
});

// GET /transactions/money-movements?stationId=&from=&to=
// Money-account "payments & receipts" ledger (Phase L3/L6): discretely recorded
// money movements — collections IN, expenses OUT, supplier payments OUT —
// classified by the funding account (Cash / Bank / Owner). Cash & Bank drive the
// Cash & Bank ledger tab; Owner-funded rows drive the Owner ledger tab. Always
// EXCLUDES fuel/drawer sales (reconciled in the DSSR), so it never double-counts
// the authoritative shift/DSSR figures.
transactionsRouter.get('/money-movements', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const stationId = c.req.query('stationId');
  const from = c.req.query('from');
  const to = c.req.query('to');
  if (!stationId)
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Missing stationId' } },
      400,
    );
  if (!isAuthorizedForStation(user, { organizationId: user.organizationId, stationId })) {
    return c.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
      403,
    );
  }
  // Office Records (ADR 0005) are dated by Entry Date and classified by the
  // type of their Funding Account.
  type Bucket = 'Cash' | 'Bank' | 'Owner';
  const bucketOf = (accountType: string | null): Bucket =>
    accountType === 'CASH_IN_HAND' || accountType === 'PETTY_CASH'
      ? 'Cash'
      : accountType === 'OWNER'
        ? 'Owner'
        : 'Bank';
  const officeConds = (
    t: typeof schema.collections | typeof schema.expenses | typeof schema.supplierTransactions,
  ) => [
    eq(t.stationId, stationId),
    eq(t.organizationId, user.organizationId),
    ...(from ? [gte(t.entryDate, from)] : []),
    ...(to ? [lte(t.entryDate, to)] : []),
  ];

  const [collectionRows, expenseRows, paymentRows] = await Promise.all([
    db
      .select({
        id: schema.collections.id,
        documentNumber: schema.collections.documentNumber,
        amount: schema.collections.amount,
        accountType: schema.financialAccounts.accountType,
        createdAt: schema.collections.createdAt,
        entryDate: schema.collections.entryDate,
        customerName: schema.customers.name,
      })
      .from(schema.collections)
      .leftJoin(
        schema.financialAccounts,
        eq(schema.financialAccounts.id, schema.collections.fundingAccountId),
      )
      .leftJoin(
        schema.customers,
        and(
          eq(schema.customers.id, schema.collections.customerId),
          eq(schema.customers.organizationId, user.organizationId),
        ),
      )
      .where(and(...officeConds(schema.collections))),
    db
      .select({
        id: schema.expenses.id,
        documentNumber: schema.expenses.documentNumber,
        amount: schema.expenses.amount,
        accountType: schema.financialAccounts.accountType,
        description: schema.expenses.description,
        createdAt: schema.expenses.createdAt,
        entryDate: schema.expenses.entryDate,
        categoryName: schema.expenseCategories.name,
      })
      .from(schema.expenses)
      .leftJoin(
        schema.financialAccounts,
        eq(schema.financialAccounts.id, schema.expenses.fundingAccountId),
      )
      .leftJoin(
        schema.expenseCategories,
        eq(schema.expenseCategories.id, schema.expenses.categoryId),
      )
      .where(and(ne(schema.expenses.status, 'VOIDED'), ...officeConds(schema.expenses))),
    db
      .select({
        id: schema.supplierTransactions.id,
        documentNumber: schema.supplierTransactions.documentNumber,
        amount: schema.supplierTransactions.amount,
        accountType: schema.financialAccounts.accountType,
        notes: schema.supplierTransactions.notes,
        createdAt: schema.supplierTransactions.createdAt,
        entryDate: schema.supplierTransactions.entryDate,
        supplierName: schema.suppliers.name,
      })
      .from(schema.supplierTransactions)
      .leftJoin(
        schema.financialAccounts,
        eq(schema.financialAccounts.id, schema.supplierTransactions.fundingAccountId),
      )
      .leftJoin(
        schema.suppliers,
        and(
          eq(schema.suppliers.id, schema.supplierTransactions.supplierId),
          eq(schema.suppliers.organizationId, user.organizationId),
        ),
      )
      .where(
        and(
          eq(schema.supplierTransactions.transactionType, 'Payment'),
          ...officeConds(schema.supplierTransactions),
        ),
      ),
  ]);

  type Movement = {
    id: string;
    documentNumber: string;
    date: string;
    createdAt: any;
    account: Bucket;
    direction: 'in' | 'out';
    label: string;
    source: string;
    amount: number;
  };
  const movements: Movement[] = [];

  for (const r of collectionRows) {
    movements.push({
      id: r.id,
      documentNumber: r.documentNumber,
      date: r.entryDate,
      createdAt: r.createdAt,
      account: bucketOf(r.accountType),
      direction: 'in',
      label: r.customerName ? `Collection · ${r.customerName}` : 'Collection',
      source: 'Collection',
      amount: Number(r.amount),
    });
  }
  for (const r of expenseRows) {
    movements.push({
      id: r.id,
      documentNumber: r.documentNumber,
      date: r.entryDate,
      createdAt: r.createdAt,
      account: bucketOf(r.accountType),
      direction: 'out',
      label: r.categoryName || r.description || 'Expense',
      source: 'Expense',
      amount: Number(r.amount),
    });
  }
  for (const r of paymentRows) {
    movements.push({
      id: r.id,
      documentNumber: r.documentNumber,
      date: r.entryDate,
      createdAt: r.createdAt,
      account: bucketOf(r.accountType),
      direction: 'out',
      label: r.supplierName ? `Payment · ${r.supplierName}` : 'Supplier payment',
      source: 'Supplier Payment',
      amount: Number(r.amount),
    });
  }

  movements.sort(
    (a, b) =>
      (b.date || '').localeCompare(a.date || '') ||
      String(b.createdAt).localeCompare(String(a.createdAt)),
  );

  // Per-account opening balance = signed net (collections in − expenses/payments
  // out) for entry dates strictly before `from`, so the ledger's running
  // balance carries the historical opening instead of restarting at zero.
  // Only computed when a range start is given.
  const openings: Array<{ account: Bucket; opening: number }> = [];
  if (from) {
    const prior = (await db.execute(sql`
      SELECT fa.account_type AS "accountType", SUM(x.signed)::float8 AS total FROM (
        SELECT funding_account_id, amount AS signed FROM collections
         WHERE organization_id = ${user.organizationId} AND station_id = ${stationId}
           AND entry_date < ${from}
        UNION ALL
        SELECT funding_account_id, -amount FROM expenses
         WHERE organization_id = ${user.organizationId} AND station_id = ${stationId}
           AND entry_date < ${from} AND status <> 'VOIDED'
        UNION ALL
        SELECT funding_account_id, -amount FROM supplier_transactions
         WHERE organization_id = ${user.organizationId} AND station_id = ${stationId}
           AND entry_date < ${from} AND transaction_type = 'Payment'
      ) x
      LEFT JOIN financial_accounts fa ON fa.id = x.funding_account_id
      GROUP BY fa.account_type
    `)) as unknown as Array<{ accountType: string | null; total: number }>;
    const openMap: Record<Bucket, number> = { Cash: 0, Bank: 0, Owner: 0 };
    for (const r of prior) openMap[bucketOf(r.accountType)] += Number(r.total);
    (['Cash', 'Bank', 'Owner'] as const).forEach((account) =>
      openings.push({ account, opening: openMap[account] }),
    );
  }

  return c.json({ success: true, data: { movements, openings } });
});

// ====================================================
// INVOICING — GST tax invoices (Phase T4)
// ====================================================

// POST /transactions/sales/:id/invoice — issue a GST tax invoice for a sale.
// Idempotent: if the sale was already invoiced, the existing invoice is returned.
transactionsRouter.post(
  '/sales/:id/invoice',
  writePolicyGuard('POST /transactions/sales/:id/invoice'),
  validateParams(z.object({ id: z.string().guid() })),
  async (c) => {
    const db = c.var.db;
    const user = c.var.user;
    if (!can(user, 'reports.invoice')) {
      return c.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
        403,
      );
    }
    const saleId = c.req.param('id');

    const saleRows = await db
      .select({
        id: schema.sales.id,
        customerId: schema.sales.customerId,
        buyerDetails: schema.sales.buyerDetails,
        businessDayId: schema.sales.businessDayId,
        stationId: schema.businessDays.stationId,
        businessDate: schema.businessDays.businessDate,
        organizationId: schema.businessDays.organizationId,
      })
      .from(schema.sales)
      .innerJoin(
        schema.businessDays,
        and(
          eq(schema.sales.businessDayId, schema.businessDays.id),
          eq(schema.businessDays.organizationId, user.organizationId),
        ),
      )
      .where(eq(schema.sales.id, saleId))
      .limit(1);
    const sale = saleRows[0];
    if (!sale || sale.organizationId !== user.organizationId) {
      return c.json(
        { success: false, error: { code: 'NOT_FOUND', message: 'Sale not found' } },
        404,
      );
    }
    if (
      !isAuthorizedForStation(user, {
        organizationId: user.organizationId,
        stationId: sale.stationId,
      })
    ) {
      return c.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
        403,
      );
    }

    const items = await db
      .select({
        productId: schema.saleItems.productId,
        quantity: schema.saleItems.quantity,
        unitPrice: schema.saleItems.unitPrice,
        discountAmount: schema.saleItems.discountAmount,
        name: schema.products.name,
        taxCategory: schema.products.taxCategory,
        taxConfig: schema.products.taxConfig,
      })
      .from(schema.saleItems)
      .leftJoin(
        schema.products,
        and(
          eq(schema.products.id, schema.saleItems.productId),
          eq(schema.products.organizationId, user.organizationId),
        ),
      )
      .where(eq(schema.saleItems.saleId, saleId));
    if (items.length === 0 || items.some((item) => item.name === null)) {
      return c.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Sale has no line items or contains an unavailable Product',
          },
        },
        400,
      );
    }

    let buyer: {
      customerId: string | null;
      name: string | null;
      gstin: string | null;
      stateCode: string | null;
    } = {
      customerId: null,
      name: null,
      gstin: null,
      stateCode: null,
    };
    if (sale.customerId) {
      const cust = await readInvoiceCustomer(db, user.organizationId, sale.customerId);
      if (!cust)
        return c.json(
          { success: false, error: { code: 'NOT_FOUND', message: 'Customer not found' } },
          404,
        );
      const md = (cust?.metadata as Record<string, any>) || {};
      buyer = {
        customerId: sale.customerId,
        name: cust?.name ?? null,
        gstin: md.gstin ?? null,
        stateCode: md.stateCode ?? null,
      };
    } else if (sale.buyerDetails) {
      // Ad-hoc walk-in buyer captured on the sale (not saved to the registry).
      const bd = (sale.buyerDetails as Record<string, any>) || {};
      buyer = {
        customerId: null,
        name: bd.name ?? null,
        gstin: bd.gstin ?? null,
        stateCode: bd.stateCode ?? null,
      };
    }
    const station = await readStationLegal(db, user.organizationId, sale.stationId);
    if (!station) return stationNotFound(c);
    const legal = (station?.settings as any)?.legal || {};

    const lines = items.map((it) => {
      const tc = (it.taxConfig as Record<string, any>) || {};
      // Retail merchandise is usually MRP (tax-inclusive). Honour the product's
      // price_inclusive flag; default GST lines to inclusive when unset.
      const inclusive = it.taxCategory === 'GST' ? tc.price_inclusive !== false : false;
      return {
        productId: it.productId,
        name: it.name!,
        hsnCode: tc.hsn_code ?? null,
        taxCategory: it.taxCategory as any,
        gstRate: tc.gst_rate ?? null,
        vatRate: tc.vat_rate ?? null,
        cessRate: tc.cess ?? null,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        discount: it.discountAmount,
        inclusive,
      };
    });

    const result = await runInTransaction(db, (tx, events) =>
      new GenerateInvoice({
        invoices: new DrizzleInvoiceRepository(tx),
        sequences: new DrizzleDocumentSequenceRepository(tx),
        events,
      }).execute(
        {
          saleId,
          stationId: sale.stationId,
          businessDayId: sale.businessDayId,
          issuedDate: sale.businessDate,
          supplierGstin: legal.gstin ?? null,
          supplierStateCode: legal.stateCode ?? null,
          buyerCustomerId: buyer.customerId,
          buyerName: buyer.name,
          buyerGstin: buyer.gstin,
          buyerStateCode: buyer.stateCode,
          placeOfSupply: buyer.stateCode ?? legal.stateCode ?? null,
          lines,
        },
        buildContext(user, { stationId: sale.stationId, businessDayId: sale.businessDayId }),
      ),
    );
    return sendResult(c, result);
  },
);

// GET /transactions/invoices?stationId=&from=&to= — list issued invoices.
transactionsRouter.get('/invoices', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const stationId = c.req.query('stationId');
  const from = c.req.query('from');
  const to = c.req.query('to');
  const conds = [
    eq(schema.invoices.organizationId, user.organizationId),
    ...(stationId ? [eq(schema.invoices.stationId, stationId)] : []),
    ...(from ? [gte(schema.invoices.issuedDate, from)] : []),
    ...(to ? [lte(schema.invoices.issuedDate, to)] : []),
  ];
  const rows = await db
    .select({
      id: schema.invoices.id,
      invoiceNumber: schema.invoices.invoiceNumber,
      issuedDate: schema.invoices.issuedDate,
      saleId: schema.invoices.saleId,
      buyerName: schema.invoices.buyerName,
      buyerGstin: schema.invoices.buyerGstin,
      interState: schema.invoices.interState,
      taxableAmount: schema.invoices.taxableAmount,
      totalAmount: schema.invoices.totalAmount,
      createdAt: schema.invoices.createdAt,
    })
    .from(schema.invoices)
    .where(and(...conds))
    .orderBy(desc(schema.invoices.createdAt));
  return c.json({ success: true, data: rows });
});

// GET /transactions/invoices/:id — full invoice (for PDF / reprint).
transactionsRouter.get('/invoices/:id', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const rows = await db
    .select()
    .from(schema.invoices)
    .where(eq(schema.invoices.id, c.req.param('id')))
    .limit(1);
  const invoice = rows[0];
  if (!invoice || invoice.organizationId !== user.organizationId) {
    return c.json(
      { success: false, error: { code: 'NOT_FOUND', message: 'Invoice not found' } },
      404,
    );
  }
  return c.json({ success: true, data: invoice });
});

// GET /transactions/sales/:id/invoice — the invoice for a sale, if any.
transactionsRouter.get('/sales/:id/invoice', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const rows = await db
    .select()
    .from(schema.invoices)
    .where(eq(schema.invoices.saleId, c.req.param('id')))
    .limit(1);
  const invoice = rows[0];
  if (!invoice || invoice.organizationId !== user.organizationId) {
    return c.json(
      { success: false, error: { code: 'NOT_FOUND', message: 'No invoice for this sale' } },
      404,
    );
  }
  return c.json({ success: true, data: invoice });
});

// GET /transactions/sales?stationId=&from=&to= — non-fuel (merchandise) sales
// with their invoice status, for the Invoices workspace. Fuel sales are excluded
// (they're VAT, not GST-invoiceable here).
transactionsRouter.get('/sales', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const stationId = c.req.query('stationId');
  const from = c.req.query('from');
  const to = c.req.query('to');
  if (!stationId)
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Missing stationId' } },
      400,
    );
  if (!isAuthorizedForStation(user, { organizationId: user.organizationId, stationId })) {
    return c.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
      403,
    );
  }
  const rows = await db
    .select({
      id: schema.sales.id,
      documentNumber: schema.sales.documentNumber,
      saleType: schema.sales.saleType,
      paymentMethod: schema.sales.paymentMethod,
      customerId: schema.sales.customerId,
      subtotalAmount: schema.sales.subtotalAmount,
      taxAmount: schema.sales.taxAmount,
      totalAmount: schema.sales.totalAmount,
      createdAt: schema.sales.createdAt,
      businessDate: schema.businessDays.businessDate,
      customerName: schema.customers.name,
      invoiceId: schema.invoices.id,
      invoiceNumber: schema.invoices.invoiceNumber,
    })
    .from(schema.sales)
    .innerJoin(schema.businessDays, eq(schema.sales.businessDayId, schema.businessDays.id))
    .leftJoin(
      schema.customers,
      and(
        eq(schema.customers.id, schema.sales.customerId),
        eq(schema.customers.organizationId, user.organizationId),
      ),
    )
    .leftJoin(schema.invoices, eq(schema.invoices.saleId, schema.sales.id))
    .where(
      and(
        eq(schema.businessDays.stationId, stationId),
        eq(schema.businessDays.organizationId, user.organizationId),
        ne(schema.sales.saleType, 'Fuel'),
        ...(from ? [gte(schema.businessDays.businessDate, from)] : []),
        ...(to ? [lte(schema.businessDays.businessDate, to)] : []),
      ),
    )
    .orderBy(desc(schema.sales.createdAt));
  return c.json({ success: true, data: rows });
});

// ====================================================
// MERCHANDISE HANDOVER (walk-in bulk, per employee) — Phase T4b
// ====================================================

// POST /transactions/shifts/:id/merchandise-handover — record/replace an
// employee's itemized walk-in merchandise closing (a cash sale attributed to them).
transactionsRouter.post(
  '/shifts/:id/merchandise-handover',
  writePolicyGuard('POST /transactions/shifts/:id/merchandise-handover'),
  requireCapabilityGuard(ATTENDANT_PHONE_HANDOVER_CAPABILITY, {
    appliesTo: (u) => isAttendant(u.role),
  }),
  async (c) => {
    const db = c.var.db;
    const user = c.var.user;
    const shiftId = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));

    const shiftRows = await db
      .select({ stationId: schema.shifts.stationId })
      .from(schema.shifts)
      .where(
        and(eq(schema.shifts.id, shiftId), eq(schema.shifts.organizationId, user.organizationId)),
      )
      .limit(1);
    if (!shiftRows[0])
      return c.json(
        { success: false, error: { code: 'NOT_FOUND', message: 'Shift not found' } },
        404,
      );
    if (
      !isAuthorizedForStation(user, {
        organizationId: user.organizationId,
        stationId: shiftRows[0].stationId,
      })
    ) {
      return c.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
        403,
      );
    }

    // Attendants, and Accountants covering a pump (#301), may only record their
    // OWN merchandise handover.
    if (isHandoverSelfScoped(user.role) && body.attendantId && body.attendantId !== user.id) {
      return c.json(
        {
          success: false,
          error: { code: 'FORBIDDEN', message: 'You may record only your own handover' },
        },
        403,
      );
    }
    const attendantId = isHandoverSelfScoped(user.role) ? user.id : body.attendantId;

    const result = await runInTransaction(db, (tx, events) =>
      new RecordMerchandiseHandover({
        references: new DrizzleTenantReferenceReader(tx),
        sales: new DrizzleSaleRepository(tx),
        handovers: new DrizzleMerchandiseHandoverRepository(tx),
        stock: new DrizzleStockMovementRepository(tx),
        products: new DrizzleProductRepository(tx),
        shifts: new DrizzleShiftRepository(tx),
        businessDays: new DrizzleBusinessDayRepository(tx),
        shiftWriteGate: new DrizzleShiftWriteGateReader(tx),
        docNumbers: new TimestampDocumentNumberGenerator(),
        events,
      }).execute(
        { shiftId, attendantId, lines: body.lines ?? [], nonCashAmount: body.nonCashAmount },
        // The station is already authorized above; carrying it into the context
        // makes the core's station clause engage too rather than no-op (#243).
        buildContext(user, { stationId: shiftRows[0].stationId }),
      ),
    );
    return sendResult(c, result);
  },
);

// GET /transactions/shifts/:id/merchandise-handovers — list per-employee handovers + items.
transactionsRouter.get('/shifts/:id/merchandise-handovers', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const shiftId = c.req.param('id');

  const handovers = await db
    .select({
      id: schema.sales.id,
      attendantId: schema.sales.attendantId,
      attendantName: schema.users.fullName,
      subtotalAmount: schema.sales.subtotalAmount,
      taxAmount: schema.sales.taxAmount,
      totalAmount: schema.sales.totalAmount,
      nonCashAmount: schema.sales.nonCashAmount,
      createdAt: schema.sales.createdAt,
    })
    .from(schema.sales)
    .leftJoin(schema.users, eq(schema.users.id, schema.sales.attendantId))
    .innerJoin(schema.businessDays, eq(schema.sales.businessDayId, schema.businessDays.id))
    .where(
      and(
        eq(schema.sales.shiftId, shiftId),
        eq(schema.sales.captureMechanism, 'MERCH_HANDOVER'),
        eq(schema.businessDays.organizationId, user.organizationId),
        // An Attendant sees only their own product handover: the rest of the
        // shift's attendants are not theirs to read (#407). Office roles see all.
        ...(isAttendant(user.role) ? [eq(schema.sales.attendantId, user.id)] : []),
      ),
    )
    .orderBy(desc(schema.sales.createdAt));

  const saleIds = handovers.map((h) => h.id);
  let itemsBySale: Record<string, any[]> = {};
  if (saleIds.length > 0) {
    const items = await db
      .select({
        saleId: schema.saleItems.saleId,
        productId: schema.saleItems.productId,
        productName: schema.products.name,
        quantity: schema.saleItems.quantity,
        unitPrice: schema.saleItems.unitPrice,
        lineTotal: schema.saleItems.lineTotal,
      })
      .from(schema.saleItems)
      .leftJoin(
        schema.products,
        and(
          eq(schema.products.id, schema.saleItems.productId),
          eq(schema.products.organizationId, user.organizationId),
        ),
      )
      .where(inArray(schema.saleItems.saleId, saleIds));
    itemsBySale = items.reduce((acc: Record<string, any[]>, it) => {
      (acc[it.saleId] ||= []).push(it);
      return acc;
    }, {});
  }

  return c.json({
    success: true,
    data: handovers.map((h) => ({ ...h, items: itemsBySale[h.id] ?? [] })),
  });
});

// GET /transactions/shifts/:id/merchandise-sales — the individual (quick-entry)
// non-fuel "billed" sales for a shift: everything NOT recorded via the bulk
// merchandise handover. Shown read-only inside the handover drawer so a
// employee's full merchandise picture (bulk + billed) reconciles in one place.
transactionsRouter.get('/shifts/:id/merchandise-sales', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const shiftId = c.req.param('id');

  const rows = await db
    .select({
      id: schema.sales.id,
      documentNumber: schema.sales.documentNumber,
      attendantId: schema.sales.attendantId,
      attendantName: schema.users.fullName,
      customerId: schema.sales.customerId,
      customerName: schema.customers.name,
      buyerDetails: schema.sales.buyerDetails,
      paymentMethod: schema.sales.paymentMethod,
      totalAmount: schema.sales.totalAmount,
      createdAt: schema.sales.createdAt,
    })
    .from(schema.sales)
    .leftJoin(schema.users, eq(schema.users.id, schema.sales.attendantId))
    .leftJoin(
      schema.customers,
      and(
        eq(schema.customers.id, schema.sales.customerId),
        eq(schema.customers.organizationId, user.organizationId),
      ),
    )
    .innerJoin(schema.businessDays, eq(schema.sales.businessDayId, schema.businessDays.id))
    .where(
      and(
        eq(schema.sales.shiftId, shiftId),
        ne(schema.sales.saleType, 'Fuel'),
        ne(schema.sales.captureMechanism, 'MERCH_HANDOVER'),
        eq(schema.businessDays.organizationId, user.organizationId),
      ),
    )
    .orderBy(desc(schema.sales.createdAt));

  const saleIds = rows.map((r) => r.id);
  let itemsBySale: Record<string, any[]> = {};
  if (saleIds.length > 0) {
    const items = await db
      .select({
        saleId: schema.saleItems.saleId,
        productName: schema.products.name,
        quantity: schema.saleItems.quantity,
        lineTotal: schema.saleItems.lineTotal,
      })
      .from(schema.saleItems)
      .leftJoin(
        schema.products,
        and(
          eq(schema.products.id, schema.saleItems.productId),
          eq(schema.products.organizationId, user.organizationId),
        ),
      )
      .where(inArray(schema.saleItems.saleId, saleIds));
    itemsBySale = items.reduce((acc: Record<string, any[]>, it) => {
      (acc[it.saleId] ||= []).push(it);
      return acc;
    }, {});
  }

  return c.json({
    success: true,
    data: rows.map((r) => ({
      ...r,
      customerName: r.customerName ?? (r.buyerDetails as any)?.name ?? null,
      items: itemsBySale[r.id] ?? [],
    })),
  });
});

// DELETE /transactions/merchandise-handovers/:saleId — remove a handover (shift must be OPEN).
transactionsRouter.delete(
  '/merchandise-handovers/:saleId',
  writePolicyGuard('DELETE /transactions/merchandise-handovers/:saleId'),
  async (c) => {
    const db = c.var.db;
    const user = c.var.user;
    const saleId = c.req.param('saleId');

    const rows = await db
      .select({
        shiftStatus: schema.shifts.status,
        orgId: schema.businessDays.organizationId,
        stationId: schema.businessDays.stationId,
        capture: schema.sales.captureMechanism,
      })
      .from(schema.sales)
      .innerJoin(schema.shifts, eq(schema.shifts.id, schema.sales.shiftId))
      .innerJoin(schema.businessDays, eq(schema.sales.businessDayId, schema.businessDays.id))
      .where(eq(schema.sales.id, saleId))
      .limit(1);
    const row = rows[0];
    if (!row || row.orgId !== user.organizationId || row.capture !== 'MERCH_HANDOVER') {
      return c.json(
        { success: false, error: { code: 'NOT_FOUND', message: 'Merchandise handover not found' } },
        404,
      );
    }
    // The row's own station, from its Business Day: this delete names only a
    // sale id, so there is nothing else honest to authorize against (#247).
    if (
      !isAuthorizedForStation(user, {
        organizationId: user.organizationId,
        stationId: row.stationId,
      })
    ) {
      return c.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
        403,
      );
    }
    if (row.shiftStatus !== 'OPEN') {
      return c.json(
        {
          success: false,
          error: { code: 'INVARIANT_VIOLATION', message: 'Cannot edit after the shift is closed' },
        },
        409,
      );
    }
    await new DrizzleMerchandiseHandoverRepository(db).deleteHandoverSale(saleId);
    return c.json({ success: true, data: { id: saleId } });
  },
);

transactionsRouter.get('/shifts/:id/transactions', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const shiftId = c.req.param('id');
  // Resolve the shift within the caller's organization and authorize its
  // stored station before exposing any child records (tenant isolation).
  const shift = await db.query.shifts.findFirst({
    where: and(
      eq(schema.shifts.id, shiftId),
      eq(schema.shifts.organizationId, user.organizationId),
    ),
    columns: { id: true, stationId: true },
  });
  if (!shift) {
    return c.json(
      { success: false, error: { code: 'NOT_FOUND', message: 'Shift not found' } },
      404,
    );
  }
  if (
    !isAuthorizedForStation(user, {
      organizationId: user.organizationId,
      stationId: shift.stationId,
    })
  ) {
    return c.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
      403,
    );
  }
  // Project ONLY the columns the shift-transactions panel and close-wizard
  // totals consume (#149 / #113) — full-row selects made this payload scale
  // with every column of every table. Names are joined here (category /
  // supplier / customer) because the raw tables store only ids.
  // Stage B fuel-on-credit sales live in customer_transactions (a receivable),
  // not the collections table — surface them so totals/reconciliation/summary see them.
  const creditSales = await db
    .select({
      id: schema.customerTransactions.id,
      transactionType: schema.customerTransactions.transactionType,
      amount: schema.customerTransactions.amount,
      quantity: schema.customerTransactions.quantity,
      unitPrice: schema.customerTransactions.unitPrice,
      notes: schema.customerTransactions.notes,
      createdAt: schema.customerTransactions.createdAt,
      shiftId: schema.customerTransactions.shiftId,
      duId: schema.customerTransactions.duId,
      attendantId: schema.customerTransactions.attendantId,
      customerId: schema.customerTransactions.customerId,
      vehicleId: schema.customerTransactions.vehicleId,
      productId: schema.customerTransactions.productId,
      customerName: schema.customers.name,
      productName: schema.products.name,
      productCode: schema.products.code,
      vehicleNumber: schema.customerVehicles.registrationNumber,
    })
    .from(schema.customerTransactions)
    .leftJoin(
      schema.customers,
      and(
        eq(schema.customers.id, schema.customerTransactions.customerId),
        eq(schema.customers.organizationId, user.organizationId),
      ),
    )
    .leftJoin(
      schema.products,
      and(
        eq(schema.products.id, schema.customerTransactions.productId),
        eq(schema.products.organizationId, user.organizationId),
      ),
    )
    .leftJoin(
      schema.customerVehicles,
      and(
        eq(schema.customerVehicles.id, schema.customerTransactions.vehicleId),
        eq(schema.customerVehicles.organizationId, user.organizationId),
      ),
    )
    .where(
      and(
        eq(schema.customerTransactions.shiftId, shiftId),
        eq(schema.customerTransactions.transactionType, 'Credit Sale'),
        eq(schema.customerTransactions.referenceType, 'CREDIT_SALE'),
      ),
    );
  // `sales` has no UI consumer on this payload (fuel is metered via readings;
  // merchandise renders from the status/merch endpoints). Expenses and
  // collections are Office Records, so none has a Shift (ADR 0005, #308). All
  // three keys stay for contract stability and are always empty.
  return c.json({
    success: true,
    data: { expenses: [], collections: [], sales: [], creditSales },
  });
});

// ====================================================
// INVENTORY READ PROJECTIONS (business-day anchored)
// ====================================================

transactionsRouter.get('/inventory/status', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const stationId = c.req.query('stationId');
  if (!stationId)
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Missing stationId' } },
      400,
    );
  if (!isAuthorizedForStation(user, { organizationId: user.organizationId, stationId })) {
    return c.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
      403,
    );
  }
  // Single query: per-tank current volume (Σ stock movements) + product info.
  // Replaces the previous 1 + 2N round-trips (per-tank product + aggregate).
  const rows = await db
    .select({
      id: schema.tanks.id,
      name: schema.tanks.name,
      productId: schema.tanks.productId,
      capacity: schema.tanks.capacity,
      productName: schema.products.name,
      productCode: schema.products.code,
      productUnit: schema.products.unit,
      total: sql<string>`COALESCE(SUM(${schema.stockMovements.quantity}), 0)`,
      waitingOnDecantation: sql<boolean>`EXISTS (
        SELECT 1
        FROM decantation_tank_lines dtl
        INNER JOIN decantations d
          ON d.id = dtl.decantation_id
          AND d.organization_id = dtl.organization_id
          AND d.station_id = dtl.station_id
        WHERE dtl.tank_id = ${schema.tanks.id}
          AND dtl.organization_id = ${user.organizationId}
          AND dtl.station_id = ${stationId}
          AND d.organization_id = ${user.organizationId}
          AND d.station_id = ${stationId}
          AND dtl.status = 'PENDING_MEASUREMENT'
          AND d.status NOT IN ('DRAFT', 'DISCARDED')
      )`,
    })
    .from(schema.tanks)
    .leftJoin(
      schema.products,
      and(
        eq(schema.products.id, schema.tanks.productId),
        eq(schema.products.organizationId, user.organizationId),
      ),
    )
    .leftJoin(schema.stockMovements, eq(schema.stockMovements.tankId, schema.tanks.id))
    .where(
      and(
        eq(schema.tanks.stationId, stationId),
        eq(schema.tanks.organizationId, user.organizationId),
        eq(schema.tanks.status, 'ACTIVE'),
      ),
    )
    .groupBy(schema.tanks.id, schema.products.name, schema.products.code, schema.products.unit);

  const levels = rows.map((r) => ({
    id: r.id,
    name: r.name,
    productId: r.productId,
    productName: r.productName ?? 'Unknown',
    productCode: r.productCode ?? 'Unknown',
    productUnit: r.productUnit ?? 'L',
    capacity: Number(r.capacity),
    currentVolume: Math.max(0, Number(r.total ?? 0)),
    waitingOnDecantation: Boolean(r.waitingOnDecantation),
  }));

  // Days of cover: ONE more aggregate statement (per-tank volume sold over the
  // last 7 closed Business Days), however many tanks the Station has. It is an
  // enrichment: if the read fails the tank levels still go out, without cover.
  let cover: Record<string, { avgDailyVolume7d: number | null; daysOfCover: number | null }> = {};
  try {
    const res = await new GetTankDaysOfCover({
      reader: new DrizzleTankSalesWindowReader(db),
    }).execute(
      { stationId, tanks: levels.map((t) => ({ tankId: t.id, currentVolume: t.currentVolume })) },
      buildContext(user, { stationId }),
    );
    if (res.success) cover = res.data;
    else console.error('inventory/status: days of cover unavailable', res.error);
  } catch (error) {
    console.error('inventory/status: days of cover unavailable', error);
  }

  const enriched = levels.map((t) => ({
    ...t,
    avgDailyVolume7d: cover[t.id]?.avgDailyVolume7d ?? null,
    daysOfCover: cover[t.id]?.daysOfCover ?? null,
  }));
  return c.json({ success: true, data: enriched });
});

transactionsRouter.get('/inventory/daily-dips', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const stationId = c.req.query('stationId');
  const date = c.req.query('date') || undefined;
  if (!stationId) {
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Missing stationId' } },
      400,
    );
  }
  if (!isAuthorizedForStation(user, { organizationId: user.organizationId, stationId })) {
    return c.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
      403,
    );
  }
  const clock = await loadStationClock(db, user.organizationId, stationId);
  if (!clock) return stationNotFound(c);

  const result = await new GetDailyTankDips({
    reader: new DrizzleDailyTankDipsReader(db),
  }).execute({ stationId, businessDate: date }, buildContext(user, { stationId, ...clock }));

  return sendResult(c, result);
});

transactionsRouter.get('/inventory/items', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const stationId = c.req.query('stationId');
  if (!stationId)
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Missing stationId' } },
      400,
    );
  if (!isAuthorizedForStation(user, { organizationId: user.organizationId, stationId })) {
    return c.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
      403,
    );
  }
  // Merchandise (non-fuel) stock-on-hand. Item products are org-scoped (no tank);
  // quantity = sum of all stock movements for the product (tankId is null for items).
  const rows = await db
    .select({
      productId: schema.products.id,
      name: schema.products.name,
      code: schema.products.code,
      unit: schema.products.unit,
      productType: schema.products.productType,
      quantity: sql<string>`COALESCE((SELECT SUM(sm.quantity) FROM stock_movements sm WHERE sm.product_id = "products"."id"), 0)`,
    })
    .from(schema.products)
    .where(
      and(
        eq(schema.products.organizationId, user.organizationId),
        eq(schema.products.inventoryType, 'ITEM'),
        eq(schema.products.isActive, true),
      ),
    );
  return c.json({
    success: true,
    data: rows.map((r) => ({ ...r, quantity: Number(r.quantity) })),
  });
});

// POST /inventory/count — physical stock count / opening balance / adjustment.
// Reconciles book stock to the measured actual (tankId for fuel, productId for items).
transactionsRouter.post(
  '/inventory/count',
  writePolicyGuard('POST /transactions/inventory/count'),
  async (c) => {
    const user = c.var.user;
    if (!can(user, 'inventory.stockCount')) {
      return c.json(
        {
          success: false,
          error: { code: 'FORBIDDEN', message: 'Insufficient permissions to record a stock count' },
        },
        403,
      );
    }
    const body = await c.req.json().catch(() => ({}));
    if (
      !isAuthorizedForStation(user, {
        organizationId: user.organizationId,
        stationId: body?.stationId,
      })
    ) {
      return c.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
        403,
      );
    }
    const stockClock = await loadStationClock(c.var.db, user.organizationId, body?.stationId);
    if (!stockClock) return stationNotFound(c);
    const result = await runInTransaction(c.var.db, async (tx, events) => {
      await lockStationInventory(tx, user.organizationId, body?.stationId);
      return new RecordStockCount({
        references: new DrizzleTenantReferenceReader(tx),
        movements: new DrizzleStockMovementRepository(tx),
        variances: new DrizzleStockVarianceRepository(tx),
        tanks: new DrizzleTankRepository(tx),
        shifts: new DrizzleShiftRepository(tx),
        businessDays: new DrizzleBusinessDayRepository(tx),
        shiftWriteGate: new DrizzleShiftWriteGateReader(tx),
        events,
        decantationMeasurement: createDecantationMeasurement(tx, events),
      }).execute(body, buildContext(user, { stationId: body?.stationId, ...stockClock }));
    });
    return sendResult(c, result);
  },
);

transactionsRouter.get('/inventory/movements', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const stationId = c.req.query('stationId');
  if (!stationId)
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Missing stationId' } },
      400,
    );
  if (!isAuthorizedForStation(user, { organizationId: user.organizationId, stationId })) {
    return c.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
      403,
    );
  }
  const rows = await db
    .select({
      movement: schema.stockMovements,
      businessDate: schema.businessDays.businessDate,
      tankName: schema.tanks.name,
      productName: schema.products.name,
      productCode: schema.products.code,
      productUnit: schema.products.unit,
    })
    .from(schema.stockMovements)
    .innerJoin(schema.businessDays, eq(schema.stockMovements.businessDayId, schema.businessDays.id))
    .leftJoin(
      schema.tanks,
      and(
        eq(schema.stockMovements.tankId, schema.tanks.id),
        eq(schema.tanks.organizationId, user.organizationId),
      ),
    )
    .leftJoin(
      schema.products,
      and(
        eq(schema.stockMovements.productId, schema.products.id),
        eq(schema.products.organizationId, user.organizationId),
      ),
    )
    .where(
      and(
        eq(schema.businessDays.stationId, stationId),
        eq(schema.businessDays.organizationId, user.organizationId),
      ),
    )
    .orderBy(desc(schema.stockMovements.createdAt));
  return c.json({
    success: true,
    data: rows.map((r) => ({
      ...r.movement,
      quantity: Number(r.movement.quantity),
      businessDate: r.businessDate,
      tankName: r.tankName ?? null,
      productName: r.productName ?? 'Unknown',
      productCode: r.productCode ?? 'Unknown',
      productUnit: r.productUnit ?? null,
    })),
  });
});

transactionsRouter.get('/inventory/variances', async (c) => {
  const db = c.var.db;
  const user = c.var.user;
  const stationId = c.req.query('stationId');
  if (!stationId)
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Missing stationId' } },
      400,
    );
  if (!isAuthorizedForStation(user, { organizationId: user.organizationId, stationId })) {
    return c.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
      403,
    );
  }
  const rows = await db
    .select({
      variance: schema.stockVariances,
      businessDate: schema.businessDays.businessDate,
      tankName: schema.tanks.name,
      productName: schema.products.name,
      productCode: schema.products.code,
      productUnit: schema.products.unit,
    })
    .from(schema.stockVariances)
    .innerJoin(schema.businessDays, eq(schema.stockVariances.businessDayId, schema.businessDays.id))
    .leftJoin(
      schema.tanks,
      and(
        eq(schema.stockVariances.tankId, schema.tanks.id),
        eq(schema.tanks.organizationId, user.organizationId),
      ),
    )
    .leftJoin(
      schema.products,
      and(
        eq(schema.stockVariances.productId, schema.products.id),
        eq(schema.products.organizationId, user.organizationId),
      ),
    )
    .where(
      and(
        eq(schema.businessDays.stationId, stationId),
        eq(schema.businessDays.organizationId, user.organizationId),
      ),
    )
    .orderBy(desc(schema.stockVariances.createdAt));
  return c.json({
    success: true,
    data: rows.map((r) => ({
      ...r.variance,
      expectedQuantity: Number(r.variance.expectedQuantity),
      actualQuantity: Number(r.variance.actualQuantity),
      varianceQuantity: Number(r.variance.varianceQuantity),
      businessDate: r.businessDate,
      tankName: r.tankName ?? null,
      productName: r.productName ?? 'Unknown',
      productCode: r.productCode ?? 'Unknown',
      productUnit: r.productUnit ?? null,
    })),
  });
});
