import { sql } from 'drizzle-orm';
import type { DbClient } from '@pump/db';
import type {
  CreditorsAgeingQuery,
  CreditorsAgeingReader,
  CreditorsAgeingSource,
} from '@pump/core';
import { supplierSignedAmount } from '../supplier-ledger-sql.js';
import { fifoCtes } from './fifo-ctes.js';

interface CreditorAgeingDbRow {
  supplier_id: string;
  supplier_name: string;
  credit_days: unknown;
  paid_ahead: unknown;
  opening: unknown;
  purchases: unknown;
  payments: unknown;
  bills: Array<{
    billId: string;
    billDate: string;
    openAmount: unknown;
    reference: string | null;
  }> | null;
}

export class DrizzleCreditorsAgeingReader implements CreditorsAgeingReader {
  constructor(private readonly db: DbClient) {}
  async read(q: CreditorsAgeingQuery): Promise<CreditorsAgeingSource> {
    const ledger = sql`
      SELECT st.id,st.supplier_id,st.entry_date date,st.created_at,st.transaction_type type,
             ${supplierSignedAmount('st')} signed,
             st.reference_type,st.reference_id,
             ${supplierSignedAmount('st')} AS amount
      FROM supplier_transactions st
      JOIN suppliers su ON su.id=st.supplier_id AND su.organization_id=${q.organizationId}
      WHERE st.organization_id=${q.organizationId} AND st.station_id=${q.stationId} AND st.entry_date<=${q.asOf}
        ${q.supplierId ? sql`AND st.supplier_id=${q.supplierId}` : sql``}
    `;
    const rows = await this.db.execute(sql`WITH
      ${fifoCtes({ ledger, entityColumn: 'supplier_id' })},
      bills AS (
        SELECT od.supplier_id,od.id bill_id,od.date bill_date,od.open_amount,
               COALESCE(od.reference_type||CASE WHEN od.reference_id IS NULL THEN '' ELSE ':'||od.reference_id::text END,od.type) reference
        FROM open_debits od WHERE od.open_amount>0
      ), net AS (
        SELECT supplier_id,SUM(signed) balance FROM ledger GROUP BY supplier_id
      ), movement AS (
        SELECT supplier_id,
          COALESCE(SUM(signed) FILTER (WHERE date < to_char(${q.asOf}::date, 'YYYY-MM') || '-01'),0) opening,
          COALESCE(SUM(signed) FILTER (WHERE signed > 0 AND date >= to_char(${q.asOf}::date, 'YYYY-MM') || '-01'),0) purchases,
          COALESCE(SUM(-signed) FILTER (WHERE signed < 0 AND date >= to_char(${q.asOf}::date, 'YYYY-MM') || '-01'),0) payments
        FROM ledger GROUP BY supplier_id
      )
      SELECT su.id supplier_id,su.name supplier_name,su.credit_days,
        GREATEST(0,-COALESCE(n.balance,0)) paid_ahead,
        COALESCE(m.opening,0) opening,COALESCE(m.purchases,0) purchases,COALESCE(m.payments,0) payments,
        COALESCE((SELECT json_agg(json_build_object('billId',b.bill_id,'billDate',b.bill_date,'openAmount',b.open_amount,'reference',b.reference) ORDER BY b.bill_date,b.bill_id)
          FROM bills b WHERE b.supplier_id=su.id),'[]'::json) bills
      FROM suppliers su LEFT JOIN net n ON n.supplier_id=su.id
      LEFT JOIN movement m ON m.supplier_id=su.id
      WHERE su.organization_id=${q.organizationId} AND su.is_active
        AND (EXISTS(SELECT 1 FROM bills b WHERE b.supplier_id=su.id) OR COALESCE(n.balance,0)<0)
        ${q.supplierId ? sql`AND su.id=${q.supplierId}` : sql``}
      ORDER BY su.name,su.id`);
    return {
      rows: (rows as unknown as CreditorAgeingDbRow[]).map((r) => ({
        supplierId: r.supplier_id,
        supplierName: r.supplier_name,
        creditDays: r.credit_days == null ? null : Number(r.credit_days),
        paidAhead: Number(r.paid_ahead),
        opening: Number(r.opening),
        purchases: Number(r.purchases),
        payments: Number(r.payments),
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
