import { sql } from 'drizzle-orm';
import type { DbClient } from '@pump/db';
import type { CashBookReportReader, CashBookReportSource } from '@pump/core';

function textValue(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/** Reads a station's cash ledger and its period opening balances in one query. */
export class DrizzleCashBookReportReader implements CashBookReportReader {
  constructor(private readonly db: DbClient) {}

  async read(query: {
    organizationId: string;
    stationId: string;
    from: string;
    to: string;
  }): Promise<CashBookReportSource> {
    const rows = (await this.db.execute(sql`
      WITH accounts AS (
        SELECT id, name, account_type, COALESCE(account_type, '') AS code
        FROM financial_accounts
        WHERE organization_id = ${query.organizationId}::uuid
          AND (station_id = ${query.stationId}::uuid OR station_id IS NULL)
          AND account_type IN ('CASH_IN_HAND', 'PETTY_CASH')
      ), opening AS (
        SELECT le.account_id,
          SUM(CASE WHEN le.direction = 'in' THEN le.amount ELSE -le.amount END)::float8 AS balance
        FROM ledger_entries le
        INNER JOIN accounts a ON a.id = le.account_id
        WHERE le.organization_id = ${query.organizationId}::uuid
          AND le.station_id = ${query.stationId}::uuid
          AND le.entry_date < ${query.from}
        GROUP BY le.account_id
      )
      SELECT a.id AS "accountId", a.name AS "accountName", a.account_type AS "accountType",
        a.code AS "accountCode", COALESCE(o.balance, 0)::float8 AS opening,
        le.id AS "entryId", le.entry_date AS date, le.direction, le.amount::float8 AS amount,
        le.source_type AS "sourceType", le.source_id AS "sourceId", le.shift_id AS "shiftId",
        le.notes,
        COALESCE(
          (SELECT e.document_number FROM expenses e WHERE e.id = le.source_id AND e.organization_id = ${query.organizationId}::uuid AND e.station_id = ${query.stationId}::uuid AND le.source_type = 'EXPENSE'),
          (SELECT i.document_number FROM other_income i WHERE i.id = le.source_id AND i.organization_id = ${query.organizationId}::uuid AND i.station_id = ${query.stationId}::uuid AND le.source_type = 'INCOME'),
          (SELECT c.document_number FROM collections c WHERE c.id = le.source_id AND c.organization_id = ${query.organizationId}::uuid AND c.station_id = ${query.stationId}::uuid AND le.source_type = 'COLLECTION'),
          (SELECT st.document_number FROM supplier_transactions st WHERE st.id = le.source_id AND st.organization_id = ${query.organizationId}::uuid AND st.station_id = ${query.stationId}::uuid AND le.source_type = 'SUPPLIER_PAYMENT'),
          CASE WHEN le.source_type = 'TRANSFER' OR le.source_type = 'DEPOSIT' THEN '' END,
          CASE WHEN le.shift_id IS NOT NULL THEN (
            SELECT CONCAT('SHIFT-', COALESCE(bd.business_date, le.entry_date), '-S', COALESCE(s.shift_sequence::text, '1'))
            FROM shifts s LEFT JOIN business_days bd ON bd.id = s.business_day_id
              AND bd.organization_id = ${query.organizationId}::uuid AND bd.station_id = ${query.stationId}::uuid
            WHERE s.id = le.shift_id AND s.organization_id = ${query.organizationId}::uuid AND s.station_id = ${query.stationId}::uuid
          ) END,
          le.source_type
        ) AS voucher,
        CASE
          WHEN le.source_type = 'SALE_CASH' THEN 'Shift close'
          WHEN le.source_type = 'COLLECTION' THEN 'Collection'
          WHEN le.source_type = 'EXPENSE' THEN 'Expense'
          WHEN le.source_type = 'INCOME' THEN 'Income'
          WHEN le.source_type = 'SUPPLIER_PAYMENT' THEN 'Supplier payment'
          WHEN le.source_type IN ('TRANSFER', 'DEPOSIT') THEN 'Transfer'
          ELSE 'Other'
        END AS type,
        CASE
          WHEN le.source_type = 'SALE_CASH' THEN 'SHIFT'
          WHEN le.source_type = 'COLLECTION' THEN 'COL'
          WHEN le.source_type = 'EXPENSE' THEN 'EXP'
          WHEN le.source_type = 'INCOME' THEN 'INC'
          WHEN le.source_type = 'SUPPLIER_PAYMENT' THEN 'SPY'
          WHEN le.source_type IN ('TRANSFER', 'DEPOSIT') THEN 'TRF'
          ELSE le.source_type
        END AS "voucherType",
        CASE WHEN le.shift_id IS NOT NULL THEN (
          SELECT CONCAT(COALESCE(to_char(bd.business_date::date, 'DD Mon YYYY'), le.entry_date),
            ' · Shift ', COALESCE(s.shift_sequence::text, ''))
          FROM shifts s LEFT JOIN business_days bd ON bd.id = s.business_day_id
            AND bd.organization_id = ${query.organizationId}::uuid AND bd.station_id = ${query.stationId}::uuid
          WHERE s.id = le.shift_id AND s.organization_id = ${query.organizationId}::uuid AND s.station_id = ${query.stationId}::uuid
        ) ELSE le.notes END AS particulars
      FROM accounts a
      LEFT JOIN opening o ON o.account_id = a.id
      LEFT JOIN ledger_entries le ON le.account_id = a.id
        AND le.organization_id = ${query.organizationId}::uuid
        AND le.station_id = ${query.stationId}::uuid
        AND le.entry_date >= ${query.from} AND le.entry_date <= ${query.to}
      ORDER BY le.entry_date, le.created_at, le.id
    `)) as unknown as Array<Record<string, unknown>>;

    const accounts = new Map<string, CashBookReportSource['accounts'][number]>();
    const openings: Record<string, number> = {};
    const entries: CashBookReportSource['entries'] = [];
    for (const row of rows) {
      const accountId = String(row.accountId);
      accounts.set(accountId, {
        id: accountId,
        name: String(row.accountName),
        accountType: String(row.accountType),
        code: String(row.accountCode),
      });
      openings[accountId] = Number(row.opening ?? 0);
      if (typeof row.entryId !== 'string') continue;
      const amount = Number(row.amount ?? 0);
      const isIn = row.direction === 'in';
      entries.push({
        id: row.entryId,
        accountId,
        date: String(row.date),
        voucher: textValue(row.voucher),
        voucherType: textValue(row.voucherType, 'Other'),
        type: textValue(row.type, 'Other') as CashBookReportSource['entries'][number]['type'],
        particulars: textValue(row.particulars ?? row.notes ?? row.sourceType, 'Ledger entry'),
        detail: textValue(row.notes) || null,
        receipt: isIn ? amount : 0,
        payment: isIn ? 0 : amount,
        balance: 0,
      });
    }
    return { accounts: [...accounts.values()], openings, entries };
  }
}
