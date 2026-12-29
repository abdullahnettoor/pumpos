import { sql, type SQL } from 'drizzle-orm';
import { deriveDrawerCashSales, type HandoverExpense } from '@pump/shared';
import type { DbExecutor } from '@pump/db';
import type { CreditSaleRecord, DrawerReconciliation, ShiftReconciliationTotals } from '@pump/core';

export function handoverExpensesJson(
  org: string | SQL,
  station: string | SQL,
  shift: string | SQL,
  filter: SQL = sql`true`,
) {
  return sql<HandoverExpense[]>`COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'id',he.id,'mode',he.mode,'categoryId',he.category_id,'amount',he.amount,
    'note',he.note,'productId',he.product_id,'nozzleId',he.nozzle_id,'quantity',he.quantity,
    'unitPrice',he.unit_price,'vehicleNumber',he.vehicle_number,'postedExpenseId',he.posted_expense_id
    ) ORDER BY he.created_at,he.id) FROM handover_expenses he
    WHERE he.organization_id=${org} AND he.station_id=${station} AND he.shift_id=${shift} AND ${filter}),'[]'::jsonb)`;
}

/**
 * Shift-scoped money/reading SQL shared by the consolidated statements
 * (#229/#230/#231): the drawer-reconciliation totals expression, the
 * credit-sale line shape, and the batched nozzle-reading update. One source
 * for each, so the close path, shift status, and the summary projection can
 * never drift apart.
 */

/**
 * The whole drawer model as ONE jsonb expression: each money source is a
 * scalar aggregate sub-select and the per-seller cash breakdown is a jsonb
 * array. Pair with {@link assembleReconTotals}.
 */
export function reconTotalsJson(shiftId: string | SQL) {
  // Office Records (collections, expenses, income, supplier payments) carry no
  // Shift, so they never reach a Drawer (ADR 0005). Only cash sales do.
  return sql`(SELECT jsonb_build_object(
    'opening_float', (SELECT COALESCE(SUM(opening_float), 0)::float8
      FROM shift_staff_assignments WHERE shift_id = ${shiftId}),
    'handover_cash_drops', (SELECT COALESCE(SUM(cash_drops), 0)::float8
      FROM attendant_handovers WHERE shift_id = ${shiftId}),
    -- Float and drops recorded on the Handovers themselves, so cash sales can
    -- be recovered from the handed-over cash: sales = handed − float + drops.
    'handover_float', (SELECT COALESCE(SUM(opening_float), 0)::float8
      FROM attendant_handovers WHERE shift_id = ${shiftId}),
    -- One Drawer per Attendant/DU assignment (ADR 0005, #278).
    'drawers', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'attendantId', sa.user_id,
        'attendantName', u.full_name,
        'duId', sa.du_id,
        'duCode', du.code,
        'duName', du.name,
        'openingFloat', sa.opening_float::float8,
        'cashDrops', COALESCE(h.cash_drops, 0)::float8,
        'drawerExpenseTotal', COALESCE(h.drawer_expense_total, 0),
        -- Report all own use; expected_cash already excludes metered fuel own use.
        'ownUseTotal', COALESCE(h.own_use_total, 0),
        'expectedCash', h.expected_cash::float8,
        'cashHandedOver', h.cash_handed_over::float8,
        'variance', h.variance_amount::float8,
        'handedOver', h.id IS NOT NULL
      ) ORDER BY du.name, u.full_name)
      FROM shift_staff_assignments sa
      LEFT JOIN users u ON u.id = sa.user_id
      LEFT JOIN dispenser_units du ON du.id = sa.du_id
      LEFT JOIN attendant_handovers h
        ON h.shift_id = sa.shift_id AND h.user_id = sa.user_id AND h.du_id = sa.du_id
      WHERE sa.shift_id = ${shiftId}), '[]'::jsonb),
    'handover_cash', (SELECT COALESCE(SUM(cash_handed_over), 0)::float8
      FROM attendant_handovers WHERE shift_id = ${shiftId}),
    'handover_count', (SELECT COUNT(*)::int FROM attendant_handovers WHERE shift_id = ${shiftId}),
    -- Per-seller cash portion of cash-recorded sales (total − non-cash), with
    -- whether the seller has a DU handover this shift ("inside" sellers' cash
    -- is already declared in their handover cashHandedOver).
    'sellers', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'attendantId', t.attendant_id,
        'fullName', t.full_name,
        'amount', t.amount,
        'inside', t.inside
      )) FROM (
        SELECT
          s.attendant_id,
          u.full_name,
          SUM(s.total_amount - COALESCE(s.non_cash_amount, 0))::float8 AS amount,
          (s.attendant_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM attendant_handovers h
            WHERE h.shift_id = ${shiftId} AND h.user_id = s.attendant_id
          )) AS inside
        FROM sales s
        LEFT JOIN users u ON u.id = s.attendant_id
        WHERE s.shift_id = ${shiftId} AND s.payment_method = 'Cash'
        GROUP BY s.attendant_id, u.full_name
      ) t), '[]'::jsonb)
  ))`;
}

