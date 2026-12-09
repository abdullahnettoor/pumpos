import { sql } from 'drizzle-orm';
import type { DbClient } from '@pump/db';
import type {
  CreditorsAgeingQuery,
  CreditorsAgeingReader,
  CreditorsAgeingSource,
} from '@pump/core';
import { supplierSignedAmount } from '../supplier-ledger-sql.js';

export class DrizzleCreditorsAgeingReader implements CreditorsAgeingReader {
  constructor(private readonly db: DbClient) {}
  async read(q: CreditorsAgeingQuery): Promise<CreditorsAgeingSource> {
    const rows = await this.db.execute(sql`WITH ledger AS (
      SELECT st.id,st.supplier_id,st.entry_date date,st.created_at,st.transaction_type type,
             ${supplierSignedAmount('st')} signed,
             st.reference_type,st.reference_id
      FROM supplier_transactions st
      WHERE st.organization_id=${q.organizationId} AND st.station_id=${q.stationId} AND st.entry_date<=${q.asOf}
        ${q.supplierId ? sql`AND st.supplier_id=${q.supplierId}` : sql``}
    ), debit_cum AS (
      SELECT l.*,SUM(l.signed) OVER(PARTITION BY l.supplier_id ORDER BY l.date,l.created_at,l.id ROWS UNBOUNDED PRECEDING) cum_debit
      FROM ledger l WHERE l.signed>0
    ), credit_total AS (
      SELECT supplier_id,SUM(-signed) total FROM ledger WHERE signed<0 GROUP BY supplier_id
    ), open_debits AS (
      SELECT dc.*,LEAST(dc.signed,GREATEST(0,dc.cum_debit-COALESCE(ct.total,0))) open_amount
      FROM debit_cum dc LEFT JOIN credit_total ct ON ct.supplier_id=dc.supplier_id
    ), bills AS (
      SELECT od.supplier_id,od.id bill_id,od.date bill_date,od.open_amount,
             COALESCE(od.reference_type||CASE WHEN od.reference_id IS NULL THEN '' ELSE ':'||od.reference_id::text END,od.type) reference
      FROM open_debits od WHERE od.open_amount>0
    ), net AS (
      SELECT supplier_id,SUM(signed) balance FROM ledger GROUP BY supplier_id
    )
    SELECT su.id supplier_id,su.name supplier_name,su.credit_days,
      GREATEST(0,-COALESCE(n.balance,0)) paid_ahead,
      COALESCE((SELECT json_agg(json_build_object('billId',b.bill_id,'billDate',b.bill_date,'openAmount',b.open_amount,'reference',b.reference) ORDER BY b.bill_date,b.bill_id)
        FROM bills b WHERE b.supplier_id=su.id),'[]'::json) bills
    FROM suppliers su LEFT JOIN net n ON n.supplier_id=su.id
    WHERE su.organization_id=${q.organizationId} AND su.is_active
      AND EXISTS(SELECT 1 FROM bills b WHERE b.supplier_id=su.id)
      ${q.supplierId ? sql`AND su.id=${q.supplierId}` : sql``}
    ORDER BY su.name,su.id`);
    return {
      rows: (rows as any[]).map((r) => ({
        supplierId: r.supplier_id,
        supplierName: r.supplier_name,
        creditDays: r.credit_days == null ? null : Number(r.credit_days),
        paidAhead: Number(r.paid_ahead),
        bills: (r.bills ?? []).map((b: any) => ({
          billId: b.billId,
          billDate: b.billDate,
          openAmount: Number(b.openAmount),
          reference: b.reference,
        })),
      })),
    };
  }
}
