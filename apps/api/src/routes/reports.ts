import { Hono } from 'hono';
import { z } from 'zod';
import type { DbClient } from '@pump/db';
import {
  GetAttendantHandoverReport,
  GetDecantationReport,
  GetDebtorsAgeing,
  GetCreditorsAgeing,
  GetDailyDebtorsPayables,
  GetExpenseReport,
  GetCustomerReceivable,
  GetGstr1Report,
  GetGstr3bReport,
  GetInsightsAttendantVariance,
  GetInsightsCreditHealth,
  GetInsightsExpenses,
  GetInsightsMargin,
  GetInsightsSales,
  GetPayables,
  GetPosReconciliation,
  GetCashBookReport,
  GetDayBookReport,
  GetInsightsStockLoss,
  GetIncomeReport,
  GetLedgerReport,
  GetProductSalesReport,
  GetProductPurchasesReport,
  GetProfitLossReport,
  GetReceivables,
  GetShiftCashVariance,
  GetStockStatementReport,
  GetTankVariationReport,
  GetSupplierPayable,
  WritePartyBalanceSnapshot,
} from '@pump/core';
import {
  LEDGER_TYPES,
  POS_MODES,
  can,
  redactStockLoss,
  redactStockStatementReport,
  redactTankVariationReport,
  isValidBusinessDate,
  resolveBusinessDate,
  redactDayBookReport,
  type HeadNature,
  type PosMode,
} from '@pump/shared';
import { buildContext } from '../infra/context.js';
import { validateParams } from '../utils/validator.js';
import type { AuthenticatedPrincipal } from '../infra/authenticated-principal.js';
import { DrizzleAttendantHandoverReportReader } from '../infra/repositories/attendant-report-repositories.js';
import { DrizzlePosReconciliationReader } from '../infra/repositories/pos-reconciliation-repositories.js';
import { DrizzleProfitLossReportReader } from '../infra/repositories/profit-loss-report-repositories.js';
import { DrizzleCashBookReportReader } from '../infra/repositories/cash-book-report-repositories.js';
import { DrizzleDayBookReportReader } from '../infra/repositories/day-book-report-repositories.js';
import { DrizzleExpenseReportReader } from '../infra/repositories/expense-report-repositories.js';
import { DrizzleGstr1ReportReader } from '../infra/repositories/gstr-1-report-repositories.js';
import { DrizzleGstr3bReportReader } from '../infra/repositories/gstr-3b-report-repositories.js';
import { DrizzleIncomeReportReader } from '../infra/repositories/income-report-repositories.js';
import { DrizzleShiftCashVarianceReader } from '../infra/repositories/shift-cash-variance-repositories.js';
import { DrizzleDecantationReportReader } from '../infra/repositories/decantation-report-repositories.js';
import { DrizzleDebtorsAgeingReader } from '../infra/repositories/debtors-ageing-repositories.js';
import { DrizzleCreditorsAgeingReader } from '../infra/repositories/creditors-ageing-repositories.js';
import { DrizzleDailyDebtorsPayablesReader } from '../infra/repositories/daily-debtors-payables-repositories.js';
import {
  DrizzleInsightsAttendantVarianceReader,
  DrizzleInsightsCreditHealthReader,
  DrizzleInsightsExpensesReader,
  DrizzleInsightsMarginReader,
  DrizzleInsightsStockLossReader,
} from '../infra/repositories/insights-blocks-repositories.js';
import { DrizzleInsightsSalesReader } from '../infra/repositories/insights-repositories.js';
import { DrizzleLedgerReportReader } from '../infra/repositories/ledger-report-repositories.js';
import { DrizzlePayablesReader } from '../infra/repositories/payables-repositories.js';
import { DrizzleProductSalesReportReader } from '../infra/repositories/product-sales-report-repositories.js';
import { DrizzleProductPurchasesReportReader } from '../infra/repositories/product-purchases-report-repositories.js';
import { DrizzleStockStatementReportReader } from '../infra/repositories/stock-statement-report-repositories.js';
import { DrizzleTankVariationReportReader } from '../infra/repositories/tank-variation-report-repositories.js';
import { DrizzleReceivablesReader } from '../infra/repositories/receivables-repositories.js';
import { isUuid } from '../infra/is-uuid.js';
import { requireStationRead } from '../infra/station-read-guard.js';
import { sendResult } from '../infra/send-result.js';
import { writePolicyGuard } from '../infra/write-policy-guard.js';
import { loadStationClock, stationExistsInOrg, stationNotFound } from '../infra/station-clock.js';
import { DrizzlePartyBalanceSnapshotRepository } from '../infra/repositories/party-balance-snapshot-repositories.js';
import { runInTransaction } from '../infra/transaction.js';

type Variables = {
  db: DbClient;
  user: AuthenticatedPrincipal;
};

