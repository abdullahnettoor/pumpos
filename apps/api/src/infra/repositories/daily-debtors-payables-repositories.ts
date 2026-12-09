import { and, asc, eq, gte, lte, sql } from 'drizzle-orm';
import { schema, type DbClient } from '@pump/db';
import type {
  DailyDebtorsPayablesQuery,
  DailyDebtorsPayablesReader,
  DailyDebtorsPayablesSource,
  PartyBalanceSnapshot,
} from '@pump/core';
import { onCustomerLedger } from '../customer-ledger-sql.js';
import { supplierSignedAmount } from '../supplier-ledger-sql.js';
import { fifoCtes } from './fifo-ctes.js';

interface DailyDebtorDbRow {
  customer_id: string;
  customer_name: string;
  credit_limit: unknown;
  credit_days: unknown;
  opening: unknown;
  credit_sales: unknown;
  payments_received: unknown;
  bills: Array<{ billId: string; billDate: string; openAmount: unknown }> | null;
}

interface DailyPayableDbRow {
  supplier_id: string;
  supplier_name: string;
  credit_days: unknown;
  opening: unknown;
  purchases: unknown;
  payments_made: unknown;
  bills: Array<{ billId: string; billDate: string; openAmount: unknown }> | null;
}

export class DrizzleDailyDebtorsPayablesReader implements DailyDebtorsPayablesReader {
  constructor(private readonly db: DbClient) {}

