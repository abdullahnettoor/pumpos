import { sql } from 'drizzle-orm';
import type { DbClient } from '@pump/db';
import type { DayBookReader, DayBookSource } from '@pump/core';
import { formatShiftLabel, round2, type DayBookEntry, type DayBookVoucherType } from '@pump/shared';
import { shiftSequenceSql } from '../shift-sequence-sql.js';

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export class DrizzleDayBookReportReader implements DayBookReader {
  constructor(private readonly db: DbClient) {}

  async read(query: {
    organizationId: string;
    stationId: string;
    date: string;
    timeZone: string;
    accountId?: string;
  }): Promise<DayBookSource> {
    const entries: DayBookEntry[] = [];

    if (!query.accountId) {
      const sales = (await this.db.execute(sql`
      SELECT sales.id, sales.document_number AS "voucherNo",
        to_char(sales.created_at AT TIME ZONE ${query.timeZone}, 'HH24:MI') AS time,
        sales.sale_type AS "saleType", sales.payment_method AS "paymentMethod", sales.total_amount::float8 AS amount,
        COALESCE(c.name, CASE WHEN sales.buyer_details IS NOT NULL THEN sales.buyer_details->>'name' ELSE NULL END, 'Walk-in') AS party,
        bd.business_date AS "businessDate", ${shiftSequenceSql('s')} AS "shiftSequence"
      FROM sales sales
      INNER JOIN business_days bd ON bd.id = sales.business_day_id
        AND bd.organization_id = ${query.organizationId}::uuid
        AND bd.station_id = ${query.stationId}::uuid
      INNER JOIN shifts s ON s.id = sales.shift_id
        AND s.organization_id = ${query.organizationId}::uuid
        AND s.station_id = ${query.stationId}::uuid
      LEFT JOIN customers c ON c.id = sales.customer_id
        AND c.organization_id = ${query.organizationId}::uuid
      WHERE sales.organization_id = ${query.organizationId}::uuid
        AND sales.station_id = ${query.stationId}::uuid
        AND bd.business_date = ${query.date}
        AND sales.sale_type <> 'Fuel'
        AND sales.payment_method <> 'Credit'
      ORDER BY sales.created_at, sales.id
    `)) as unknown as Array<Record<string, unknown>>;

      for (const row of sales) {
        const amount = round2(Number(row.amount ?? 0));
        entries.push({
          id: text(row.id),
          time: text(row.time, '--:--'),
          type: 'Sale',
          voucherNo: text(row.voucherNo),
          shift: formatShiftLabel(
            text(row.businessDate),
            typeof row.shiftSequence === 'number'
              ? row.shiftSequence
              : Number(row.shiftSequence ?? 0),
          ),
          party: text(row.party, 'Walk-in'),
          particulars: text(row.saleType, 'Sale'),
          detail: text(row.paymentMethod) || null,
          debit: amount,
          credit: null,
        });
      }

      const fuelSales = (await this.db.execute(sql`
      SELECT s.id AS "shiftId", bd.business_date AS "businessDate",
        to_char(MIN(nr.created_at) AT TIME ZONE ${query.timeZone}, 'HH24:MI') AS time,
        COALESCE(p.name, 'Fuel') AS product,
        n.product_id AS "productId",
        SUM(COALESCE(nr.volume_sold - nr.testing_volume, 0))::float8 AS litres,
        SUM(COALESCE((nr.volume_sold - nr.testing_volume) * nr.unit_price, 0))::float8 AS amount,
        ${shiftSequenceSql('s')} AS "shiftSequence"
      FROM nozzle_readings nr
      INNER JOIN shifts s ON s.id = nr.shift_id
        AND s.organization_id = ${query.organizationId}::uuid
        AND s.station_id = ${query.stationId}::uuid
      INNER JOIN business_days bd ON bd.id = s.business_day_id
        AND bd.organization_id = ${query.organizationId}::uuid
        AND bd.station_id = ${query.stationId}::uuid
      LEFT JOIN nozzles n ON n.id = nr.nozzle_id
        AND n.organization_id = ${query.organizationId}::uuid
        AND n.station_id = ${query.stationId}::uuid
      LEFT JOIN products p ON p.id = n.product_id
        AND p.organization_id = ${query.organizationId}::uuid
      WHERE bd.business_date = ${query.date}
        AND COALESCE(nr.volume_sold - nr.testing_volume, 0) > 0
      GROUP BY s.id, bd.business_date, p.name, n.product_id
      ORDER BY MIN(nr.created_at), s.id
    `)) as unknown as Array<Record<string, unknown>>;

      for (const row of fuelSales) {
        const amount = round2(Number(row.amount ?? 0));
        if (amount <= 0) continue;
        entries.push({
          id: `fuel:${text(row.shiftId)}:${text(row.product)}`,
          time: text(row.time, '--:--'),
          type: 'Sale',
          voucherNo: '',
          shift: formatShiftLabel(
            text(row.businessDate),
            typeof row.shiftSequence === 'number'
              ? row.shiftSequence
              : Number(row.shiftSequence ?? 0),
          ),
          party: 'Walk-in',
          particulars: `${text(row.product, 'Fuel')} fuel sale`,
          detail: `${round2(Number(row.litres ?? 0))} L · nozzle readings`,
          debit: amount,
          credit: null,
          grossAmount: amount,
          sourceShiftId: text(row.shiftId),
          sourceProductId: text(row.productId),
        });
      }

      const creditSales = (await this.db.execute(sql`
        SELECT ct.id,
          to_char(ct.created_at AT TIME ZONE ${query.timeZone}, 'HH24:MI') AS time,
          ct.amount::float8 AS amount,
          ct.quantity::float8 AS quantity,
          ct.shift_id AS "sourceShiftId",
          ct.product_id AS "sourceProductId",
          ct.reference_type AS "referenceType",
          COALESCE(c.name, 'Walk-in') AS party,
          COALESCE(p.name, 'Fuel') AS product,
          bd.business_date AS "businessDate",
          ${shiftSequenceSql('s')} AS "shiftSequence"
        FROM customer_transactions ct
        INNER JOIN business_days bd ON bd.id = ct.business_day_id
          AND bd.organization_id = ${query.organizationId}::uuid
          AND bd.station_id = ${query.stationId}::uuid
        LEFT JOIN customers c ON c.id = ct.customer_id
          AND c.organization_id = ${query.organizationId}::uuid
        LEFT JOIN products p ON p.id = ct.product_id
          AND p.organization_id = ${query.organizationId}::uuid
        LEFT JOIN shifts s ON s.id = ct.shift_id
          AND s.organization_id = ${query.organizationId}::uuid
          AND s.station_id = ${query.stationId}::uuid
        WHERE bd.business_date = ${query.date}
          AND ct.transaction_type = 'Credit Sale'
          AND ct.reference_type IN ('CREDIT_SALE', 'SALE')
        ORDER BY ct.created_at, ct.id
      `)) as unknown as Array<Record<string, unknown>>;

      for (const row of creditSales) {
        const amount = round2(Number(row.amount ?? 0));
        entries.push({
          id: text(row.id),
          time: text(row.time, '--:--'),
          type: 'Credit sale',
          voucherNo: '',
          shift: formatShiftLabel(
            text(row.businessDate),
            typeof row.shiftSequence === 'number'
              ? row.shiftSequence
              : Number(row.shiftSequence ?? 0),
          ),
          party: text(row.party, 'Walk-in'),
          particulars:
            text(row.referenceType) === 'CREDIT_SALE'
              ? `${text(row.product, 'Fuel')} on credit`
              : `${text(row.product, 'Product')} credit sale`,
          detail: row.quantity == null ? null : `${round2(Number(row.quantity ?? 0))} L`,
          debit: amount,
          credit: null,
          sourceShiftId: text(row.sourceShiftId) || undefined,
          sourceProductId: text(row.sourceProductId) || undefined,
        });
      }
    }

    const ledger = (await this.db.execute(sql`
      SELECT le.id, le.entry_date AS date,
        to_char(le.created_at AT TIME ZONE ${query.timeZone}, 'HH24:MI') AS time,
        le.source_type AS "sourceType", le.source_id AS "sourceId", le.transfer_id AS "transferId",
        le.direction, le.amount::float8 AS amount, le.notes,
        le.account_id AS "accountId", fa.name AS "accountName",
        COALESCE(e.document_number, i.document_number, c.document_number, st.document_number, '') AS "voucherNo",
        CASE
          WHEN le.source_type = 'COLLECTION' THEN COALESCE(customer.name, 'Customer')
          WHEN le.source_type = 'INCOME' THEN COALESCE(i.payer, ic.name, 'Income')
          WHEN le.source_type = 'EXPENSE' THEN COALESCE(ec.name, e.description, 'Expense')
          WHEN le.source_type = 'SUPPLIER_PAYMENT' THEN COALESCE(supplier.name, 'Supplier')
          WHEN le.source_type IN ('TRANSFER','DEPOSIT') THEN COALESCE(fa.name, 'Own accounts')
          ELSE COALESCE(fa.name, 'Station')
        END AS party,
        CASE
          WHEN le.source_type = 'COLLECTION' THEN COALESCE(customer.name, 'Collection')
          WHEN le.source_type = 'INCOME' THEN COALESCE(i.description, i.payer, 'Income')
          WHEN le.source_type = 'EXPENSE' THEN COALESCE(e.description, 'Expense')
          WHEN le.source_type = 'SUPPLIER_PAYMENT' THEN 'Supplier payment'
          WHEN le.source_type IN ('TRANSFER','DEPOSIT') THEN 'Transfer'
          ELSE COALESCE(le.notes, le.source_type, 'Ledger entry')
        END AS particulars
      FROM ledger_entries le
      LEFT JOIN financial_accounts fa ON fa.id = le.account_id
        AND fa.organization_id = ${query.organizationId}::uuid
        AND (fa.station_id = ${query.stationId}::uuid OR fa.station_id IS NULL)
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
      LEFT JOIN supplier_transactions st ON st.id = le.source_id AND st.organization_id = ${query.organizationId}::uuid
        AND st.station_id = ${query.stationId}::uuid AND le.source_type = 'SUPPLIER_PAYMENT'
      LEFT JOIN suppliers supplier ON supplier.id = st.supplier_id
        AND supplier.organization_id = ${query.organizationId}::uuid
      WHERE le.organization_id = ${query.organizationId}::uuid
        AND (le.station_id = ${query.stationId}::uuid OR le.station_id IS NULL)
        AND le.entry_date = ${query.date}
        AND (${query.accountId ?? null}::uuid IS NULL OR le.account_id = ${query.accountId ?? null}::uuid)
      ORDER BY le.created_at, le.id
    `)) as unknown as Array<Record<string, unknown>>;

    const ledgerType: Record<string, DayBookVoucherType> = {
      SALE_CASH: 'Sale',
      SALE_CARD: 'Sale',
      SALE_OMC: 'Sale',
      COLLECTION: 'Collection',
      INCOME: 'Income',
      EXPENSE: 'Expense',
      SUPPLIER_PAYMENT: 'Supplier payment',
      TRANSFER: 'Transfer',
      DEPOSIT: 'Transfer',
      SETTLEMENT: 'Settlement',
      BANK_CHARGE: 'Bank charge',
      INTEREST: 'Income',
      ADJUSTMENT: 'Adjustment',
    };
    for (const row of ledger) {
      const sourceType = text(row.sourceType);
      if (
        (sourceType === 'SALE_CASH' || sourceType === 'SALE_CARD' || sourceType === 'SALE_OMC') &&
        !query.accountId
      )
        continue;
      const type = ledgerType[sourceType];
      if (!type) continue;
      const amount = round2(Number(row.amount ?? 0));
      entries.push({
        id: text(row.id),
        time: text(row.time, '--:--'),
        type,
        voucherNo: text(row.voucherNo),
        shift: null,
        party: text(row.party, text(row.accountName, 'Station')),
        particulars: text(row.particulars, type),
        detail: text(row.notes) || null,
        debit: row.direction === 'in' ? amount : null,
        credit: row.direction === 'out' ? amount : null,
        accountId: text(row.accountId) || undefined,
        accountName: text(row.accountName) || undefined,
        transferId: text(row.transferId) || text(row.sourceId) || undefined,
      });
    }
    if (!query.accountId) {
      const purchases = (await this.db.execute(sql`
      SELECT p.id, p.document_number AS "voucherNo",
        to_char(p.created_at AT TIME ZONE ${query.timeZone}, 'HH24:MI') AS time,
        p.amount::float8 AS amount, COALESCE(s.name, 'Supplier') AS party,
        CASE WHEN p.business_day_id IS NOT NULL THEN 'Product purchase' ELSE 'Fuel purchase' END AS particulars
      FROM purchases p
      LEFT JOIN suppliers s ON s.id = p.supplier_id
        AND s.organization_id = ${query.organizationId}::uuid
      WHERE p.organization_id = ${query.organizationId}::uuid
        AND p.station_id = ${query.stationId}::uuid
        AND (
          (p.business_day_id IS NOT NULL AND p.business_day_id IN (
            SELECT bd.id FROM business_days bd
            WHERE bd.organization_id = ${query.organizationId}::uuid
              AND bd.station_id = ${query.stationId}::uuid
              AND bd.business_date = ${query.date}
          ))
          OR (p.business_day_id IS NULL AND p.entry_date = ${query.date})
        )
      ORDER BY p.created_at, p.id
    `)) as unknown as Array<Record<string, unknown>>;
      for (const row of purchases) {
        entries.push({
          id: text(row.id),
          time: text(row.time, '--:--'),
          type: 'Purchase',
          voucherNo: text(row.voucherNo),
          shift: null,
          party: text(row.party, 'Supplier'),
          particulars: text(row.particulars, 'Purchase'),
          detail: null,
          debit: null,
          credit: round2(Number(row.amount ?? 0)),
        });
      }

      const decantations = (await this.db.execute(sql`
      SELECT d.id, d.document_number AS "voucherNo",
        to_char(d.created_at AT TIME ZONE ${query.timeZone}, 'HH24:MI') AS time,
        d.tanker_number AS "tankerNumber", d.driver_name AS "driverName"
      FROM decantations d
      INNER JOIN business_days bd ON bd.id = d.business_day_id
        AND bd.organization_id = ${query.organizationId}::uuid
        AND bd.station_id = ${query.stationId}::uuid
      WHERE d.organization_id = ${query.organizationId}::uuid
        AND d.station_id = ${query.stationId}::uuid
        AND d.status <> 'DRAFT'
        AND bd.business_date = ${query.date}
      ORDER BY d.created_at, d.id
    `)) as unknown as Array<Record<string, unknown>>;
      for (const row of decantations) {
        entries.push({
          id: text(row.id),
          time: text(row.time, '--:--'),
          type: 'Decantation',
          voucherNo: text(row.voucherNo),
          shift: null,
          party: text(row.tankerNumber, 'Tanker'),
          particulars: 'Fuel decantation',
          detail: text(row.driverName) || null,
          debit: null,
          credit: null,
        });
      }
    }

    return { entries };
  }
}
