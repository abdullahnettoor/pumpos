import { and, asc, eq, gte, isNull, lte, ne, or } from 'drizzle-orm';
import { schema, type DbClient } from '@pump/db';
import type { ExpenseReportReader, ExpenseReportSource, ExpenseReportSourceLine } from '@pump/core';
import { categoryKindOf } from '@pump/shared';

const FALLBACK_HEAD = 'General';
const FALLBACK_ACCOUNT = 'Funding account';

function num(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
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
        createdAt: schema.expenses.createdAt,
        headId: schema.expenses.categoryId,
        head: schema.expenseCategories.name,
        type: schema.expenseCategories.kind,
        legacyType: schema.expenseCategories.nature,
        payee: schema.expenses.description,
        accountId: schema.expenses.fundingAccountId,
        account: schema.financialAccounts.name,
        amount: schema.expenses.amount,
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
      .orderBy(
        asc(schema.expenses.entryDate),
        asc(schema.expenses.createdAt),
        asc(schema.expenses.id),
      );

    const entries: ExpenseReportSourceLine[] = rows.map((row) => ({
      id: row.id,
      date: row.date,
      headId: row.headId,
      head: text(row.head, FALLBACK_HEAD),
      type: categoryKindOf(row.type ?? row.legacyType),
      payee: text(row.payee),
      accountId: row.accountId,
      account: text(row.account, FALLBACK_ACCOUNT),
      amount: num(row.amount),
    }));

    return { entries };
  }
}
