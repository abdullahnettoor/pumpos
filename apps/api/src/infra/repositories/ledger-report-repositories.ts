import { sql } from 'drizzle-orm';
import type { DbClient } from '@pump/db';
import type { LedgerReportReader, LedgerReportQuery } from '@pump/core';
import {
  formatShiftLabel,
  num,
  round2,
  type LedgerReportRow,
  type LedgerSection,
} from '@pump/shared';
import { onCustomerLedger } from '../customer-ledger-sql.js';
import { shiftSequenceSql } from '../shift-sequence-sql.js';
import { supplierSignedAmount } from '../supplier-ledger-sql.js';

type RawRow = Record<string, unknown>;

const text = (value: unknown, fallback = ''): string => {
  if (typeof value === 'string') return value;
  if (value == null) return fallback;
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  return fallback;
};
function signedToDebitCredit(signedAmount: number, raisedBy: 'debit' | 'credit') {
  if (raisedBy === 'debit') {
    return signedAmount < 0
      ? { debit: null, credit: round2(-signedAmount) }
      : { debit: round2(signedAmount), credit: null };
  }
  return signedAmount < 0
    ? { debit: round2(-signedAmount), credit: null }
    : { debit: null, credit: round2(signedAmount) };
}

function baseSection(
  over: Partial<LedgerSection> & Pick<LedgerSection, 'kind' | 'name'>,
): LedgerSection {
  return {
    descriptor: '',
    period: '',
    columns: { debit: 'Debit', credit: 'Credit', balance: 'Balance' },
    raisedBy: 'debit',
    caption: '',
    openingLabel: 'Opening balance',
    opening: 0,
    rows: [],
    ...over,
  };
}

function mapSignedRows(rows: RawRow[], raisedBy: 'debit' | 'credit'): LedgerReportRow[] {
  return rows.map((row) => {
    const shiftLabel = formatShiftLabel(text(row.shiftBusinessDate), num(row.shiftSequence));
    const detail = [shiftLabel ? `Shift ${shiftLabel}` : null, text(row.detail) || null].filter(
      (value): value is string => !!value,
    );
    return {
      date: text(row.date),
      voucherNo: text(row.voucherNo),
      particulars: text(row.particulars, 'Ledger entry'),
      ...(detail.length ? { detail: detail.join(' · ') } : {}),
      ...signedToDebitCredit(num(row.signedAmount), raisedBy),
    };
  });
}

function financialYearStart(date: string): string {
  const year = Number(date.slice(0, 4));
  const monthDay = date.slice(5);
  const fyYear = monthDay >= '04-01' ? year : year - 1;
  return `${fyYear}-04-01`;
}

/** Drizzle reader for R11; every source query is Organization + Station scoped. */
export class DrizzleLedgerReportReader implements LedgerReportReader {
  constructor(private readonly db: DbClient) {}

  async read(query: LedgerReportQuery): Promise<LedgerSection | null> {
    switch (query.ledgerType) {
      case 'account':
        return this.readAccount(query);
      case 'customer':
        return this.readCustomer(query);
      case 'supplier':
        return this.readSupplier(query);
      case 'expense':
        return this.readExpenseHead(query);
      case 'income':
        return this.readIncomeHead(query);
    }
  }

