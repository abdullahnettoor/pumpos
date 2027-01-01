import { and, eq, inArray, sql } from 'drizzle-orm';
import { schema, type DbExecutor } from '@pump/db';
import type {
  OpenShiftSetupRepository,
  ReattributionCounts,
  ShiftSetupHandoverUpdate,
  ShiftSetupOpeningReadingUpdate,
  ShiftSetupReattribution,
  ShiftSetupSnapshot,
} from '@pump/core';
import { parseShiftActivityCounts, shiftActivityCountsJsonSql } from './shift-activity-sql.js';

/**
 * Drizzle adapter for {@link OpenShiftSetupRepository} (#843).
 *
 * All reads and writes run inside the caller's transaction after
 * Station -> Business Day -> Shift locks have been acquired by
 * `UpdateOpenShiftSetup`. Every query is scoped to `organizationId`.
 */
export class DrizzleOpenShiftSetupRepository implements OpenShiftSetupRepository {
  constructor(private readonly db: DbExecutor) {}

  async loadSnapshot(
    organizationId: string,
    stationId: string,
    shiftId: string,
  ): Promise<ShiftSetupSnapshot> {
    const [row] = (await this.db.execute(sql`
      SELECT
        ${shiftActivityCountsJsonSql(shiftId, organizationId, stationId)} AS activity,
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'id', sa.id,
            'userId', sa.user_id,
            'duId', sa.du_id,
            'openingFloat', sa.opening_float::float8,
            'duCode', du.code,
            'duName', du.name
          ))
          FROM shift_staff_assignments sa
          JOIN shifts sh ON sh.id = sa.shift_id AND sh.organization_id = ${organizationId} AND sh.station_id = ${stationId}
          LEFT JOIN dispenser_units du ON du.id = sa.du_id AND du.organization_id = ${organizationId} AND du.station_id = ${stationId}
          WHERE sa.shift_id = ${shiftId}), '[]'::jsonb) AS staff_assignments,
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'id', l.id,
            'terminalId', l.terminal_id,
            'duId', l.du_id
          ))
          FROM shift_terminal_links l
          JOIN shifts sh ON sh.id = l.shift_id AND sh.organization_id = ${organizationId} AND sh.station_id = ${stationId}
          WHERE l.shift_id = ${shiftId}), '[]'::jsonb) AS terminal_links,
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'id', h.id,
            'attendantId', h.user_id,
            'duId', h.du_id,
            'openingFloat', h.opening_float::float8,
            'expectedSales', h.expected_sales::float8,
            'cardHandedOver', h.card_handed_over::float8,
            'upiHandedOver', h.upi_handed_over::float8,
            'creditHandedOver', h.credit_handed_over::float8,
            'cashDrops', h.cash_drops::float8,
            'drawerExpenseTotal', h.drawer_expense_total,
            'fuelOwnUseTotal', (SELECT COALESCE(SUM(e.amount), 0)::float8
              FROM handover_expenses e
              WHERE e.organization_id = ${organizationId} AND e.station_id = ${stationId}
                AND e.shift_id = ${shiftId} AND e.handover_id = h.id
                AND e.mode = 'STOCK_OWN_USE' AND e.nozzle_id IS NOT NULL),
            'cashHandedOver', h.cash_handed_over::float8,
            'expectedCash', h.expected_cash::float8,
            'varianceAmount', h.variance_amount::float8,
            'creditSales', (SELECT COALESCE(SUM(ct.amount), 0)::float8
              FROM customer_transactions ct
              WHERE ct.shift_id = ${shiftId} AND ct.attendant_id = h.user_id AND ct.du_id = h.du_id
                AND ct.transaction_type = 'Credit Sale' AND ct.reference_type = 'CREDIT_SALE'),
            'omcCardSales', (SELECT COALESCE(SUM(ct.amount), 0)::float8
              FROM customer_transactions ct
              WHERE ct.shift_id = ${shiftId} AND ct.attendant_id = h.user_id AND ct.du_id = h.du_id
                AND ct.transaction_type = 'OMC Sale' AND ct.reference_type = 'OMC_CARD_SALE'),
            'merchandiseCash', (SELECT COALESCE(SUM(s.total_amount - COALESCE(s.non_cash_amount, 0)), 0)::float8
              FROM sales s
              WHERE s.shift_id = ${shiftId} AND s.attendant_id = h.user_id
                AND s.sale_type <> 'Fuel' AND s.payment_method = 'Cash')
          ))
          FROM attendant_handovers h
          WHERE h.shift_id = ${shiftId} AND h.organization_id = ${organizationId} AND h.station_id = ${stationId}), '[]'::jsonb) AS handovers,
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'terminalId', e.terminal_id,
            'duId', e.du_id,
            'cardAmount', e.card_amount::float8,
            'upiAmount', e.upi_amount::float8
          ))
          FROM handover_terminal_entries e
          WHERE e.shift_id = ${shiftId} AND e.organization_id = ${organizationId} AND e.station_id = ${stationId}
            AND (e.card_amount <> 0 OR e.upi_amount <> 0)), '[]'::jsonb) AS non_zero_terminal_entries,
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'attendantId', t.attendant_id,
            'cnt', t.cnt
          )) FROM (
            SELECT s.attendant_id, COUNT(*)::int AS cnt
            FROM sales s
            JOIN shifts sh ON sh.id = s.shift_id AND sh.organization_id = ${organizationId} AND sh.station_id = ${stationId}
            WHERE s.shift_id = ${shiftId} AND s.attendant_id IS NOT NULL
            GROUP BY s.attendant_id
          ) t), '[]'::jsonb) AS sales_counts,
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'attendantId', t.attendant_id,
            'duId', t.du_id,
            'cnt', t.cnt
          )) FROM (
            SELECT ct.attendant_id, ct.du_id, COUNT(*)::int AS cnt
            FROM customer_transactions ct
            JOIN shifts sh ON sh.id = ct.shift_id AND sh.organization_id = ${organizationId} AND sh.station_id = ${stationId}
            WHERE ct.shift_id = ${shiftId} AND ct.attendant_id IS NOT NULL AND ct.du_id IS NOT NULL
            GROUP BY ct.attendant_id, ct.du_id
          ) t), '[]'::jsonb) AS customer_txn_counts,
        COALESCE((SELECT jsonb_agg(DISTINCT ct.du_id)
          FROM customer_transactions ct
          JOIN shifts sh ON sh.id = ct.shift_id AND sh.organization_id = ${organizationId} AND sh.station_id = ${stationId}
          WHERE ct.shift_id = ${shiftId} AND ct.du_id IS NOT NULL), '[]'::jsonb) AS customer_txn_du_ids,
        COALESCE((SELECT jsonb_agg(DISTINCT nz.du_id)
          FROM nozzle_readings nr
          JOIN shifts sh ON sh.id = nr.shift_id AND sh.organization_id = ${organizationId} AND sh.station_id = ${stationId}
          JOIN nozzles nz ON nz.id = nr.nozzle_id AND nz.organization_id = ${organizationId} AND nz.station_id = ${stationId}
          WHERE nr.shift_id = ${shiftId}
            AND (nr.closing_reading <> nr.opening_reading OR nr.testing_volume <> 0)), '[]'::jsonb) AS dirty_nozzle_reading_du_ids,
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'id', nr.id,
            'nozzleId', nr.nozzle_id,
            'duId', nz.du_id,
            'nozzleName', nz.name,
            'openingReading', nr.opening_reading::float8,
            'closingReading', nr.closing_reading::float8,
            'testingVolume', nr.testing_volume::float8,
            'unitPrice', COALESCE(nr.unit_price, 0)::float8,
            'hasPriorClosedShift', EXISTS (
              SELECT 1
              FROM nozzle_readings prev_nr
              JOIN shifts prev_sh ON prev_sh.id = prev_nr.shift_id
              WHERE prev_nr.nozzle_id = nr.nozzle_id
                AND prev_sh.organization_id = ${organizationId}
                AND prev_sh.station_id = ${stationId}
                AND prev_sh.id <> ${shiftId}
                AND prev_sh.status IN ('CLOSED', 'LOCKED')
            )
          ) ORDER BY nz.name, nr.id)
          FROM nozzle_readings nr
          JOIN shifts sh ON sh.id = nr.shift_id AND sh.organization_id = ${organizationId} AND sh.station_id = ${stationId}
          JOIN nozzles nz ON nz.id = nr.nozzle_id AND nz.organization_id = ${organizationId} AND nz.station_id = ${stationId}
          WHERE nr.shift_id = ${shiftId}), '[]'::jsonb) AS nozzle_readings
    `)) as unknown as [Record<string, any>];

    const salesCountsByAttendant = new Map<string, number>();
    for (const s of (row.sales_counts as Array<{ attendantId: string; cnt: number }>) ?? []) {
      salesCountsByAttendant.set(s.attendantId, Number(s.cnt));
    }
    const customerTxnCountsByUserDu = new Map<string, number>();
    for (const ct of (row.customer_txn_counts as Array<{
      attendantId: string;
      duId: string;
      cnt: number;
    }>) ?? []) {
      customerTxnCountsByUserDu.set(`${ct.attendantId}::${ct.duId}`, Number(ct.cnt));
    }

    return {
      activity: parseShiftActivityCounts(row.activity),
      staffAssignments: (row.staff_assignments as ShiftSetupSnapshot['staffAssignments']) ?? [],
      terminalLinks: (row.terminal_links as ShiftSetupSnapshot['terminalLinks']) ?? [],
      handovers: (row.handovers as ShiftSetupSnapshot['handovers']) ?? [],
      nozzleReadings: (row.nozzle_readings as ShiftSetupSnapshot['nozzleReadings']) ?? [],
      nonZeroTerminalEntries:
        (row.non_zero_terminal_entries as ShiftSetupSnapshot['nonZeroTerminalEntries']) ?? [],
      salesCountsByAttendant,
      customerTxnCountsByUserDu,
      customerTxnDuIds: new Set(((row.customer_txn_du_ids as string[]) ?? []).filter(Boolean)),
      dirtyNozzleReadingDuIds: new Set(
        ((row.dirty_nozzle_reading_du_ids as string[]) ?? []).filter(Boolean),
      ),
    };
  }