/** Assemble the port shape from the reconTotalsJson payload (shared JS math). */
export function assembleReconTotals(raw: Record<string, any>): ShiftReconciliationTotals {
  const sellers =
    (raw.sellers as Array<{
      attendantId: string | null;
      fullName: string | null;
      amount: number;
      inside: boolean;
    }>) ?? [];
  const handoverCount = Number(raw.handover_count ?? 0);
  // Handed-over cash holds the float and is net of drops; the sales part is
  // handed − float + drops (ADR 0005, #278).
  const handoverCash =
    Number(raw.handover_cash ?? 0) -
    Number(raw.handover_float ?? 0) +
    Number(raw.handover_cash_drops ?? 0);

  // Cash sales for the drawer = the cash attendants declared in their DU handovers
  // (fuel cash is never a `sales` row — it's metered and declared at handover),
  // PLUS merchandise cash from sellers who have NO handover (office/counter staff),
  // whose cash isn't captured anywhere else. Attendants' own merch cash is already
  // inside their handover cashHandedOver. Fall back to all merch cash when there
  // are no handovers at all (legacy / handover-less shifts).
  const merchCashSales = sellers.reduce((acc, s) => acc + Number(s.amount), 0);
  const outsideRows = sellers.filter((s) => !s.inside);
  const nonHandoverMerchCash = outsideRows.reduce((acc, s) => acc + Number(s.amount), 0);

  // Per-seller breakdown of the non-attendant (outside-handover) merch cash,
  // computed from the SAME rows as the total so the two always reconcile.
  // Sales with no seller fall under "Counter / unassigned".
  const rowsForBreakdown = handoverCount > 0 ? outsideRows : sellers;
  const merchCashOutsideHandoverBreakdown = rowsForBreakdown
    .filter((s) => Number(s.amount) !== 0)
    .map((s) => ({
      sellerName: s.attendantId == null ? 'Counter / unassigned' : (s.fullName ?? 'Unknown'),
      amount: Number(s.amount),
    }))
    .sort((a, b) => b.amount - a.amount);

  const drawers = ((raw.drawers as Array<Record<string, any>>) ?? []).map(toDrawer);
  return {
    drawerExpenseTotal: drawers.reduce((s, d) => s + (d.drawerExpenseTotal ?? 0), 0),
    cashSales: handoverCount > 0 ? handoverCash + nonHandoverMerchCash : merchCashSales,
    handoverCash: handoverCount > 0 ? handoverCash : 0,
    merchCashOutsideHandover: handoverCount > 0 ? nonHandoverMerchCash : merchCashSales,
    merchCashOutsideHandoverBreakdown,
    openingFloat: Number(raw.opening_float ?? 0),
    handoverCashDrops: Number(raw.handover_cash_drops ?? 0),
    drawers,
  };
}