export const reportsRouter = new Hono<{ Variables: Variables }>();

/**
 * GET /api/reports/attendant-handovers?stationId=&from=&to=&attendantId=&duId=&nonZeroOnly=
 * GET /api/reports/attendant-variance?stationId=&from=&to=&attendantId=&duId=&nonZeroOnly=
 *
 * Attendant Handover / Variance Report (R07). Read-only; gated on the
 * `reports.attendant` Role permission (Owner, Manager, Accountant).
 */
const attendantHandoverHandler = async (c: any) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'reports.attendant',
    'Insufficient permissions to view the Attendant Handover Report',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;
  const from = c.req.query('from') ?? '';
  const to = c.req.query('to') ?? '';
  const attendantId = c.req.query('attendantId') || undefined;
  const duId = c.req.query('duId') || undefined;
  const nonZeroOnly = c.req.query('nonZeroOnly') === 'true';
  const result = await new GetAttendantHandoverReport({
    reader: new DrizzleAttendantHandoverReportReader(c.var.db),
  }).execute(
    { stationId, from, to, attendantId, duId, nonZeroOnly },
    buildContext(user, { stationId }),
  );
  return sendResult(c, result);
};

reportsRouter.get('/attendant-handovers', attendantHandoverHandler);

reportsRouter.get('/attendant-variance', attendantHandoverHandler);
/**
 * GET /api/reports/decantations?stationId=&from=&to=
 *
 * Decantation Report (ticket #473, ADR 0007): tanker unloads, tank line dips,
 * per-invoice variance and chamber results (Short/Excess/not emptied/seals broken).
 * Exposes transit loss vs station loss across a Business Date range.
 * Roles: Owner, Manager, Accountant (reports.view). Read-only.
 */
reportsRouter.get('/decantations', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'reports.view',
    'Insufficient permissions to view Decantation Report',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const from = c.req.query('from') ?? '';
  const to = c.req.query('to') ?? '';

  const result = await new GetDecantationReport({
    reader: new DrizzleDecantationReportReader(c.var.db),
  }).execute({ stationId, from, to }, buildContext(user, { stationId }));

  return sendResult(c, result);
});

function parseInsightsQuery(
  c: { req: { query: (key: string) => string | undefined } },
  stationId: string,
  opts: { withFilters?: boolean } = {},
) {
  const daysParam = c.req.query('days');
  const includeDraftsParam = c.req.query('includeDrafts');
  const includeDrafts =
    includeDraftsParam === 'true' || includeDraftsParam === '1'
      ? true
      : includeDraftsParam === 'false' || includeDraftsParam === '0'
        ? false
        : includeDraftsParam === undefined
          ? undefined
          : (includeDraftsParam as unknown as boolean);

  return {
    stationId,
    days: daysParam !== undefined ? Number(daysParam) : undefined,
    from: c.req.query('from') || undefined,
    to: c.req.query('to') || undefined,
    compareFrom: c.req.query('compareFrom') || undefined,
    compareTo: c.req.query('compareTo') || undefined,
    includeDrafts,
    ...(opts.withFilters
      ? {
          productId: c.req.query('productId') || undefined,
          category: c.req.query('category') || undefined,
        }
      : {}),
  };
}

/**
 * GET /api/reports/insights/sales?stationId=&days=7|14|30|90
 *   or ?stationId=&from=&to=&compareFrom=&compareTo=&includeDrafts=&productId=&category=
 *
 * The Insights sales block: trend, product/category breakdown, day-of-week
 * averages and Shift performance over either the last `days` CLOSED Business
 * Days or an explicit `from`/`to` range. Read-only, sealed data only by
 * default (draft days included and marked when `includeDrafts=true`),
 * aggregated in one SQL statement — see the reader.
 */
reportsRouter.get('/insights/sales', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(c, 'reports.view', 'Insufficient permissions to view Insights');
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const result = await new GetInsightsSales({
    reader: new DrizzleInsightsSalesReader(c.var.db),
  }).execute(
    parseInsightsQuery(c, stationId, { withFilters: true }),
    buildContext(user, { stationId }),
  );

  return sendResult(c, result);
});

/**
 * GET /api/reports/receivables?stationId=
 *
 * What customers owe, settled FIFO and aged from each debit's Business Date to
 * the Current Business Date: total, aging split and a row per customer that owes
 * (largest first, capped). ONE aggregate statement whatever the number of
 * customers or ledger entries (the station lookup for the clock is the only
 * other read). Open to the Roles that see the Money tab.
 *
 * Organization-wide: a customer is an Organization-level party and so is its
 * balance (the customers list's `currentBalance`), so the figures cover the
 * customer's whole ledger across stations, not one station's slice. The station
 * only gates access and supplies the timezone and Day Start the age is measured
 * with.
 */