  async replaceStaffAssignments(
    organizationId: string,
    shiftId: string,
    assignments: Array<{ userId: string; duId: string; openingFloat: string }>,
  ): Promise<void> {
    const owned = await this.verifyShiftOwned(organizationId, shiftId);
    if (!owned) return;

    const existing = await this.db
      .select({ id: schema.shiftStaffAssignments.id, duId: schema.shiftStaffAssignments.duId })
      .from(schema.shiftStaffAssignments)
      .where(eq(schema.shiftStaffAssignments.shiftId, shiftId));
    const existingByDu = new Map(existing.map((r) => [r.duId, r.id]));
    const nextDus = new Set(assignments.map((a) => a.duId));

    const removedIds = existing.filter((r) => !nextDus.has(r.duId)).map((r) => r.id);
    if (removedIds.length > 0) {
      await this.db
        .delete(schema.shiftStaffAssignments)
        .where(
          and(
            eq(schema.shiftStaffAssignments.shiftId, shiftId),
            inArray(schema.shiftStaffAssignments.id, removedIds),
          ),
        );
    }

    const toInsert: Array<{ shiftId: string; userId: string; duId: string; openingFloat: string }> =
      [];
    for (const a of assignments) {
      const existingId = existingByDu.get(a.duId);
      if (existingId) {
        await this.db
          .update(schema.shiftStaffAssignments)
          .set({ userId: a.userId, openingFloat: a.openingFloat })
          .where(
            and(
              eq(schema.shiftStaffAssignments.id, existingId),
              eq(schema.shiftStaffAssignments.shiftId, shiftId),
            ),
          );
      } else {
        toInsert.push({ shiftId, userId: a.userId, duId: a.duId, openingFloat: a.openingFloat });
      }
    }
    if (toInsert.length > 0) {
      await this.db.insert(schema.shiftStaffAssignments).values(toInsert);
    }
  }