  private async readAccount(query: LedgerReportQuery): Promise<LedgerSection | null> {
    const accountRows = (await this.db.execute(sql`
      SELECT fa.id, fa.name, fa.account_type
      FROM financial_accounts fa
      WHERE fa.id = ${query.ledgerId}::uuid
        AND fa.organization_id = ${query.organizationId}::uuid
        AND (fa.station_id = ${query.stationId}::uuid OR fa.station_id IS NULL)
      LIMIT 1
    `)) as unknown as RawRow[];
    const account = accountRows[0];
    if (!account) return null;

    const [openingRows, periodRows] = await Promise.all([
      this.db.execute(sql`
        SELECT COALESCE(SUM(CASE WHEN le.direction = 'in' THEN le.amount ELSE -le.amount END), 0)::text AS balance
        FROM ledger_entries le
        WHERE le.organization_id = ${query.organizationId}::uuid
          AND (le.station_id = ${query.stationId}::uuid OR le.station_id IS NULL)
          AND le.account_id = ${query.ledgerId}::uuid
          AND le.entry_date < ${query.from}
      `) as unknown as Promise<RawRow[]>,
      this.db.execute(sql`
        SELECT
          le.id,
          le.entry_date AS date,
          le.created_at AS "createdAt",
          COALESCE(e.document_number, i.document_number, c.document_number, st.document_number, '') AS "voucherNo",
          CASE
            WHEN le.source_type = 'SALE_CASH' THEN 'Shift close'
            WHEN le.source_type = 'SALE_CARD' THEN 'Card sale'
            WHEN le.source_type = 'SALE_OMC' THEN 'OMC sale'
            WHEN le.source_type = 'OPENING' THEN 'Opening balance'
            WHEN le.source_type = 'COLLECTION' THEN 'Collection'
            WHEN le.source_type = 'EXPENSE' THEN COALESCE(e.description, 'Expense')
            WHEN le.source_type = 'INCOME' THEN COALESCE(i.description, i.payer, 'Income')
            WHEN le.source_type = 'SUPPLIER_PAYMENT' THEN 'Supplier payment'
            WHEN le.source_type IN ('TRANSFER', 'DEPOSIT') THEN 'Transfer'
            WHEN le.source_type = 'SETTLEMENT' THEN 'Settlement'
            WHEN le.source_type = 'BANK_CHARGE' THEN 'Bank charge'
            WHEN le.source_type = 'INTEREST' THEN 'Interest'
            WHEN le.source_type = 'ADJUSTMENT' THEN 'Adjustment'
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
          le.amount::text AS amount,
          le.direction
        FROM ledger_entries le
        LEFT JOIN expenses e ON e.id = le.source_id
          AND e.organization_id = ${query.organizationId}::uuid
          AND e.station_id = ${query.stationId}::uuid
          AND le.source_type = 'EXPENSE'
        LEFT JOIN expense_categories ec ON ec.id = e.category_id
          AND ec.organization_id = ${query.organizationId}::uuid
        LEFT JOIN other_income i ON i.id = le.source_id
          AND i.organization_id = ${query.organizationId}::uuid
          AND i.station_id = ${query.stationId}::uuid
          AND le.source_type = 'INCOME'
        LEFT JOIN income_categories ic ON ic.id = i.category_id
          AND ic.organization_id = ${query.organizationId}::uuid
        LEFT JOIN collections c ON c.id = le.source_id
          AND c.organization_id = ${query.organizationId}::uuid
          AND c.station_id = ${query.stationId}::uuid
          AND le.source_type = 'COLLECTION'
        LEFT JOIN customers customer ON customer.id = c.customer_id
          AND customer.organization_id = ${query.organizationId}::uuid
        LEFT JOIN supplier_transactions st ON st.id = le.source_id
          AND st.organization_id = ${query.organizationId}::uuid
          AND st.station_id = ${query.stationId}::uuid
          AND le.source_type = 'SUPPLIER_PAYMENT'
        LEFT JOIN suppliers supplier ON supplier.id = st.supplier_id
          AND supplier.organization_id = ${query.organizationId}::uuid
        LEFT JOIN LATERAL (
          SELECT fa.name
          FROM ledger_entries other_entry
          INNER JOIN financial_accounts fa ON fa.id = other_entry.account_id
            AND fa.organization_id = ${query.organizationId}::uuid
            AND (fa.station_id = ${query.stationId}::uuid OR fa.station_id IS NULL)
          WHERE other_entry.transfer_id = le.transfer_id
            AND other_entry.account_id <> le.account_id
            AND other_entry.organization_id = ${query.organizationId}::uuid
            AND (other_entry.station_id = ${query.stationId}::uuid OR other_entry.station_id IS NULL)
          LIMIT 1
        ) counterparty ON le.source_type IN ('TRANSFER', 'DEPOSIT')
        WHERE le.organization_id = ${query.organizationId}::uuid
          AND (le.station_id = ${query.stationId}::uuid OR le.station_id IS NULL)
          AND le.account_id = ${query.ledgerId}::uuid
          AND le.entry_date >= ${query.from}
          AND le.entry_date <= ${query.to}
        ORDER BY le.entry_date, le.created_at, le.id
      `) as unknown as Promise<RawRow[]>,
    ]);
    const opening = num(openingRows[0]?.balance);
    const rows: LedgerReportRow[] = (periodRows ?? []).map((row) => ({
      date: text(row.date),
      voucherNo: text(row.voucherNo),
      particulars: text(row.particulars, 'Ledger entry'),
      ...(text(row.detail) ? { detail: text(row.detail) } : {}),
      debit: row.direction === 'in' ? round2(num(row.amount)) : null,
      credit: row.direction === 'out' ? round2(num(row.amount)) : null,
    }));

    return baseSection({
      kind: 'Account',
      name: text(account.name),
      descriptor: `Financial Account · ${text(account.account_type)}`,
      columns: { debit: 'In', credit: 'Out', balance: 'Balance' },
      caption: 'In raises the balance, Out lowers it.',
      opening: round2(opening),
      rows,
    });
  }