reportsRouter.get('/receivables', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'accounts.manage',
    'Insufficient permissions to view receivables',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const clock = await loadStationClock(c.var.db, user.organizationId, stationId);
  if (!clock) return stationNotFound(c);
  const result = await new GetReceivables(new DrizzleReceivablesReader(c.var.db)).execute(
    { stationId },
    buildContext(user, { stationId, ...clock }),
  );
  return sendResult(c, result);
});

/** Sundry Debtors with Ageing (R09). */
reportsRouter.get('/debtors-ageing', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'accounts.manage',
    'Insufficient permissions to view debtors ageing',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const customerId = c.req.query('customerId') || undefined;
  if (customerId && !isUuid(customerId)) {
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid customer ID' } },
      400,
    );
  }
  const customerType = c.req.query('customerType') || undefined;
  if (customerType && !['Regular', 'Credit', 'Fleet'].includes(customerType)) {
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid customer type' } },
      400,
    );
  }
  const bucket = c.req.query('bucket') || undefined;
  if (bucket && !['0-30', '31-60', '61-90', '90+'].includes(bucket)) {
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid ageing bucket' } },
      400,
    );
  }
  const overLimitRaw = c.req.query('overLimit');
  if (overLimitRaw && overLimitRaw !== 'true' && overLimitRaw !== 'false') {
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid overLimit filter' } },
      400,
    );
  }

  const clock = await loadStationClock(c.var.db, user.organizationId, stationId);
  if (!clock) return stationNotFound(c);
  const result = await new GetDebtorsAgeing(new DrizzleDebtorsAgeingReader(c.var.db)).execute(
    {
      stationId,
      asOf: c.req.query('asOf') || undefined,
      customerId,
      customerType: customerType as 'Regular' | 'Credit' | 'Fleet' | undefined,
      bucket: bucket as '0-30' | '31-60' | '61-90' | '90+' | undefined,
      overLimit: overLimitRaw === 'true' ? true : overLimitRaw === 'false' ? false : undefined,
    },
    buildContext(user, { stationId, ...clock }),
  );
  return sendResult(c, result);
});

/** Sundry Creditors with Ageing (R10). */
reportsRouter.get('/creditors-ageing', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'accounts.manage',
    'Insufficient permissions to view creditors ageing',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const supplierId = c.req.query('supplierId') || undefined;
  if (supplierId && !isUuid(supplierId)) {
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid supplier ID' } },
      400,
    );
  }
  const bucket = c.req.query('bucket') || undefined;
  if (bucket && !['0-30', '31-60', '61-90', '90+'].includes(bucket)) {
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid ageing bucket' } },
      400,
    );
  }

  const clock = await loadStationClock(c.var.db, user.organizationId, stationId);
  if (!clock) return stationNotFound(c);
  const result = await new GetCreditorsAgeing(new DrizzleCreditorsAgeingReader(c.var.db)).execute(
    {
      stationId,
      asOf: c.req.query('asOf') || undefined,
      supplierId,
      bucket: bucket as '0-30' | '31-60' | '61-90' | '90+' | undefined,
    },
    buildContext(user, { stationId, ...clock }),
  );
  return sendResult(c, result);
});

/** Daily Debtors & Payables Statement (R18). */
reportsRouter.get('/daily-debtors-payables', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'accounts.manage',
    'Insufficient permissions to view daily debtors and payables',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const customerId = c.req.query('customerId') || undefined;
  if (customerId && !isUuid(customerId)) {
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid customer ID' } },
      400,
    );
  }
  const supplierId = c.req.query('supplierId') || undefined;
  if (supplierId && !isUuid(supplierId)) {
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid supplier ID' } },
      400,
    );
  }

  const clock = await loadStationClock(c.var.db, user.organizationId, stationId);
  if (!clock) return stationNotFound(c);

  const result = await runInTransaction(c.var.db, (tx, events) => {
    const snapshots = new DrizzlePartyBalanceSnapshotRepository(tx);
    return new GetDailyDebtorsPayables({
      reader: new DrizzleDailyDebtorsPayablesReader(tx),
      snapshots,
      snapshotReader: snapshots,
      events,
    }).execute(
      {
        stationId,
        from: c.req.query('from') || undefined,
        to: c.req.query('to') || undefined,
        customerId,
        supplierId,
      },
      buildContext(user, { stationId, ...clock }),
    );
  });
  return sendResult(c, result);
});

/**
 * GET /api/reports/receivables/:customerId?stationId=
 *
 * One customer's receivable plus how they pay: last payment, usually-pays-in,
 * this month's credit vs paid and vehicle spend. One aggregate statement.
 * Organization-wide like the list. A customer outside the caller's Organization,
 * or an id that is not a uuid, is a 404.
 */