  async replaceTerminalLinks(
    organizationId: string,
    shiftId: string,
    links: Array<{ terminalId: string; duId: string | null }>,
  ): Promise<void> {
    const owned = await this.verifyShiftOwned(organizationId, shiftId);
    if (!owned) return;

    const existing = await this.db
      .select({
        id: schema.shiftTerminalLinks.id,
        terminalId: schema.shiftTerminalLinks.terminalId,
      })
      .from(schema.shiftTerminalLinks)
      .where(eq(schema.shiftTerminalLinks.shiftId, shiftId));
    const existingByTerminal = new Map(existing.map((r) => [r.terminalId, r.id]));
    const nextTerminals = new Set(links.map((l) => l.terminalId));

    const removedIds = existing.filter((r) => !nextTerminals.has(r.terminalId)).map((r) => r.id);
    if (removedIds.length > 0) {
      await this.db
        .delete(schema.shiftTerminalLinks)
        .where(
          and(
            eq(schema.shiftTerminalLinks.shiftId, shiftId),
            inArray(schema.shiftTerminalLinks.id, removedIds),
          ),
        );
    }

    const toInsert: Array<{ shiftId: string; terminalId: string; duId: string | null }> = [];
    for (const l of links) {
      const existingId = existingByTerminal.get(l.terminalId);
      if (existingId) {
        await this.db
          .update(schema.shiftTerminalLinks)
          .set({ duId: l.duId })
          .where(
            and(
              eq(schema.shiftTerminalLinks.id, existingId),
              eq(schema.shiftTerminalLinks.shiftId, shiftId),
            ),
          );
      } else {
        toInsert.push({ shiftId, terminalId: l.terminalId, duId: l.duId });
      }
    }
    if (toInsert.length > 0) {
      await this.db.insert(schema.shiftTerminalLinks).values(toInsert);
    }
  }