  private async readCustomer(query: LedgerReportQuery): Promise<LedgerSection | null> {
    const customerRows = (await this.db.execute(sql`
      SELECT id, name
      FROM customers
      WHERE id = ${query.ledgerId}::uuid
        AND organization_id = ${query.organizationId}::uuid
      LIMIT 1
    `)) as unknown as RawRow[];
    const customer = customerRows[0];
    if (!customer) return null;

    const [openingRows, periodRows] = await Promise.all([
      this.db.execute(sql`
        WITH prior AS (
          SELECT CASE WHEN ct.transaction_type = 'Collection' THEN -ct.amount ELSE ct.amount END AS signed_amount
          FROM customer_transactions ct
          INNER JOIN business_days bd ON bd.id = ct.business_day_id
            AND bd.organization_id = ${query.organizationId}::uuid
            AND bd.station_id = ${query.stationId}::uuid
          WHERE ct.customer_id = ${query.ledgerId}::uuid
            AND ${onCustomerLedger('ct')}
            AND bd.business_date < ${query.from}
          UNION ALL
          SELECT -c.amount AS signed_amount
          FROM collections c
          WHERE c.organization_id = ${query.organizationId}::uuid
            AND c.station_id = ${query.stationId}::uuid
            AND c.customer_id = ${query.ledgerId}::uuid
            AND c.entry_date < ${query.from}
        )
        SELECT COALESCE(SUM(signed_amount), 0)::text AS balance FROM prior
      `) as unknown as Promise<RawRow[]>,
      this.db.execute(sql`
        WITH entries AS (
          SELECT
            ct.id,
            bd.business_date AS date,
            ct.created_at AS "createdAt",
            COALESCE(NULLIF(CASE WHEN sale_shift.id IS NOT NULL THEN sale_reference.document_number END, ''), '') AS "voucherNo",
            ct.transaction_type AS particulars,
            NULLIF(
              CONCAT_WS(' · ', NULLIF(cv.registration_number, ''), NULLIF(ct.notes, '')),
              ''
            ) AS detail,
            shift_day.business_date AS "shiftBusinessDate",
            ${shiftSequenceSql('s')} AS "shiftSequence",
            CASE WHEN ct.transaction_type = 'Collection' THEN -ct.amount ELSE ct.amount END::text AS "signedAmount",
            1::int AS sort_order
          FROM customer_transactions ct
          INNER JOIN business_days bd ON bd.id = ct.business_day_id
            AND bd.organization_id = ${query.organizationId}::uuid
            AND bd.station_id = ${query.stationId}::uuid
          LEFT JOIN customer_vehicles cv ON cv.id = ct.vehicle_id
            AND cv.organization_id = ${query.organizationId}::uuid
          LEFT JOIN shifts s ON s.id = ct.shift_id
            AND s.organization_id = ${query.organizationId}::uuid
            AND s.station_id = ${query.stationId}::uuid
          LEFT JOIN business_days shift_day ON shift_day.id = s.business_day_id
            AND shift_day.organization_id = ${query.organizationId}::uuid
            AND shift_day.station_id = ${query.stationId}::uuid
          LEFT JOIN sales sale_reference ON sale_reference.id = ct.reference_id
            AND ct.reference_type = 'SALE'
          LEFT JOIN shifts sale_shift ON sale_shift.id = sale_reference.shift_id
            AND sale_shift.organization_id = ${query.organizationId}::uuid
            AND sale_shift.station_id = ${query.stationId}::uuid
          WHERE ct.customer_id = ${query.ledgerId}::uuid
            AND ${onCustomerLedger('ct')}
            AND bd.business_date >= ${query.from}
            AND bd.business_date <= ${query.to}
          UNION ALL
          SELECT
            c.id,
            c.entry_date AS date,
            c.created_at AS "createdAt",
            c.document_number AS "voucherNo",
            'Collection'::text AS particulars,
            COALESCE(
              'Funding Account: ' || fa.name,
              NULLIF(c.payment_method, ''),
              NULLIF(c.notes, '')
            ) AS detail,
            NULL::varchar AS "shiftBusinessDate",
            NULL::int AS "shiftSequence",
            (-c.amount)::text AS "signedAmount",
            2::int AS sort_order
          FROM collections c
          LEFT JOIN financial_accounts fa ON fa.id = c.funding_account_id
            AND fa.organization_id = ${query.organizationId}::uuid
            AND (fa.station_id = ${query.stationId}::uuid OR fa.station_id IS NULL)
          WHERE c.organization_id = ${query.organizationId}::uuid
            AND c.station_id = ${query.stationId}::uuid
            AND c.customer_id = ${query.ledgerId}::uuid
            AND c.entry_date >= ${query.from}
            AND c.entry_date <= ${query.to}
        )
        SELECT
          id,
          date,
          "voucherNo",
          particulars,
          detail,
          "shiftBusinessDate",
          "shiftSequence",
          "signedAmount"
        FROM entries
        ORDER BY date, "createdAt", sort_order, id
      `) as unknown as Promise<RawRow[]>,
    ]);
    const opening = num(openingRows[0]?.balance);
    return baseSection({
      kind: 'Customer',
      name: text(customer.name),
      descriptor: 'Customer',
      columns: { debit: 'Debit', credit: 'Credit', balance: 'Receivable' },
      caption: 'Debit = credit sale / adjustment · Credit = collection.',
      openingLabel: 'Opening balance',
      opening: round2(opening),
      rows: mapSignedRows(periodRows ?? [], 'debit'),
    });
  }