reportsRouter.get('/receivables/:customerId', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'accounts.manage',
    'Insufficient permissions to view receivables',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const customerId = c.req.param('customerId');
  if (!isUuid(customerId)) {
    return c.json(
      { success: false, error: { code: 'NOT_FOUND', message: 'Customer not found' } },
      404,
    );
  }

  const clock = await loadStationClock(c.var.db, user.organizationId, stationId);
  if (!clock) return stationNotFound(c);
  const result = await new GetCustomerReceivable(new DrizzleReceivablesReader(c.var.db)).execute(
    { stationId, customerId },
    buildContext(user, { stationId, ...clock }),
  );
  return sendResult(c, result);
});

/**
 * GET /api/reports/insights/attendant-variance?stationId=&days=7|30|90
 *   or ?stationId=&from=&to=&compareFrom=&compareTo=&includeDrafts=
 *
 * Cash variance by Attendant (the attendant level of the two-level drawer
 * variance, ADR 0005) from the Drawers of closed Shift Summaries. Gated on the
 * `reports.attendant` Role permission.
 */
reportsRouter.get('/insights/attendant-variance', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'reports.attendant',
    'Insufficient permissions to view the Attendant Handover Report',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const result = await new GetInsightsAttendantVariance({
    reader: new DrizzleInsightsAttendantVarianceReader(c.var.db),
  }).execute(parseInsightsQuery(c, stationId), buildContext(user, { stationId }));

  return sendResult(c, result);
});

/**
 * GET /api/reports/insights/stock-loss?stationId=&days=7|30|90
 *   or ?stationId=&from=&to=&compareFrom=&compareTo=&includeDrafts=
 *
 * Tank Dip variance against book stock per tank over the range's closed days:
 * litres, share of litres sold, rupees at cost basis, within / outside tolerance.
 */
reportsRouter.get('/insights/stock-loss', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(c, 'reports.view', 'Insufficient permissions to view Insights');
  if (scope instanceof Response) return scope;
  const { stationId } = scope;
  const clock = await loadStationClock(c.var.db, user.organizationId, stationId);
  if (!clock) return stationNotFound(c);

  const result = await new GetInsightsStockLoss({
    reader: new DrizzleInsightsStockLossReader(c.var.db),
  }).execute(parseInsightsQuery(c, stationId), buildContext(user, { stationId, ...clock }));

  return sendResult(
    c,
    result.success ? { ...result, data: redactStockLoss(result.data, user) } : result,
  );
});

/**
 * GET /api/reports/insights/credit-health?stationId=&days=7|30|90
 *   or ?stationId=&from=&to=&compareFrom=&compareTo=&includeDrafts=
 *
 * Credit Sales given (Business Date) vs Collections received (Entry Date) over
 * the range, daily trend, receivable aging checkpoints over time, the change
 * in receivables and the credit share of sales.
 */
reportsRouter.get('/insights/credit-health', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(c, 'reports.view', 'Insufficient permissions to view Insights');
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const result = await new GetInsightsCreditHealth({
    reader: new DrizzleInsightsCreditHealthReader(c.var.db),
  }).execute(parseInsightsQuery(c, stationId), buildContext(user, { stationId }));

  return sendResult(c, result);
});

/**
 * GET /api/reports/insights/margin?stationId=&days=7|30|90
 *   or ?stationId=&from=&to=&compareFrom=&compareTo=&includeDrafts=
 *
 * Owner-only gross margin Insights block (`finance.viewMargin`). Reads sealed
 * DSSR `pnl` and `pnl.byProduct` across current and comparison ranges in one
 * SQL statement.
 */
reportsRouter.get('/insights/margin', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'finance.viewMargin',
    'Insufficient permissions to view margin Insights',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const result = await new GetInsightsMargin({
    reader: new DrizzleInsightsMarginReader(c.var.db),
  }).execute(parseInsightsQuery(c, stationId), buildContext(user, { stationId }));

  return sendResult(c, result);
});

/**
 * GET /api/reports/insights/expenses?stationId=&days=7|30|90
 *   or ?stationId=&from=&to=&compareFrom=&compareTo=&includeDrafts=
 *
 * Non-voided expenses grouped by category over Entry Date (Office Records,
 * ADR 0005), paired with the expense ratio against closed Business Day sales.
 */
reportsRouter.get('/insights/expenses', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(c, 'reports.view', 'Insufficient permissions to view Insights');
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const result = await new GetInsightsExpenses({
    reader: new DrizzleInsightsExpensesReader(c.var.db),
  }).execute(parseInsightsQuery(c, stationId), buildContext(user, { stationId }));

  return sendResult(c, result);
});