  async updateHandoverReconciliations(
    organizationId: string,
    stationId: string,
    updates: ShiftSetupHandoverUpdate[],
  ): Promise<void> {
    for (const u of updates) {
      await this.db
        .update(schema.attendantHandovers)
        .set({
          openingFloat: u.openingFloat,
          ...(u.expectedSales !== undefined ? { expectedSales: u.expectedSales } : {}),
          expectedCash: u.expectedCash,
          varianceAmount: u.varianceAmount,
        })
        .where(
          and(
            eq(schema.attendantHandovers.id, u.id),
            eq(schema.attendantHandovers.organizationId, organizationId),
            eq(schema.attendantHandovers.stationId, stationId),
          ),
        );
    }
  }

  async reattributeRecords(
    organizationId: string,
    stationId: string,
    shiftId: string,
    moves: ShiftSetupReattribution[],
  ): Promise<ReattributionCounts> {
    const owned = await this.verifyShiftOwned(organizationId, shiftId, stationId);
    if (!owned) return { handovers: 0, sales: 0, customerTransactions: 0 };

    // Snapshot sales IDs per outgoing attendant BEFORE any UPDATE so swaps
    // (e.g. DU1: A→B, DU2: B→A) cannot clobber each other sequentially.
    const salesIdsByMove = new Map<ShiftSetupReattribution, string[]>();
    for (const move of moves) {
      if (!move.reattributeSales) continue;
      const rows = await this.db
        .select({ id: schema.sales.id })
        .from(schema.sales)
        .where(
          and(eq(schema.sales.shiftId, shiftId), eq(schema.sales.attendantId, move.fromUserId)),
        );
      salesIdsByMove.set(
        move,
        rows.map((r) => r.id),
      );
    }

    let handovers = 0;
    let sales = 0;
    let customerTransactions = 0;

    for (const move of moves) {
      const updatedHandovers = await this.db
        .update(schema.attendantHandovers)
        .set({ userId: move.toUserId })
        .where(
          and(
            eq(schema.attendantHandovers.organizationId, organizationId),
            eq(schema.attendantHandovers.stationId, stationId),
            eq(schema.attendantHandovers.shiftId, shiftId),
            eq(schema.attendantHandovers.duId, move.duId),
            eq(schema.attendantHandovers.userId, move.fromUserId),
          ),
        )
        .returning({ id: schema.attendantHandovers.id });
      handovers += updatedHandovers.length;
      if (updatedHandovers.length) {
        const t = schema.handoverExpenses;
        await this.db
          .update(t)
          .set({ attendantId: move.toUserId })
          .where(
            and(
              eq(t.organizationId, organizationId),
              eq(t.stationId, stationId),
              eq(t.shiftId, shiftId),
              eq(t.duId, move.duId),
              eq(t.attendantId, move.fromUserId),
            ),
          );
      }

      const updatedCt = await this.db
        .update(schema.customerTransactions)
        .set({ attendantId: move.toUserId })
        .where(
          and(
            eq(schema.customerTransactions.shiftId, shiftId),
            eq(schema.customerTransactions.duId, move.duId),
            eq(schema.customerTransactions.attendantId, move.fromUserId),
          ),
        )
        .returning({ id: schema.customerTransactions.id });
      customerTransactions += updatedCt.length;

      const saleIds = salesIdsByMove.get(move);
      if (saleIds && saleIds.length > 0) {
        const updatedSales = await this.db
          .update(schema.sales)
          .set({ attendantId: move.toUserId })
          .where(and(eq(schema.sales.shiftId, shiftId), inArray(schema.sales.id, saleIds)))
          .returning({ id: schema.sales.id });
        sales += updatedSales.length;
      }
    }

    return { handovers, sales, customerTransactions };
  }