  private async readSupplier(query: LedgerReportQuery): Promise<LedgerSection | null> {
    const supplierRows = (await this.db.execute(sql`
      SELECT id, name
      FROM suppliers
      WHERE id = ${query.ledgerId}::uuid
        AND organization_id = ${query.organizationId}::uuid
        AND (station_id = ${query.stationId}::uuid OR station_id IS NULL)
      LIMIT 1
    `)) as unknown as RawRow[];
    const supplier = supplierRows[0];
    if (!supplier) return null;

    const [openingRows, periodRows] = await Promise.all([
      this.db.execute(sql`
        SELECT COALESCE(SUM(${supplierSignedAmount('st')}), 0)::text AS balance
        FROM supplier_transactions st
        WHERE st.organization_id = ${query.organizationId}::uuid
          AND st.station_id = ${query.stationId}::uuid
          AND st.supplier_id = ${query.ledgerId}::uuid
          AND st.entry_date < ${query.from}
      `) as unknown as Promise<RawRow[]>,
      this.db.execute(sql`
        SELECT
          st.id,
          st.entry_date AS date,
          st.created_at AS "createdAt",
          st.document_number AS "voucherNo",
          st.transaction_type AS particulars,
          COALESCE(
            CASE WHEN st.transaction_type = 'Payment' THEN 'Funding Account: ' || fa.name END,
            CASE WHEN p.invoice_number IS NOT NULL THEN 'Invoice ' || p.invoice_number END,
            NULLIF(st.notes, '')
          ) AS detail,
          ${supplierSignedAmount('st')}::text AS "signedAmount"
        FROM supplier_transactions st
        LEFT JOIN financial_accounts fa ON fa.id = st.funding_account_id
          AND fa.organization_id = ${query.organizationId}::uuid
          AND (fa.station_id = ${query.stationId}::uuid OR fa.station_id IS NULL)
        LEFT JOIN purchases p ON p.id = st.reference_id
          AND st.reference_type = 'PURCHASE'
          AND p.organization_id = ${query.organizationId}::uuid
          AND p.station_id = ${query.stationId}::uuid
          AND p.supplier_id = st.supplier_id
        WHERE st.organization_id = ${query.organizationId}::uuid
          AND st.station_id = ${query.stationId}::uuid
          AND st.supplier_id = ${query.ledgerId}::uuid
          AND st.entry_date >= ${query.from}
          AND st.entry_date <= ${query.to}
        ORDER BY st.entry_date, st.created_at, st.id
      `) as unknown as Promise<RawRow[]>,
    ]);
    const opening = num(openingRows[0]?.balance);
    return baseSection({
      kind: 'Supplier',
      name: text(supplier.name),
      descriptor: 'Supplier',
      raisedBy: 'credit',
      columns: { debit: 'Debit', credit: 'Credit', balance: 'Payable' },
      caption: 'Credit = purchase / adjustment · Debit = payment.',
      opening: round2(opening),
      rows: mapSignedRows(periodRows ?? [], 'credit'),
    });
  }

