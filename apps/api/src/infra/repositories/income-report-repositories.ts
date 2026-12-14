import { and, asc, eq, gte, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { schema, type DbClient } from '@pump/db';
import type { IncomeReportReader, IncomeReportSource, IncomeReportSourceLine } from '@pump/core';
import { categoryKindOf, num, round2 } from '@pump/shared';

const FALLBACK_HEAD = 'General';
const FALLBACK_ACCOUNT = 'Funding Account';

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

function nullableNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Drizzle reads operational Income; filtering, totals and subtotals stay in `@pump/core`. */
export class DrizzleIncomeReportReader implements IncomeReportReader {
  constructor(private readonly db: DbClient) {}

  async read(query: {
    organizationId: string;
    stationId: string;
    from: string;
    to: string;
  }): Promise<IncomeReportSource> {
    const gstParts = sql<
      string | number | null
    >`COALESCE(${schema.otherIncome.cgst}, 0) + COALESCE(${schema.otherIncome.sgst}, 0) + COALESCE(${schema.otherIncome.igst}, 0) + COALESCE(${schema.otherIncome.cess}, 0)`;
    const rows = await this.db
      .select({
        id: schema.otherIncome.id,
        date: schema.otherIncome.entryDate,
        createdAt: schema.otherIncome.createdAt,
        headId: schema.otherIncome.categoryId,
        head: schema.incomeCategories.name,
        type: schema.incomeCategories.kind,
        legacyType: schema.incomeCategories.nature,
        payer: schema.otherIncome.payer,
        description: schema.otherIncome.description,
        accountId: schema.otherIncome.fundingAccountId,
        account: schema.financialAccounts.name,
        taxable: schema.otherIncome.taxableAmount,
        gstRate: schema.otherIncome.gstRate,
        gst: gstParts,
        amount: schema.otherIncome.amount,
      })
      .from(schema.otherIncome)
      .leftJoin(
        schema.incomeCategories,
        and(
          eq(schema.incomeCategories.id, schema.otherIncome.categoryId),
          eq(schema.incomeCategories.organizationId, query.organizationId),
        ),
      )
      .leftJoin(
        schema.financialAccounts,
        and(
          eq(schema.financialAccounts.id, schema.otherIncome.fundingAccountId),
          eq(schema.financialAccounts.organizationId, query.organizationId),
          or(
            eq(schema.financialAccounts.stationId, query.stationId),
            isNull(schema.financialAccounts.stationId),
          ),
        ),
      )
      .where(
        and(
          eq(schema.otherIncome.organizationId, query.organizationId),
          eq(schema.otherIncome.stationId, query.stationId),
          gte(schema.otherIncome.entryDate, query.from),
          lte(schema.otherIncome.entryDate, query.to),
          ne(schema.otherIncome.status, 'VOIDED'),
        ),
      )
      .orderBy(
        asc(schema.otherIncome.entryDate),
        asc(schema.otherIncome.createdAt),
        asc(schema.otherIncome.id),
      );

    const entries: IncomeReportSourceLine[] = rows.map((row) => {
      const amount = num(row.amount);
      return {
        id: row.id,
        date: row.date,
        headId: row.headId,
        head: text(row.head, FALLBACK_HEAD),
        type: categoryKindOf(row.type ?? row.legacyType),
        payer: text(row.payer) || text(row.description),
        accountId: row.accountId ?? '',
        account: text(row.account, FALLBACK_ACCOUNT),
        taxable: nullableNumber(row.taxable) ?? amount,
        gstRate: num(row.gstRate),
        gst: round2(num(row.gst)),
        amount,
      };
    });

    return { entries };
  }
}