/**
 * GET /api/reports/payables?stationId=
 *
 * What the Station owes its suppliers, settled FIFO (a Supplier Payment
 * settles the oldest Purchase first): total, this month's purchased vs paid and
 * a row per supplier that is owed money (largest first, capped) with its unpaid
 * Purchase count and oldest unpaid date. ONE aggregate statement whatever the
 * number of suppliers or ledger entries (the station lookup for the clock is the
 * only other read). Open to the Roles that see the Money tab. No due dates:
 * suppliers carry no payment terms.
 *
 * Per Station (#575), like the suppliers list's `currentBalance` read with a
 * `stationId`: only that Station's supplier ledger counts, because each pump
 * has its own account with its OMC. The Station also supplies the timezone and
 * Day Start the month and age are measured with. An org-wide view is out of
 * scope; no caller needs one.
 */
reportsRouter.get('/payables', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'accounts.manage',
    'Insufficient permissions to view payables',
  );
  if (scope instanceof Response) return scope;
  if (!can(user, 'purchases.viewCosts')) {
    return c.json(
      {
        success: false,
        error: { code: 'FORBIDDEN', message: 'Insufficient permissions to view payables' },
      },
      403,
    );
  }
  const { stationId } = scope;

  const clock = await loadStationClock(c.var.db, user.organizationId, stationId);
  if (!clock) return stationNotFound(c);
  const result = await new GetPayables(new DrizzlePayablesReader(c.var.db)).execute(
    { stationId },
    buildContext(user, { stationId, ...clock }),
  );
  return sendResult(c, result);
});

/**
 * GET /api/reports/payables/:supplierId?stationId=
 *
 * One supplier's payable at this Station (NET balance: negative = paid ahead),
 * last payment, this month's purchased vs paid and purchases by product, all
 * from the Station's own ledger with that supplier. One aggregate statement. A supplier outside the caller's Organization, or an id that is not
 * a uuid, is a 404.
 */
reportsRouter.get('/payables/:supplierId', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'accounts.manage',
    'Insufficient permissions to view payables',
  );
  if (scope instanceof Response) return scope;
  if (!can(user, 'purchases.viewCosts')) {
    return c.json(
      {
        success: false,
        error: { code: 'FORBIDDEN', message: 'Insufficient permissions to view payables' },
      },
      403,
    );
  }
  const { stationId } = scope;

  const supplierId = c.req.param('supplierId');
  if (!isUuid(supplierId)) {
    return c.json(
      { success: false, error: { code: 'NOT_FOUND', message: 'Supplier not found' } },
      404,
    );
  }

  const clock = await loadStationClock(c.var.db, user.organizationId, stationId);
  if (!clock) return stationNotFound(c);
  const result = await new GetSupplierPayable(new DrizzlePayablesReader(c.var.db)).execute(
    { stationId, supplierId },
    buildContext(user, { stationId, ...clock }),
  );
  return sendResult(c, result);
});

const partyBalanceSnapshotParams = z.object({
  businessDate: z.string().refine(isValidBusinessDate, 'Invalid Business Date'),
});

/** Lazily creates and returns the station party balance snapshot for a past Business Date. */
reportsRouter.post(
  '/party-balance-snapshot/:businessDate',
  writePolicyGuard('POST /reports/party-balance-snapshot/:businessDate'),
  validateParams(partyBalanceSnapshotParams),
  async (c) => {
    const user = c.var.user;
    const scope = requireStationRead(c, 'reports.view', 'Insufficient permissions to view reports');
    if (scope instanceof Response) return scope;
    const { stationId } = scope;
    const businessDate = c.req.valid('param').businessDate;
    const clock = await loadStationClock(c.var.db, user.organizationId, stationId);
    if (!clock) return stationNotFound(c);
    const currentBusinessDate = resolveBusinessDate({
      now: new Date(),
      timeZone: clock.timeZone,
      dayStartsAt: clock.businessDayStartsAt,
    });
    if (businessDate >= currentBusinessDate) {
      return c.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Party balance snapshots may be created only for past dates',
          },
        },
        400,
      );
    }
    const result = await runInTransaction(c.var.db, (tx, events) => {
      const snapshots = new DrizzlePartyBalanceSnapshotRepository(tx);
      return new WritePartyBalanceSnapshot({ snapshots, reader: snapshots, events }).execute(
        { stationId, businessDate },
        buildContext(user, { stationId, ...clock }),
      );
    });
    return sendResult(c, result);
  },
);

/**
 * GET /api/reports/gstr-1?stationId=&from=&to=
 *
 * GSTR-1 first version (R14, #751): B2B, B2C small, HSN and document summaries
 * for GST sales; fuel excluded. Read-only;
 * roles: Owner, Manager, Accountant (`reports.view`).
 */
reportsRouter.get('/gstr-1', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'reports.view',
    'Insufficient permissions to view GSTR-1 Report',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;
  const result = await new GetGstr1Report({
    reader: new DrizzleGstr1ReportReader(c.var.db),
  }).execute(
    {
      stationId,
      from: c.req.query('from') ?? '',
      to: c.req.query('to') ?? '',
    },
    buildContext(user, { stationId }),
  );
  return sendResult(c, result);
});