  private async readExpenseHead(query: LedgerReportQuery): Promise<LedgerSection | null> {
    const categoryRows = (await this.db.execute(sql`
      SELECT id, name
      FROM expense_categories
      WHERE id = ${query.ledgerId}::uuid
        AND organization_id = ${query.organizationId}::uuid
      LIMIT 1
    `)) as unknown as RawRow[];
    const category = categoryRows[0];
    if (!category) return null;

    const fyStart = financialYearStart(query.from);
    const [openingRows, periodRows] = await Promise.all([
      this.db.execute(sql`
        SELECT COALESCE(SUM(amount), 0)::text AS balance
        FROM expenses
        WHERE organization_id = ${query.organizationId}::uuid
          AND station_id = ${query.stationId}::uuid
          AND category_id = ${query.ledgerId}::uuid
          AND status <> 'VOIDED'
          AND entry_date >= ${fyStart}
          AND entry_date < ${query.from}
      `) as unknown as Promise<RawRow[]>,
      this.db.execute(sql`
        SELECT
          e.id,
          e.entry_date AS date,
          e.created_at AS "createdAt",
          e.document_number AS "voucherNo",
          COALESCE(NULLIF(e.description, ''), ${text(category.name, 'Expense')}, 'Expense') AS particulars,
          COALESCE('Funding Account: ' || fa.name, NULLIF(e.description, '')) AS detail,
          e.amount::text AS amount
        FROM expenses e
        LEFT JOIN financial_accounts fa ON fa.id = e.funding_account_id
          AND fa.organization_id = ${query.organizationId}::uuid
          AND (fa.station_id = ${query.stationId}::uuid OR fa.station_id IS NULL)
        WHERE e.organization_id = ${query.organizationId}::uuid
          AND e.station_id = ${query.stationId}::uuid
          AND e.category_id = ${query.ledgerId}::uuid
          AND e.status <> 'VOIDED'
          AND e.entry_date >= ${query.from}
          AND e.entry_date <= ${query.to}
        ORDER BY e.entry_date, e.created_at, e.id
      `) as unknown as Promise<RawRow[]>,
    ]);
    const opening = num(openingRows[0]?.balance);
    const rows: LedgerReportRow[] = (periodRows ?? []).map((row) => ({
      date: text(row.date),
      voucherNo: text(row.voucherNo),
      particulars: text(row.particulars, text(category.name, 'Expense')),
      ...(text(row.detail) ? { detail: text(row.detail) } : {}),
      debit: round2(num(row.amount)),
      credit: null,
    }));

    return baseSection({
      kind: 'Expense head',
      name: text(category.name),
      descriptor: 'Expense category · no account of its own',
      columns: { debit: 'Amount', credit: null, balance: 'FY to date' },
      caption: 'Running figure = total since 01 Apr.',
      openingLabel: 'Brought forward 01 Apr',
      opening: round2(opening),
      rows,
    });
  }

