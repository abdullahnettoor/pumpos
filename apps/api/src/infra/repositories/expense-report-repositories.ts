import { and, sql, eq, gte, isNull, lte, ne, or } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { schema, type DbClient } from '@pump/db';
import type { ExpenseReportReader, ExpenseReportSource, ExpenseReportSourceLine } from '@pump/core';
import { categoryKindOf, HANDOVER_CASH_DRAWER_SOURCE, num } from '@pump/shared';

const FALLBACK_HEAD = 'General';
const FALLBACK_ACCOUNT = 'Funding account';

/** Internal consumption follows the Business Day and only becomes reportable at close. */
function ownUseLines(org: string, station: string, from: string, to: string) {
  const { handoverExpenses: e, shifts: s, businessDays: d, expenseCategories: c } = schema;
  return new QueryBuilder()
    .select({
      id: e.id,
      date: d.businessDate,
      headId: e.categoryId,
      head: c.name,
      type: c.kind,
      legacyType: c.nature,
      payee: sql<string>`concat_ws(' · ',${e.vehicleNumber},${e.note})`,
      accountId: sql<string>`null::uuid`,
      account: sql<string>`null::text`,
      amount: e.amount,
      mode: e.mode,
    })
    .from(e)
    .innerJoin(
      s,
      and(
        eq(s.id, e.shiftId),
        eq(s.organizationId, org),
        eq(s.stationId, station),
        or(eq(s.status, 'CLOSED'), eq(s.status, 'LOCKED')),
      ),
    )
    .innerJoin(
      d,
      and(eq(d.id, s.businessDayId), eq(d.organizationId, org), eq(d.stationId, station)),
    )
    .innerJoin(c, and(eq(c.id, e.categoryId), eq(c.organizationId, org)))
    .where(
      and(
        eq(e.organizationId, org),
        eq(e.stationId, station),
        eq(e.mode, 'STOCK_OWN_USE'),
        gte(d.businessDate, from),
        lte(d.businessDate, to),
      ),
    );
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

/** Drizzle reads operational Expenses; filtering, totals and subtotals stay in `@pump/core`. */
export class DrizzleExpenseReportReader implements ExpenseReportReader {
  constructor(private readonly db: DbClient) {}

  async read(query: {
    organizationId: string;
    stationId: string;
    from: string;
    to: string;
  }): Promise<ExpenseReportSource> {
    const rows = await this.db
      .select({
        id: schema.expenses.id,
        date: schema.expenses.entryDate,
        headId: schema.expenses.categoryId,
        head: schema.expenseCategories.name,
        type: schema.expenseCategories.kind,
        legacyType: schema.expenseCategories.nature,
        payee: schema.expenses.description,
        accountId: schema.expenses.fundingAccountId,
        account: schema.financialAccounts.name,
        amount: schema.expenses.amount,
        mode: sql<
          'CASH_DRAWER' | 'STOCK_OWN_USE' | null
        >`case when ${schema.expenses.metadata}->>'source' = ${HANDOVER_CASH_DRAWER_SOURCE} then 'CASH_DRAWER' end`,
      })
      .from(schema.expenses)
      .leftJoin(
        schema.expenseCategories,
        and(
          eq(schema.expenseCategories.id, schema.expenses.categoryId),
          eq(schema.expenseCategories.organizationId, query.organizationId),
        ),
      )
      .leftJoin(
        schema.financialAccounts,
        and(
          eq(schema.financialAccounts.id, schema.expenses.fundingAccountId),
          eq(schema.financialAccounts.organizationId, query.organizationId),
          or(
            eq(schema.financialAccounts.stationId, query.stationId),
            isNull(schema.financialAccounts.stationId),
          ),
        ),
      )
      .where(
        and(
          eq(schema.expenses.organizationId, query.organizationId),
          eq(schema.expenses.stationId, query.stationId),
          gte(schema.expenses.entryDate, query.from),
          lte(schema.expenses.entryDate, query.to),
          ne(schema.expenses.status, 'VOIDED'),
        ),
      )
      .unionAll(ownUseLines(query.organizationId, query.stationId, query.from, query.to));

    const entries: ExpenseReportSourceLine[] = rows.map((row) => ({
      id: row.id,
      date: row.date,
      headId: row.headId,
      head: text(row.head, FALLBACK_HEAD),
      type: categoryKindOf(row.type ?? row.legacyType),
      payee: text(row.payee),
      ...(row.mode ? { mode: row.mode } : {}),
      accountId: row.accountId ?? '',
      account: text(row.account, FALLBACK_ACCOUNT),
      amount: num(row.amount),
    }));

    return { entries };
  }
}