  async deleteUntouchedNozzleReadingsForDus(
    organizationId: string,
    stationId: string,
    shiftId: string,
    duIds: string[],
  ): Promise<void> {
    if (duIds.length === 0) return;
    const owned = await this.verifyShiftOwned(organizationId, shiftId, stationId);
    if (!owned) return;

    const nozzleRows = await this.db
      .select({ id: schema.nozzles.id })
      .from(schema.nozzles)
      .where(
        and(
          eq(schema.nozzles.organizationId, organizationId),
          eq(schema.nozzles.stationId, stationId),
          inArray(schema.nozzles.duId, duIds),
        ),
      );
    const nozzleIds = nozzleRows.map((n) => n.id);
    if (nozzleIds.length === 0) return;

    await this.db
      .delete(schema.nozzleReadings)
      .where(
        and(
          eq(schema.nozzleReadings.shiftId, shiftId),
          inArray(schema.nozzleReadings.nozzleId, nozzleIds),
          sql`${schema.nozzleReadings.closingReading} = ${schema.nozzleReadings.openingReading}`,
          sql`${schema.nozzleReadings.testingVolume} = 0`,
        ),
      );
  }

  async updateOpeningReadings(
    organizationId: string,
    stationId: string,
    shiftId: string,
    updates: ShiftSetupOpeningReadingUpdate[],
    updatedAt: string,
  ): Promise<void> {
    if (updates.length === 0) return;
    const owned = await this.verifyShiftOwned(organizationId, shiftId, stationId);
    if (!owned) return;

    const readingValues = sql.join(
      updates.map(
        (u) =>
          sql`(${u.id}::uuid, ${u.nozzleId}::uuid, ${u.openingReading}::numeric, ${u.closingReading ?? null}::numeric, ${u.volumeSold}::numeric)`,
      ),
      sql`, `,
    );
    await this.db.execute(sql`
      UPDATE nozzle_readings nr SET
        opening_reading = v.opening_reading,
        closing_reading = COALESCE(v.closing_reading, nr.closing_reading),
        volume_sold = v.volume_sold
      FROM (VALUES ${readingValues}) AS v(id, nozzle_id, opening_reading, closing_reading, volume_sold)
      WHERE nr.id = v.id
        AND nr.shift_id = ${shiftId}
        AND nr.nozzle_id = v.nozzle_id
        AND EXISTS (
          SELECT 1 FROM shifts sh
          WHERE sh.id = nr.shift_id
            AND sh.organization_id = ${organizationId}
            AND sh.station_id = ${stationId}
        )
    `);

    const nozzleValues = sql.join(
      updates.map((u) => sql`(${u.nozzleId}::uuid, ${u.openingReading}::numeric)`),
      sql`, `,
    );
    await this.db.execute(sql`
      UPDATE nozzles nz SET
        current_reading = v.opening_reading,
        updated_at = ${updatedAt}::timestamp
      FROM (VALUES ${nozzleValues}) AS v(nozzle_id, opening_reading)
      WHERE nz.id = v.nozzle_id
        AND nz.organization_id = ${organizationId}
        AND nz.station_id = ${stationId}
    `);
  }

  private async verifyShiftOwned(
    organizationId: string,
    shiftId: string,
    stationId?: string,
  ): Promise<boolean> {
    const conditions = [
      eq(schema.shifts.id, shiftId),
      eq(schema.shifts.organizationId, organizationId),
    ];
    if (stationId) {
      conditions.push(eq(schema.shifts.stationId, stationId));
    }
    const [row] = await this.db
      .select({ id: schema.shifts.id })
      .from(schema.shifts)
      .where(and(...conditions))
      .limit(1);
    return Boolean(row);
  }
}