  private async readIncomeHead(query: LedgerReportQuery): Promise<LedgerSection | null> {
    const categoryRows = (await this.db.execute(sql`
      SELECT id, name
      FROM income_categories
      WHERE id = ${query.ledgerId}::uuid
        AND organization_id = ${query.organizationId}::uuid
      LIMIT 1
    `)) as unknown as RawRow[];
    const category = categoryRows[0];
    if (!category) return null;

    const fyStart = financialYearStart(query.from);
    const [openingRows, periodRows] = await Promise.all([
      this.db.execute(sql`
        SELECT COALESCE(SUM(amount), 0)::text AS balance
        FROM other_income
        WHERE organization_id = ${query.organizationId}::uuid
          AND station_id = ${query.stationId}::uuid
          AND category_id = ${query.ledgerId}::uuid
          AND status <> 'VOIDED'
          AND entry_date >= ${fyStart}
          AND entry_date < ${query.from}
      `) as unknown as Promise<RawRow[]>,
      this.db.execute(sql`
        SELECT
          i.id,
          i.entry_date AS date,
          i.created_at AS "createdAt",
          i.document_number AS "voucherNo",
          COALESCE(NULLIF(i.description, ''), NULLIF(i.payer, ''), ${text(category.name, 'Income')}, 'Income') AS particulars,
          COALESCE('Funding Account: ' || fa.name, NULLIF(i.payer, '')) AS detail,
          i.amount::text AS amount
        FROM other_income i
        LEFT JOIN financial_accounts fa ON fa.id = i.funding_account_id
          AND fa.organization_id = ${query.organizationId}::uuid
          AND (fa.station_id = ${query.stationId}::uuid OR fa.station_id IS NULL)
        WHERE i.organization_id = ${query.organizationId}::uuid
          AND i.station_id = ${query.stationId}::uuid
          AND i.category_id = ${query.ledgerId}::uuid
          AND i.status <> 'VOIDED'
          AND i.entry_date >= ${query.from}
          AND i.entry_date <= ${query.to}
        ORDER BY i.entry_date, i.created_at, i.id
      `) as unknown as Promise<RawRow[]>,
    ]);
    const opening = num(openingRows[0]?.balance);
    const rows: LedgerReportRow[] = (periodRows ?? []).map((row) => ({
      date: text(row.date),
      voucherNo: text(row.voucherNo),
      particulars: text(row.particulars, 'Income'),
      ...(text(row.detail) ? { detail: text(row.detail) } : {}),
      debit: round2(num(row.amount)),
      credit: null,
    }));

    return baseSection({
      kind: 'Income head',
      name: text(category.name),
      descriptor: 'Income category · no account of its own',
      columns: { debit: 'Amount', credit: null, balance: 'FY to date' },
      caption: 'Running figure = total since 01 Apr.',
      openingLabel: 'Brought forward 01 Apr',
      opening: round2(opening),
      rows,
    });
  }
}