/**
 * GET /api/reports/gstr-3b?stationId=&from=&to=
 *
 * GSTR-3B first version (R15, #752): outward GST + product-purchase ITC +
 * payment per head. Read-only; roles: Owner, Manager,
 * Accountant (`reports.view` + `purchases.viewCosts`).
 */
reportsRouter.get('/gstr-3b', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'reports.view',
    'Insufficient permissions to view GSTR-3B Report',
  );
  if (scope instanceof Response) return scope;
  if (!can(user, 'purchases.viewCosts')) {
    return c.json(
      {
        success: false,
        error: {
          code: 'FORBIDDEN',
          message: 'Insufficient permissions to view GSTR-3B Report',
        },
      },
      403,
    );
  }
  const { stationId } = scope;
  const result = await new GetGstr3bReport({
    reader: new DrizzleGstr3bReportReader(c.var.db),
  }).execute(
    {
      stationId,
      from: c.req.query('from') ?? '',
      to: c.req.query('to') ?? '',
    },
    buildContext(user, { stationId }),
  );
  return sendResult(c, result);
});

/**
 * GET /api/reports/product-purchases?stationId=&from=&to=&supplierId=&productId=&category=
 *
 * Product-wise Purchases report (R02, #750). Read-only; roles: Owner, Manager,
 * Accountant (`reports.view`) plus `purchases.viewCosts`.
 */
reportsRouter.get('/product-purchases', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'reports.view',
    'Insufficient permissions to view Product-wise Purchases Report',
  );
  if (scope instanceof Response) return scope;
  if (!can(user, 'purchases.viewCosts')) {
    return c.json(
      {
        success: false,
        error: {
          code: 'FORBIDDEN',
          message: 'Insufficient permissions to view Product-wise Purchases Report',
        },
      },
      403,
    );
  }
  const { stationId } = scope;
  const result = await new GetProductPurchasesReport({
    reader: new DrizzleProductPurchasesReportReader(c.var.db),
  }).execute(
    {
      stationId,
      from: c.req.query('from') ?? '',
      to: c.req.query('to') ?? '',
      supplierId: c.req.query('supplierId') || undefined,
      productId: c.req.query('productId') || undefined,
      category: c.req.query('category') || undefined,
    },
    buildContext(user, { stationId }),
  );
  return sendResult(c, result);
});

/**
 * GET /api/reports/product-sales?stationId=&from=&to=&category=&productId=&shiftId=&nozzleId=&attendantId=
 *
 * Product-wise Sales report (R01, #735). Read-only; roles: Owner, Manager,
 * Accountant (`reports.view`).
 */
reportsRouter.get('/product-sales', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'reports.view',
    'Insufficient permissions to view Product-wise Sales Report',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const from = c.req.query('from') ?? '';
  const to = c.req.query('to') ?? '';
  const category = c.req.query('category') || undefined;
  const productId = c.req.query('productId') || undefined;
  const shiftId = c.req.query('shiftId') || undefined;
  const nozzleId = c.req.query('nozzleId') || undefined;
  const attendantId = c.req.query('attendantId') || undefined;

  const result = await new GetProductSalesReport({
    reader: new DrizzleProductSalesReportReader(c.var.db),
  }).execute(
    { stationId, from, to, category, productId, shiftId, nozzleId, attendantId },
    buildContext(user, { stationId }),
  );

  return sendResult(c, result);
});

/**
 * GET /api/reports/expense?stationId=&from=&to=&headId=&type=&fundingAccountId=
 *
 * Expense Report (R12, #747): Expenses by head with per-head subtotals,
 * Direct / Indirect / Grand totals, Funding Account totals, and filters.
 * Office Records are scoped by inclusive Entry Date.
 * Read-only; roles: Owner, Manager, Accountant (`reports.view`).
 */
reportsRouter.get('/expense', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'reports.view',
    'Insufficient permissions to view Expense Report',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const type = c.req.query('type') || undefined;
  const result = await new GetExpenseReport({
    reader: new DrizzleExpenseReportReader(c.var.db),
  }).execute(
    {
      stationId,
      from: c.req.query('from') ?? '',
      to: c.req.query('to') ?? '',
      headId: c.req.query('headId') || undefined,
      type: type as HeadNature | undefined,
      fundingAccountId: c.req.query('fundingAccountId') || undefined,
    },
    buildContext(user, { stationId }),
  );

  return sendResult(c, result);
});

/**
 * GET /api/reports/income?stationId=&from=&to=&headId=&type=&fundingAccountId=
 *
 * Income Report (R13, #748): Income by head with taxable, GST and total;
 * Direct / Indirect / Grand totals, Funding Account totals, and filters.
 * Office Records are scoped by inclusive Entry Date.
 * Read-only; roles: Owner, Manager, Accountant (`reports.view`).
 */
