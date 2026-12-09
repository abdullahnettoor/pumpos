import { sql } from 'drizzle-orm';
import type { DbClient } from '@pump/db';
import type { DebtorsAgeingQuery, DebtorsAgeingReader, DebtorsAgeingSource } from '@pump/core';
import { onCustomerLedger } from '../customer-ledger-sql.js';
import { fifoCtes } from './fifo-ctes.js';

interface DebtorAgeingDbRow {
  customer_id: string;
  customer_name: string;
  customer_type: 'Regular' | 'Credit' | 'Fleet';
  credit_limit: unknown;
  credit_days: unknown;
  bills: Array<{
    billId: string;
    billDate: string;
    openAmount: unknown;
    reference: string | null;
  }> | null;
}

export class DrizzleDebtorsAgeingReader implements DebtorsAgeingReader {
  constructor(private readonly db: DbClient) {}
  async read(q: DebtorsAgeingQuery): Promise<DebtorsAgeingSource> {
    const ledger = sql`
      SELECT ct.id, ct.customer_id, bd.business_date AS date, ct.created_at, ct.amount,
             ct.transaction_type AS type, ct.amount AS signed, NULL::text AS kind,
             ct.reference_type, ct.reference_id
      FROM customer_transactions ct JOIN business_days bd ON bd.id=ct.business_day_id
      JOIN customers cu ON cu.id=ct.customer_id AND cu.organization_id=${q.organizationId}
      WHERE bd.organization_id=${q.organizationId} AND bd.station_id=${q.stationId}
        AND ct.organization_id=${q.organizationId}
        AND ct.amount>0 AND ${onCustomerLedger('ct')}
        AND bd.business_date<=${q.asOf}
        ${q.customerId ? sql`AND ct.customer_id=${q.customerId}` : sql``}
        ${q.customerType ? sql`AND cu.customer_type=${q.customerType}` : sql``}
      UNION ALL
      SELECT co.id,co.customer_id,co.entry_date AS date,co.created_at,-co.amount AS amount,
             'Collection'::text AS type,-co.amount AS signed,'COLLECTION'::text AS kind,
             'Collection'::text AS reference_type,NULL::uuid AS reference_id
      FROM collections co JOIN customers cu ON cu.id=co.customer_id AND cu.organization_id=${q.organizationId}
      WHERE co.organization_id=${q.organizationId} AND co.station_id=${q.stationId}
        AND co.entry_date<=${q.asOf}
        ${q.customerId ? sql`AND co.customer_id=${q.customerId}` : sql``}
    `;
    const rows = await this.db.execute(sql`WITH
      ${fifoCtes({ ledger, entityColumn: 'customer_id' })},
      bills AS (
        SELECT od.customer_id,od.id bill_id,od.date bill_date,od.open_amount,
               COALESCE(od.reference_type||CASE WHEN od.reference_id IS NULL THEN '' ELSE ':'||od.reference_id::text END,od.type) reference
        FROM open_debits od WHERE od.open_amount>0
      )
      SELECT cu.id customer_id,cu.name customer_name,cu.customer_type,cu.credit_limit,cu.credit_days,
             COALESCE((SELECT json_agg(json_build_object('billId',b.bill_id,'billDate',b.bill_date,'openAmount',b.open_amount,'reference',b.reference) ORDER BY b.bill_date,b.bill_id)
               FROM bills b WHERE b.customer_id=cu.id),'[]'::json) bills
      FROM customers cu
      WHERE cu.organization_id=${q.organizationId} AND cu.is_active
        AND EXISTS(SELECT 1 FROM bills b WHERE b.customer_id=cu.id)
        ${q.customerId ? sql`AND cu.id=${q.customerId}` : sql``}
        ${q.customerType ? sql`AND cu.customer_type=${q.customerType}` : sql``}
      ORDER BY cu.name,cu.id`);
    return {
      rows: (rows as unknown as DebtorAgeingDbRow[]).map((r) => ({
        customerId: r.customer_id,
        customerName: r.customer_name,
        customerType: r.customer_type,
        creditLimit: r.credit_limit == null ? null : Number(r.credit_limit),
        creditDays: r.credit_days == null ? null : Number(r.credit_days),
        bills: (r.bills ?? []).map((b) => ({
          billId: b.billId,
          billDate: b.billDate,
          openAmount: Number(b.openAmount),
          reference: b.reference,
        })),
      })),
    };
  }
}
