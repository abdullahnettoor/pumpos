import { sql } from 'drizzle-orm';
import type { DbClient } from '@pump/db';
import type { CashBookReportReader, CashBookReportSource } from '@pump/core';
import {
  CASH_BOOK_SOURCE_CLASSIFICATION,
  formatShiftLabel,
  round2,
  type CashBookEntryType,
  type CashBookVoucherType,
} from '@pump/shared';
import { shiftSequenceSql } from '../shift-sequence-sql.js';

const sourceClassifications = Object.entries(CASH_BOOK_SOURCE_CLASSIFICATION);
const entryTypeCase = sql.join(
  sourceClassifications.map(
    ([sourceType, classification]) => sql`WHEN ${sourceType} THEN ${classification.entryType}`,
  ),
  sql` `,
);
const voucherTypeCase = sql.join(
  sourceClassifications.map(
    ([sourceType, classification]) => sql`WHEN ${sourceType} THEN ${classification.voucherType}`,
  ),
  sql` `,
);

function textValue(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/** Reads a station's Cash in Hand ledger and period opening balance in one query. */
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
        SELECT fa.id, fa.name, fa.account_type, fa.station_id
        FROM financial_accounts fa
        WHERE fa.organization_id = ${query.organizationId}::uuid
          AND (fa.station_id = ${query.stationId}::uuid OR fa.station_id IS NULL)
          AND fa.account_type IN ('CASH_IN_HAND', 'PETTY_CASH')
          AND (
            fa.is_active OR EXISTS (
              SELECT 1
              FROM ledger_entries history
              WHERE history.account_id = fa.id
                AND history.organization_id = ${query.organizationId}::uuid
                AND (history.station_id = ${query.stationId}::uuid OR history.station_id IS NULL)
                AND history.entry_date <= ${query.to}
            )
          )
      ), opening AS (
        SELECT le.account_id,
          SUM(CASE WHEN le.direction = 'in' THEN le.amount ELSE -le.amount END)::float8 AS balance
        FROM ledger_entries le
        INNER JOIN accounts a ON a.id = le.account_id
        WHERE le.organization_id = ${query.organizationId}::uuid
          AND (le.station_id = ${query.stationId}::uuid OR le.station_id IS NULL)
          AND le.entry_date < ${query.from}
        GROUP BY le.account_id
      )
      SELECT
        a.id AS "accountId",
        a.name AS "accountName",
        a.account_type AS "accountType",
        COALESCE(a.account_type, '') AS "accountCode",
        COALESCE(o.balance, 0)::float8 AS opening,
        le.id AS "entryId",
        le.entry_date AS date,
        le.direction,
        le.amount::float8 AS amount,
        le.source_type AS "sourceType",
        le.source_id AS "sourceId",
        le.transfer_id AS "transferId",
        le.shift_id AS "shiftId",
        le.notes,
        COALESCE(e.document_number, i.document_number, c.document_number, st.document_number, '') AS voucher,
        CASE le.source_type ${entryTypeCase} ELSE ${'Other'} END AS type,
        CASE le.source_type ${voucherTypeCase} ELSE ${'OTHER'} END AS "voucherType",
        CASE
          WHEN le.source_type = 'SALE_CASH' THEN 'Shift close'
          WHEN le.source_type = 'OPENING' THEN 'Opening balance'
          WHEN le.source_type = 'COLLECTION' THEN 'Collection'
          WHEN le.source_type = 'EXPENSE' THEN COALESCE(e.description, 'Expense')
          WHEN le.source_type = 'INCOME' THEN COALESCE(i.description, i.payer, 'Income')
          WHEN le.source_type = 'SUPPLIER_PAYMENT' THEN 'Supplier payment'
          WHEN le.source_type IN ('TRANSFER', 'DEPOSIT') THEN 'Transfer'
          ELSE COALESCE(le.notes, le.source_type, 'Ledger entry')
        END AS particulars,
        CASE
          WHEN le.source_type = 'EXPENSE' THEN ec.name
          WHEN le.source_type = 'INCOME' THEN ic.name
          WHEN le.source_type = 'COLLECTION' THEN customer.name
          WHEN le.source_type = 'SUPPLIER_PAYMENT' THEN supplier.name
          WHEN le.source_type IN ('TRANSFER', 'DEPOSIT') THEN counterparty.name
          ELSE le.notes
        END AS detail,
        CASE WHEN le.source_type = 'SALE_CASH' AND s.closing_cash IS NOT NULL
          THEN s.closing_cash::float8 END AS "shiftCashCounted",
        CASE WHEN le.source_type = 'SALE_CASH' AND s.closing_cash IS NOT NULL
          THEN COALESCE((summary.snapshot_data->>'cashDrops')::float8, 0) END AS "shiftCashDrops",
        CASE WHEN le.source_type = 'SALE_CASH' AND s.closing_cash IS NOT NULL
          THEN COALESCE(
            (summary.snapshot_data->>'openingCash')::float8,
            (SELECT SUM(assignment.opening_float)::float8
              FROM shift_staff_assignments assignment WHERE assignment.shift_id = s.id),
            0
          ) END AS "shiftCashOpeningFloats",
        bd.business_date AS "shiftBusinessDate",
        ${shiftSequenceSql('s')} AS "shiftSequence"
      FROM accounts a
      LEFT JOIN opening o ON o.account_id = a.id
      LEFT JOIN ledger_entries le ON le.account_id = a.id
        AND le.organization_id = ${query.organizationId}::uuid
        AND (le.station_id = ${query.stationId}::uuid OR le.station_id IS NULL)
        AND le.entry_date >= ${query.from} AND le.entry_date <= ${query.to}
      LEFT JOIN expenses e ON e.id = le.source_id AND e.organization_id = ${query.organizationId}::uuid
        AND e.station_id = ${query.stationId}::uuid AND le.source_type = 'EXPENSE'
      LEFT JOIN expense_categories ec ON ec.id = e.category_id
        AND ec.organization_id = ${query.organizationId}::uuid
      LEFT JOIN other_income i ON i.id = le.source_id AND i.organization_id = ${query.organizationId}::uuid
        AND i.station_id = ${query.stationId}::uuid AND le.source_type = 'INCOME'
      LEFT JOIN income_categories ic ON ic.id = i.category_id
        AND ic.organization_id = ${query.organizationId}::uuid
      LEFT JOIN collections c ON c.id = le.source_id AND c.organization_id = ${query.organizationId}::uuid
        AND c.station_id = ${query.stationId}::uuid AND le.source_type = 'COLLECTION'
      LEFT JOIN customers customer ON customer.id = c.customer_id
        AND customer.organization_id = ${query.organizationId}::uuid
      LEFT JOIN supplier_transactions st ON st.id = le.source_id
        AND st.organization_id = ${query.organizationId}::uuid
        AND st.station_id = ${query.stationId}::uuid AND le.source_type = 'SUPPLIER_PAYMENT'
      LEFT JOIN suppliers supplier ON supplier.id = st.supplier_id
        AND supplier.organization_id = ${query.organizationId}::uuid
      LEFT JOIN LATERAL (
        SELECT fa.name
        FROM ledger_entries other_entry
        INNER JOIN financial_accounts fa ON fa.id = other_entry.account_id
          AND fa.organization_id = ${query.organizationId}::uuid
        WHERE other_entry.transfer_id = le.transfer_id
          AND other_entry.account_id <> le.account_id
          AND other_entry.organization_id = ${query.organizationId}::uuid
          AND (other_entry.station_id = ${query.stationId}::uuid OR other_entry.station_id IS NULL)
        LIMIT 1
      ) counterparty ON le.source_type IN ('TRANSFER', 'DEPOSIT')
      LEFT JOIN shifts s ON s.id = le.shift_id
        AND s.organization_id = ${query.organizationId}::uuid
        AND s.station_id = ${query.stationId}::uuid
      LEFT JOIN business_days bd ON bd.id = s.business_day_id
        AND bd.organization_id = ${query.organizationId}::uuid
        AND bd.station_id = ${query.stationId}::uuid
      LEFT JOIN LATERAL (
        SELECT ss.snapshot_data
        FROM shift_summaries ss
        WHERE ss.shift_id = s.id
        ORDER BY ss.generated_at DESC, ss.id DESC
        LIMIT 1
      ) summary ON TRUE
      ORDER BY le.entry_date, le.created_at, le.id
    `)) as unknown as Array<Record<string, unknown>>;

    const accounts = new Map<string, CashBookReportSource['accounts'][number]>();
    const openings: Record<string, number> = {};
    const entries: CashBookReportSource['entries'] = [];
    for (const row of rows) {
      const accountId = textValue(row.accountId);
      if (!accountId) continue;
      accounts.set(accountId, {
        id: accountId,
        name: textValue(row.accountName),
        accountType: textValue(row.accountType),
        code: textValue(row.accountCode),
      });
      openings[accountId] = Number(row.opening ?? 0);
      if (typeof row.entryId !== 'string') continue;

      const sourceType = textValue(row.sourceType);
      const classification =
        CASH_BOOK_SOURCE_CLASSIFICATION[sourceType as keyof typeof CASH_BOOK_SOURCE_CLASSIFICATION];
      const shiftLabel = formatShiftLabel(
        textValue(row.shiftBusinessDate) || textValue(row.date),
        typeof row.shiftSequence === 'number' ? row.shiftSequence : Number(row.shiftSequence ?? 0),
      );
      const counted = row.shiftCashCounted == null ? null : Number(row.shiftCashCounted);
      const drops = row.shiftCashDrops == null ? null : Number(row.shiftCashDrops);
      const openingFloats =
        row.shiftCashOpeningFloats == null ? null : Number(row.shiftCashOpeningFloats);
      const shiftCash =
        counted === null || drops === null || openingFloats === null
          ? null
          : {
              counted,
              drops,
              openingFloats,
              cashReceived: round2(counted + drops - openingFloats),
            };
      const particulars =
        sourceType === 'SALE_CASH' && shiftLabel
          ? `Shift ${shiftLabel}`
          : textValue(row.particulars, 'Ledger entry');

      entries.push({
        id: row.entryId,
        accountId,
        date: textValue(row.date),
        voucher:
          sourceType === 'SALE_CASH'
            ? (shiftLabel ?? '')
            : textValue(row.voucher) || (sourceType === 'OPENING' ? '' : sourceType),
        voucherType: classification?.voucherType ?? 'OTHER',
        type: classification?.entryType ?? 'Other',
        particulars,
        detail: textValue(row.detail) || null,
        shiftCash,
        receipt: row.direction === 'in' ? Number(row.amount ?? 0) : 0,
        payment: row.direction === 'out' ? Number(row.amount ?? 0) : 0,
        balance: 0,
      });
    }
    return { accounts: [...accounts.values()], openings, entries };
  }
}