reportsRouter.get('/income', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'reports.view',
    'Insufficient permissions to view Income Report',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const type = c.req.query('type') || undefined;
  const result = await new GetIncomeReport({
    reader: new DrizzleIncomeReportReader(c.var.db),
  }).execute(
    {
      stationId,
      from: c.req.query('from') ?? '',
      to: c.req.query('to') ?? '',
      headId: c.req.query('headId') || undefined,
      type: type as HeadNature | undefined,
      fundingAccountId: c.req.query('fundingAccountId') || undefined,
    },
    buildContext(user, { stationId }),
  );

  return sendResult(c, result);
});

/**
 * GET /api/reports/stock-statement?stationId=&from=&to=&category=&productId=&lowStockOnly=
 *
 * Stock Statement (period) report (R03, #737). Read-only; roles: Owner,
 * Manager, Accountant (`reports.view`).
 */
reportsRouter.get('/stock-statement', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'reports.view',
    'Insufficient permissions to view Stock Statement Report',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const from = c.req.query('from') ?? '';
  const to = c.req.query('to') ?? '';
  const category = c.req.query('category') || undefined;
  const productId = c.req.query('productId') || undefined;
  const lowStockParam = c.req.query('lowStockOnly');
  const lowStockOnly = lowStockParam === 'true' || lowStockParam === '1' ? true : undefined;

  const result = await new GetStockStatementReport({
    reader: new DrizzleStockStatementReportReader(c.var.db),
  }).execute(
    { stationId, from, to, category, productId, lowStockOnly },
    buildContext(user, { stationId }),
  );

  return sendResult(
    c,
    result.success ? { ...result, data: redactStockStatementReport(result.data, user) } : result,
  );
});

/**
 * GET /api/reports/tank-variation?stationId=&from=&to=&tankId=&productId=
 * Fuel Tank Stock & Variation Register (R04, #736).
 */
reportsRouter.get('/tank-variation', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'reports.view',
    'Insufficient permissions to view Tank Variation Report',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;
  const from = c.req.query('from') ?? '';
  const to = c.req.query('to') ?? '';
  const tankId = c.req.query('tankId') || undefined;
  const productId = c.req.query('productId') || undefined;
  const result = await new GetTankVariationReport({
    reader: new DrizzleTankVariationReportReader(c.var.db),
  }).execute({ stationId, from, to, tankId, productId }, buildContext(user, { stationId }));
  return sendResult(
    c,
    result.success ? { ...result, data: redactTankVariationReport(result.data, user) } : result,
  );
});

/**
 * GET /api/reports/shift-cash-variance?stationId=&from=&to=&shiftId=&attendantId=&duId=&varianceOnly=
 *
 * Shift Cash Variance Report (R06, #742). Read-only; roles: Owner, Manager,
 * Accountant (`reports.view`).
 */
reportsRouter.get('/shift-cash-variance', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'reports.view',
    'Insufficient permissions to view Shift Cash Variance Report',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const from = c.req.query('from') ?? '';
  const to = c.req.query('to') ?? '';
  const shiftId = c.req.query('shiftId') || undefined;
  const attendantId = c.req.query('attendantId') || undefined;
  const duId = c.req.query('duId') || undefined;
  const varianceOnlyParam = c.req.query('varianceOnly');
  const varianceOnly = varianceOnlyParam === 'true' || varianceOnlyParam === '1' ? true : undefined;

  const result = await new GetShiftCashVariance({
    reader: new DrizzleShiftCashVarianceReader(c.var.db),
  }).execute(
    { stationId, from, to, shiftId, attendantId, duId, varianceOnly },
    buildContext(user, { stationId }),
  );

  return sendResult(c, result);
});

/**
 * GET /api/reports/pos-reconciliation?stationId=&from=&to=&settledTo=&mode=&terminalId=
 *
 * POS Collection & Reconciliation Report (R08, #743). Read-only; roles: Owner,
 * Manager, Accountant (`reports.view`).
 */
reportsRouter.get('/pos-reconciliation', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'reports.view',
    'Insufficient permissions to view POS Collection & Reconciliation Report',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const from = c.req.query('from') ?? '';
  const to = c.req.query('to') ?? '';
  const settledTo = c.req.query('settledTo') || undefined;
  const modeParam = c.req.query('mode') || undefined;
  const mode =
    modeParam && (POS_MODES as readonly string[]).includes(modeParam)
      ? (modeParam as PosMode)
      : undefined;
  const terminalId = c.req.query('terminalId') || undefined;

  const result = await new GetPosReconciliation({
    reader: new DrizzlePosReconciliationReader(c.var.db),
  }).execute(
    { stationId, from, to, settledTo, mode, terminalId },
    buildContext(user, { stationId }),
  );

  return sendResult(c, result);
});