function toDrawer(d: Record<string, any>): DrawerReconciliation {
  const handedOver = Boolean(d.handedOver);
  const openingFloat = Number(d.openingFloat ?? 0);
  const cashDrops = Number(d.cashDrops ?? 0);
  const expectedCash = handedOver ? Number(d.expectedCash ?? 0) : null;
  return {
    attendantId: d.attendantId,
    attendantName: d.attendantName ?? null,
    duId: d.duId,
    duCode: d.duCode ?? null,
    duName: d.duName ?? null,
    openingFloat,
    drawerExpenseTotal: Number(d.drawerExpenseTotal ?? 0),
    ownUseTotal: Number(d.ownUseTotal ?? 0),
    cashSales:
      expectedCash == null
        ? null
        : deriveDrawerCashSales({
            expectedCash,
            openingFloat,
            cashDrops,
            drawerExpenseTotal: Number(d.drawerExpenseTotal ?? 0),
          }),
    cashDrops,
    expectedCash,
    cashHandedOver: handedOver ? Number(d.cashHandedOver ?? 0) : null,
    variance: handedOver ? Number(d.variance ?? 0) : null,
  };
}

/** The raw jsonb row shape produced by {@link creditSaleLinesJson}. */
export interface CreditSaleLineRow {
  id: string;
  amount: string;
  quantity: string | null;
  unitPrice: string | null;
  notes: string | null;
  duId: string | null;
  attendantId: string | null;
  customerId: string | null;
  vehicleId: string | null;
  productId: string | null;
  customerName: string | null;
  productName: string | null;
  productCode: string | null;
  unit: string | null;
  vehicleNumber: string | null;
}

/**
 * The shift's credit-sale line items (transactionType 'Credit Sale' /
 * referenceType CREDIT_SALE) with customer/product/vehicle enrichment, as one
 * jsonb array. Numerics render as strings (drizzle shape); consumers apply
 * their own coercion — {@link toCreditSaleRecord} for the core port shape.
 */
export function creditSaleLinesJson(shiftId: string) {
  return sql`
  COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', ct.id,
      'amount', ct.amount::text,
      'quantity', ct.quantity::text,
      'unitPrice', ct.unit_price::text,
      'notes', ct.notes,
      'duId', ct.du_id,
      'attendantId', ct.attendant_id,
      'customerId', ct.customer_id,
      'vehicleId', ct.vehicle_id,
      'productId', ct.product_id,
      'customerName', cust.name,
      'productName', prod.name,
      'productCode', prod.code,
      'unit', prod.unit,
      'vehicleNumber', cv.registration_number
    ) ORDER BY ct.created_at, ct.id)
    FROM customer_transactions ct
    JOIN shifts tenant_shift ON tenant_shift.id = ct.shift_id
    LEFT JOIN customers cust ON cust.id = ct.customer_id AND cust.organization_id = tenant_shift.organization_id
    LEFT JOIN products prod ON prod.id = ct.product_id AND prod.organization_id = tenant_shift.organization_id
    LEFT JOIN customer_vehicles cv ON cv.id = ct.vehicle_id AND cv.organization_id = tenant_shift.organization_id
    WHERE ct.shift_id = ${shiftId}
      AND ct.transaction_type = 'Credit Sale'
      AND ct.reference_type = 'CREDIT_SALE'), '[]'::jsonb)
`;
}

/**
 * Σ the shift's OMC Card Sales (transactionType 'OMC Sale' / referenceType
 * OMC_CARD_SALE) as one scalar sub-select, the same Shift scope as
 * {@link creditSaleLinesJson}. OMC fuel settles into the OMC Wallet: it is a
 * payment bucket of the Shift's total sales, never drawer cash or a receivable.
 */
export function omcCardSalesTotal(shiftId: string) {
  return sql`
  (SELECT COALESCE(SUM(ct.amount), 0)::float8
    FROM customer_transactions ct
    WHERE ct.shift_id = ${shiftId}
      AND ct.transaction_type = 'OMC Sale'
      AND ct.reference_type = 'OMC_CARD_SALE')
`;
}