  async read(q: DailyDebtorsPayablesQuery): Promise<DailyDebtorsPayablesSource> {
    const debtorLedger = sql`
      SELECT ct.id, ct.customer_id, bd.business_date AS date, ct.created_at, ct.amount,
             ct.transaction_type AS type, ct.amount AS signed, NULL::text AS kind,
             ct.reference_type, ct.reference_id
      FROM customer_transactions ct
      JOIN business_days bd ON bd.id = ct.business_day_id
      JOIN customers cu ON cu.id = ct.customer_id AND cu.organization_id = ${q.organizationId}
      WHERE bd.organization_id = ${q.organizationId}
        AND bd.station_id = ${q.stationId}
        AND ct.organization_id = ${q.organizationId}
        AND ct.amount > 0
        AND ${onCustomerLedger('ct')}
        AND bd.business_date <= ${q.to}
        ${q.customerId ? sql`AND ct.customer_id = ${q.customerId}` : sql``}
      UNION ALL
      SELECT co.id, co.customer_id, co.entry_date AS date, co.created_at, -co.amount AS amount,
             'Collection'::text AS type, -co.amount AS signed, 'COLLECTION'::text AS kind,
             'Collection'::text AS reference_type, NULL::uuid AS reference_id
      FROM collections co
      JOIN customers cu ON cu.id = co.customer_id AND cu.organization_id = ${q.organizationId}
      WHERE co.organization_id = ${q.organizationId}
        AND co.station_id = ${q.stationId}
        AND co.entry_date <= ${q.to}
        ${q.customerId ? sql`AND co.customer_id = ${q.customerId}` : sql``}
    `;

    const payableLedger = sql`
      SELECT st.id, st.supplier_id, st.entry_date AS date, st.created_at, st.transaction_type AS type,
             ${supplierSignedAmount('st')} AS signed,
             st.reference_type, st.reference_id,
             ${supplierSignedAmount('st')} AS amount
      FROM supplier_transactions st
      JOIN suppliers su ON su.id = st.supplier_id AND su.organization_id = ${q.organizationId}
      WHERE st.organization_id = ${q.organizationId}
        AND st.station_id = ${q.stationId}
        AND st.entry_date <= ${q.to}
        ${q.supplierId ? sql`AND st.supplier_id = ${q.supplierId}` : sql``}
    `;

    const [debtorRows, payableRows] = await Promise.all([
      this.db.execute(sql`WITH
        ${fifoCtes({ ledger: debtorLedger, entityColumn: 'customer_id' })},
        bills AS (
          SELECT od.customer_id, od.id AS bill_id, od.date AS bill_date, od.open_amount
          FROM open_debits od
          WHERE od.open_amount > 0
        ),
        movement AS (
          SELECT customer_id,
            COALESCE(SUM(signed) FILTER (WHERE date < ${q.from}), 0) AS opening,
            COALESCE(SUM(signed) FILTER (WHERE signed > 0 AND date >= ${q.from}), 0) AS credit_sales,
            COALESCE(SUM(-signed) FILTER (WHERE signed < 0 AND date >= ${q.from}), 0) AS payments_received
          FROM ledger
          GROUP BY customer_id
        )
        SELECT cu.id AS customer_id, cu.name AS customer_name, cu.credit_limit, cu.credit_days,
               COALESCE(m.opening, 0) AS opening,
               COALESCE(m.credit_sales, 0) AS credit_sales,
               COALESCE(m.payments_received, 0) AS payments_received,
               COALESCE((
                 SELECT json_agg(
                   json_build_object('billId', b.bill_id, 'billDate', b.bill_date, 'openAmount', b.open_amount)
                   ORDER BY b.bill_date, b.bill_id
                 )
                 FROM bills b
                 WHERE b.customer_id = cu.id
               ), '[]'::json) AS bills
        FROM customers cu
        LEFT JOIN movement m ON m.customer_id = cu.id
        WHERE cu.organization_id = ${q.organizationId}
          AND cu.is_active
          AND (m.customer_id IS NOT NULL OR EXISTS (SELECT 1 FROM bills b WHERE b.customer_id = cu.id))
          ${q.customerId ? sql`AND cu.id = ${q.customerId}` : sql``}
        ORDER BY cu.name, cu.id`),
      this.db.execute(sql`WITH
        ${fifoCtes({ ledger: payableLedger, entityColumn: 'supplier_id' })},
        bills AS (
          SELECT od.supplier_id, od.id AS bill_id, od.date AS bill_date, od.open_amount
          FROM open_debits od
          WHERE od.open_amount > 0
        ),
        movement AS (
          SELECT supplier_id,
            COALESCE(SUM(signed) FILTER (WHERE date < ${q.from}), 0) AS opening,
            COALESCE(SUM(signed) FILTER (WHERE signed > 0 AND date >= ${q.from}), 0) AS purchases,
            COALESCE(SUM(-signed) FILTER (WHERE signed < 0 AND date >= ${q.from}), 0) AS payments_made
          FROM ledger
          GROUP BY supplier_id
        )
        SELECT su.id AS supplier_id, su.name AS supplier_name, su.credit_days,
               COALESCE(m.opening, 0) AS opening,
               COALESCE(m.purchases, 0) AS purchases,
               COALESCE(m.payments_made, 0) AS payments_made,
               COALESCE((
                 SELECT json_agg(
                   json_build_object('billId', b.bill_id, 'billDate', b.bill_date, 'openAmount', b.open_amount)
                   ORDER BY b.bill_date, b.bill_id
                 )
                 FROM bills b
                 WHERE b.supplier_id = su.id
               ), '[]'::json) AS bills
        FROM suppliers su
        LEFT JOIN movement m ON m.supplier_id = su.id
        WHERE su.organization_id = ${q.organizationId}
          AND su.is_active
          AND (m.supplier_id IS NOT NULL OR EXISTS (SELECT 1 FROM bills b WHERE b.supplier_id = su.id))
          ${q.supplierId ? sql`AND su.id = ${q.supplierId}` : sql``}
        ORDER BY su.name, su.id`),
    ]);

    return {
      debtors: (debtorRows as unknown as DailyDebtorDbRow[]).map((r) => ({
        customerId: r.customer_id,
        customerName: r.customer_name,
        creditLimit: r.credit_limit == null ? null : Number(r.credit_limit),
        creditDays: r.credit_days == null ? null : Number(r.credit_days),
        opening: Number(r.opening),
        creditSales: Number(r.credit_sales),
        paymentsReceived: Number(r.payments_received),
        bills: (r.bills ?? []).map((b) => ({
          billId: b.billId,
          billDate: b.billDate,
          openAmount: Number(b.openAmount),
        })),
      })),
      payables: (payableRows as unknown as DailyPayableDbRow[]).map((r) => ({
        supplierId: r.supplier_id,
        supplierName: r.supplier_name,
        creditDays: r.credit_days == null ? null : Number(r.credit_days),
        opening: Number(r.opening),
        purchases: Number(r.purchases),
        paymentsMade: Number(r.payments_made),
        bills: (r.bills ?? []).map((b) => ({
          billId: b.billId,
          billDate: b.billDate,
          openAmount: Number(b.openAmount),
        })),
      })),
    };
  }

  async readSnapshots(
    organizationId: string,
    stationId: string,
    from: string,
    to: string,
  ): Promise<PartyBalanceSnapshot[]> {
    const rows = await this.db
      .select()
      .from(schema.partyBalanceSnapshots)
      .where(
        and(
          eq(schema.partyBalanceSnapshots.organizationId, organizationId),
          eq(schema.partyBalanceSnapshots.stationId, stationId),
          gte(schema.partyBalanceSnapshots.businessDate, from),
          lte(schema.partyBalanceSnapshots.businessDate, to),
        ),
      )
      .orderBy(asc(schema.partyBalanceSnapshots.businessDate));

    return rows.map((row) => ({
      id: row.id,
      organizationId: row.organizationId,
      stationId: row.stationId,
      businessDate: row.businessDate,
      totalDebtors: Number(row.totalDebtors),
      totalPayables: Number(row.totalPayables),
      perParty: row.perParty as PartyBalanceSnapshot['perParty'],
      generatedAt: row.generatedAt.toISOString(),
    }));
  }
}