/** R05 Cash Book: cash ledger balances by station calendar Entry Date. */
reportsRouter.get('/cash-book', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(c, 'reports.view', 'Insufficient permissions to view Cash Book');
  if (scope instanceof Response) return scope;
  const result = await new GetCashBookReport(new DrizzleCashBookReportReader(c.var.db)).execute(
    {
      stationId: scope.stationId,
      from: c.req.query('from') ?? '',
      to: c.req.query('to') ?? '',
      accountId: c.req.query('accountId') || undefined,
      entryType: c.req.query('entryType') as import('@pump/shared').CashBookEntryType | undefined,
      voucherType: c.req.query('voucherType') as
        | import('@pump/shared').CashBookVoucherType
        | undefined,
    },
    buildContext(user, { stationId: scope.stationId }),
  );
  return sendResult(c, result);
});

/** R11 Ledger Report: one ledger with period opening, running balance and closing. */
reportsRouter.get('/ledger', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(c, 'reports.view', 'Insufficient permissions to view Ledger');
  if (scope instanceof Response) return scope;

  const ledgerType = LEDGER_TYPES.find((type) => type === (c.req.query('ledgerType') ?? ''));
  const ledgerId = c.req.query('ledgerId') ?? '';
  const from = c.req.query('from') ?? '';
  const to = c.req.query('to') ?? '';

  if (!isUuid(scope.stationId)) {
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid stationId' } },
      400,
    );
  }
  if (!ledgerType) {
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid ledgerType' } },
      400,
    );
  }
  if (!isUuid(ledgerId)) {
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid ledgerId' } },
      400,
    );
  }
  if (!isValidBusinessDate(from) || !isValidBusinessDate(to) || from > to) {
    return c.json(
      {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'from and to must be valid YYYY-MM-DD dates, with from <= to',
        },
      },
      400,
    );
  }
  if (
    (ledgerType === 'supplier' || ledgerType === 'account') &&
    !can(user, 'purchases.viewCosts')
  ) {
    return c.json(
      {
        success: false,
        error: { code: 'FORBIDDEN', message: 'Insufficient permissions to view this ledger' },
      },
      403,
    );
  }
  if (!(await stationExistsInOrg(c.var.db, user.organizationId, scope.stationId))) {
    return c.json(
      { success: false, error: { code: 'FORBIDDEN', message: 'No access to this station' } },
      403,
    );
  }

  const result = await new GetLedgerReport(new DrizzleLedgerReportReader(c.var.db)).execute(
    { stationId: scope.stationId, ledgerType, ledgerId, from, to },
    buildContext(user, { stationId: scope.stationId }),
  );
  return sendResult(c, result);
});

/** R17 Day Book: every voucher for one sales-day/calendar-date join. */
reportsRouter.get('/day-book', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(c, 'reports.view', 'Insufficient permissions to view Day Book');
  if (scope instanceof Response) return scope;
  const date = c.req.query('date') ?? '';
  if (!isValidBusinessDate(date)) {
    return c.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid Day Book date' } },
      400,
    );
  }
  const clock = await loadStationClock(c.var.db, user.organizationId, scope.stationId);
  if (!clock) return stationNotFound(c);
  const voucherParam = c.req.query('voucherType') || undefined;
  const result = await new GetDayBookReport(new DrizzleDayBookReportReader(c.var.db)).execute(
    {
      stationId: scope.stationId,
      date,
      voucherType: voucherParam,
      party: c.req.query('party') || undefined,
      accountId: c.req.query('accountId') || undefined,
      accountName: c.req.query('accountName') || undefined,
    },
    buildContext(user, { stationId: scope.stationId, ...clock }),
  );
  if (result.success && !can(user, 'purchases.viewCosts')) {
    return sendResult(c, { ...result, data: redactDayBookReport(result.data, user) });
  }
  return sendResult(c, result);
});

/**
 * GET /api/reports/profit-loss?stationId=&from=&to=
 *
 * Profit & Loss statement report (R16, #749). Read-only; Owner-only
 * (`finance.viewProfitLoss`).
 */
reportsRouter.get('/profit-loss', async (c) => {
  const user = c.var.user;
  const scope = requireStationRead(
    c,
    'finance.viewProfitLoss',
    'Insufficient permissions to view Profit & Loss',
  );
  if (scope instanceof Response) return scope;
  const { stationId } = scope;

  const from = c.req.query('from') ?? '';
  const to = c.req.query('to') ?? '';

  const result = await new GetProfitLossReport({
    reader: new DrizzleProfitLossReportReader(c.var.db),
  }).execute({ stationId, from, to }, buildContext(user, { stationId }));

  return sendResult(c, result);
});