/**
 * How the Shift's Product Sales were paid when no Handover declares it, as one
 * jsonb object `{ card, upi, credit }` (a sub-select of the same Shift scope).
 * A Handover declares its own seller's card/UPI, so only sales by someone with
 * NO Handover this Shift (counter staff, an unassigned seller) are counted here
 * (the same "inside a Handover" test as {@link reconTotalsJson}'s cash
 * sellers). Cash is not here: the recon already carries it.
 *  - Card / UPI method: the whole sale total.
 *  - Cash method with a non-cash portion: that portion. The sale records no
 *    rail for it, so it is counted as card.
 *  - Credit method: the sale total, whoever sold it. Its ledger row is typed
 *    'SALE' (not 'CREDIT_SALE'), so {@link creditSaleLinesJson} never sees it.
 * With these the payment split adds up to the Shift's total sales.
 */
export function productSalePaymentsJson(shiftId: string) {
  return sql`
  (SELECT jsonb_build_object(
      'card', COALESCE(SUM(t.total) FILTER (WHERE NOT t.inside AND t.method = 'Card'), 0)
        + COALESCE(SUM(t.non_cash) FILTER (WHERE NOT t.inside AND t.method = 'Cash'), 0),
      'upi', COALESCE(SUM(t.total) FILTER (WHERE NOT t.inside AND t.method = 'UPI'), 0),
      'credit', COALESCE(SUM(t.total) FILTER (WHERE t.method = 'Credit'), 0)
    )
    FROM (
      SELECT
        s.payment_method AS method,
        s.total_amount::float8 AS total,
        COALESCE(s.non_cash_amount, 0)::float8 AS non_cash,
        (s.attendant_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM attendant_handovers h
          WHERE h.shift_id = ${shiftId} AND h.user_id = s.attendant_id
        )) AS inside
      FROM sales s
      WHERE s.shift_id = ${shiftId} AND s.sale_type <> 'Fuel'
    ) t)
`;
}

/** Coerce a credit-sale line into the core CreditSaleRecord port shape. */
export function toCreditSaleRecord(r: CreditSaleLineRow): CreditSaleRecord {
  return {
    id: r.id,
    amount: Number(r.amount),
    quantity: r.quantity != null ? Number(r.quantity) : null,
    unitPrice: r.unitPrice != null ? Number(r.unitPrice) : null,
    notes: r.notes ?? null,
    duId: r.duId ?? null,
    attendantId: r.attendantId ?? null,
    customerId: r.customerId ?? '',
    vehicleId: r.vehicleId ?? null,
    productId: r.productId ?? null,
    customerName: r.customerName ?? 'Customer',
    productName: r.productName ?? null,
    productCode: r.productCode ?? null,
    vehicleNumber: r.vehicleNumber ?? null,
  };
}

/**
 * Batched nozzle-reading update: ONE `UPDATE … FROM (VALUES …)` statement for
 * any number of nozzles (#229/#231) — the per-row loop cost a round-trip per
 * nozzle inside money-path transactions. testingVolume is only written when
 * provided (handover path), preserving the stored value otherwise.
 */
export async function updateReadingColumns(
  db: DbExecutor,
  rows: { id: string; closingReading: string; volumeSold: string; testingVolume?: string }[],
): Promise<void> {
  if (rows.length === 0) return;
  const withTesting = rows.some((r) => r.testingVolume !== undefined);
  const values = sql.join(
    rows.map((r) =>
      withTesting
        ? sql`(${r.id}::uuid, ${r.closingReading}::numeric, ${r.volumeSold}::numeric, ${r.testingVolume ?? null}::numeric)`
        : sql`(${r.id}::uuid, ${r.closingReading}::numeric, ${r.volumeSold}::numeric)`,
    ),
    sql`, `,
  );
  if (withTesting) {
    await db.execute(sql`
      UPDATE nozzle_readings nr SET
        closing_reading = v.closing_reading,
        volume_sold = v.volume_sold,
        testing_volume = COALESCE(v.testing_volume, nr.testing_volume)
      FROM (VALUES ${values}) AS v(id, closing_reading, volume_sold, testing_volume)
      WHERE nr.id = v.id
    `);
  } else {
    await db.execute(sql`
      UPDATE nozzle_readings nr SET
        closing_reading = v.closing_reading,
        volume_sold = v.volume_sold
      FROM (VALUES ${values}) AS v(id, closing_reading, volume_sold)
      WHERE nr.id = v.id
    `);
  }
}
