import { and, eq, getTableColumns, gte, inArray, desc, ne, notExists, or, sql } from 'drizzle-orm';
import { schema, type DbClient, type DbExecutor } from '@pump/db';
import { readShiftActivityCounts } from './shift-activity-sql.js';
import type {
  BusinessDay,
  BusinessDayRepository,
  BusinessDayLock,
  BusinessDayStatusReader,
  BusinessDayStatusQuery,
  BusinessDayStatusSlices,
  BusinessDayStatusItem,
  Shift,
  ShiftRepository,
  ShiftAssignmentReader,
  GatedShift,
  ShiftWriteGateReader,
  ShiftWriteGateRows,
  ShiftWriteLockTarget,
  CancelShiftStateReader,
  ShiftActivityCounts,
  CancelledShiftSetupSnapshot,
  StaffAssignmentInput,
  TerminalLinkInput,
  NozzleReading,
  NozzleReadingRepository,
  NozzleClosingUpdate,
  StockMovementInput,
  StockMovementWriter,
  ShiftSummaryStore,
  AcceptedHandoverReading,
  AttendantHandover,
  HandoverContext,
  HandoverContextReader,
  HandoverRepository,
  HandoverTerminalEntry,
  CloseShiftContext,
  CloseShiftContextReader,
  StaffDirectory,
  FuelNameReader,
} from '@pump/core';
import { rowJson, tsIso } from '../sql-json.js';
import { businessDateSettings, type HandoverExpenseInput } from '@pump/shared';
import {
  handoverExpensesJson,
  assembleReconTotals,
  creditSaleLinesJson,
  reconTotalsJson,
  toCreditSaleRecord,
  updateReadingColumns,
  type CreditSaleLineRow,
} from './shift-recon-sql.js';
import { assignableStaffWhere } from './assignable-staff.js';
import { newerShiftForDusSql } from './shift-reopen-sql.js';

export class DrizzleBusinessDayStatusReader implements BusinessDayStatusReader {
  constructor(private readonly db: DbClient) {}

  private projection() {
    return {
      id: schema.businessDays.id,
      businessDate: schema.businessDays.businessDate,
      status: schema.businessDays.status,
      openedAt: schema.businessDays.openedAt,
      closedAt: schema.businessDays.closedAt,
      // The correlation MUST be qualified as business_days.id: Drizzle renders
      // a bare column reference unqualified inside a raw sql`` fragment, so an
      // unqualified `id` resolves to the subquery's own `s.id` / `e.id` scope —
      // `s.business_day_id = s.id` is never true (#225).
      openShiftCount: sql<number>`(SELECT COUNT(*)::int FROM shifts s WHERE s.business_day_id = business_days.id AND s.status = 'OPEN')`,
      closedShiftCount: sql<number>`(SELECT COUNT(*)::int FROM shifts s WHERE s.business_day_id = business_days.id AND s.status IN ('CLOSED', 'LOCKED'))`,
      // Rendered as ISO-8601 UTC in SQL: the raw fragment bypasses Drizzle's
      // column mapper, and postgres-js would hand back a zone-less string that
      // `new Date()` mis-parses as local time.
      lastActivityAt: sql<string>`to_char(GREATEST(
        ${schema.businessDays.updatedAt},
        COALESCE((SELECT MAX(s.updated_at) FROM shifts s WHERE s.business_day_id = business_days.id), ${schema.businessDays.updatedAt}),
        COALESCE((SELECT MAX(e.occurred_at) FROM events e WHERE e.business_day_id = business_days.id), ${schema.businessDays.updatedAt})
      ), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
    };
  }

  private toItem(row: any): BusinessDayStatusItem {
    // Raw SQL fragments (e.g. the GREATEST(...) lastActivityAt) bypass Drizzle's
    // column mappers and arrive as strings from postgres-js, so normalize both.
    const toIso = (v: Date | string | null | undefined): string | null =>
      v == null ? null : v instanceof Date ? v.toISOString() : new Date(v).toISOString();
    return {
      ...row,
      status: row.status as BusinessDayStatusItem['status'],
      openedAt: toIso(row.openedAt)!,
      closedAt: toIso(row.closedAt),
      openShiftCount: Number(row.openShiftCount),
      closedShiftCount: Number(row.closedShiftCount),
      lastActivityAt: toIso(row.lastActivityAt)!,
    };
  }

  async loadSlices({
    organizationId,
    stationId,
    requestedBusinessDate,
    currentBusinessDate,
    recentFromBusinessDate,
  }: BusinessDayStatusQuery): Promise<BusinessDayStatusSlices> {
    // ONE query for all four slices (#155): the requested date's day, every
    // OPEN day, and every day inside the recent window. Classification happens
    // here, not in SQL — the slices overlap heavily, and four queries would be
    // four round-trips of Worker CPU for one panel.
    //
    // `business_date` is varchar(10) YYYY-MM-DD, so `>=` is a lexicographic
    // comparison that coincides with chronological order. That is only true
    // because the format is zero-padded and fixed-width.
    const rows = await this.db
      .select(this.projection())
      .from(schema.businessDays)
      .where(
        and(
          eq(schema.businessDays.organizationId, organizationId),
          eq(schema.businessDays.stationId, stationId),
          or(
            eq(schema.businessDays.businessDate, requestedBusinessDate),
            eq(schema.businessDays.status, 'OPEN'),
            gte(schema.businessDays.businessDate, recentFromBusinessDate),
          ),
        ),
      )
      .orderBy(desc(schema.businessDays.businessDate));
    const items = rows.map((row) => this.toItem(row));
    const open = items.filter((i) => i.status === 'OPEN');
    return {
      requested: items.find((i) => i.businessDate === requestedBusinessDate) ?? null,
      open,
      pastOpen: open.filter((i) => i.businessDate < currentBusinessDate),
      // The window, plus any open day outside it. The window is bounded at
      // BOTH ends: a future-dated day pulled in for the `requested` slice is
      // one the operator navigated to, not a recent one. An OPEN day is kept
      // at any age — including a future-dated one — because it still needs
      // closing and this list replaced the panel that was showing it.
      recent: items.filter(
        (i) =>
          (i.businessDate >= recentFromBusinessDate && i.businessDate <= currentBusinessDate) ||
          i.status === 'OPEN',
      ),
    };
  }
}

/** Timestamps arrive as Dates from the query builder and ISO strings from rowJson. */
const isoOf = (v: Date | string): string => (v instanceof Date ? v.toISOString() : v);
const isoOrNull = (v: Date | string | null): string | null => (v == null ? null : isoOf(v));

type Timestamped<T, K extends keyof T> = Omit<T, K> & { [P in K]: T[P] | string };
type BusinessDayRow = Timestamped<
  typeof schema.businessDays.$inferSelect,
  'openedAt' | 'closedAt' | 'createdAt' | 'updatedAt'
>;

function toBusinessDayEntity(r: BusinessDayRow): BusinessDay {
  return {
    id: r.id,
    organizationId: r.organizationId,
    stationId: r.stationId,
    businessDate: r.businessDate,
    status: r.status as BusinessDay['status'],
    openedBy: r.openedBy,
    openedAt: isoOf(r.openedAt),
    closedBy: r.closedBy,
    closedAt: isoOrNull(r.closedAt),
    createdAt: isoOf(r.createdAt),
    updatedAt: isoOf(r.updatedAt),
  };
}

export class DrizzleBusinessDayRepository implements BusinessDayRepository, BusinessDayLock {
  constructor(private readonly db: DbClient) {}

  async findById(id: string): Promise<BusinessDay | null> {
    // tenancy-allow: BusinessDayWriteRepository.findById port takes id only (out of scope for #718)
    const [r] = await this.db
      .select()
      .from(schema.businessDays)
      .where(eq(schema.businessDays.id, id))
      .limit(1);
    return r ? toBusinessDayEntity(r) : null;
  }

  async lockById(organizationId: string, businessDayId: string): Promise<void> {
    await this.db
      .select({ id: schema.businessDays.id })
      .from(schema.businessDays)
      .where(
        and(
          eq(schema.businessDays.id, businessDayId),
          eq(schema.businessDays.organizationId, organizationId),
        ),
      )
      .for('update');
  }

  async lockStation(organizationId: string, stationId: string): Promise<void> {
    await this.db
      .select({ id: schema.stations.id })
      .from(schema.stations)
      .where(
        and(eq(schema.stations.id, stationId), eq(schema.stations.organizationId, organizationId)),
      )
      .for('update');
  }

  async lockByStationAndDate(
    organizationId: string,
    stationId: string,
    businessDate: string,
  ): Promise<void> {
    await this.db
      .select({ id: schema.businessDays.id })
      .from(schema.businessDays)
      .where(
        and(
          eq(schema.businessDays.organizationId, organizationId),
          eq(schema.businessDays.stationId, stationId),
          eq(schema.businessDays.businessDate, businessDate),
        ),
      )
      .for('update');
  }

  async save(d: BusinessDay): Promise<void> {
    await this.db
      .insert(schema.businessDays)
      .values({
        id: d.id,
        organizationId: d.organizationId,
        stationId: d.stationId,
        businessDate: d.businessDate,
        status: d.status,
        openedBy: d.openedBy,
        openedAt: new Date(d.openedAt),
        closedBy: d.closedBy,
        closedAt: d.closedAt ? new Date(d.closedAt) : null,
        createdAt: new Date(d.createdAt),
        updatedAt: new Date(d.updatedAt),
      })
      .onConflictDoUpdate({
        target: schema.businessDays.id,
        setWhere: eq(schema.businessDays.organizationId, d.organizationId),
        set: {
          status: d.status,
          closedBy: d.closedBy,
          closedAt: d.closedAt ? new Date(d.closedAt) : null,
          updatedAt: new Date(d.updatedAt),
        },
      });
  }

  async findOpenByStation(organizationId: string, stationId: string): Promise<BusinessDay | null> {
    const [r] = await this.db
      .select()
      .from(schema.businessDays)
      .where(
        and(
          eq(schema.businessDays.organizationId, organizationId),
          eq(schema.businessDays.stationId, stationId),
          eq(schema.businessDays.status, 'OPEN'),
        ),
      )
      .orderBy(desc(schema.businessDays.businessDate))
      .limit(1);
    return r ? toBusinessDayEntity(r) : null;
  }

  async findByStationAndDate(
    organizationId: string,
    stationId: string,
    businessDate: string,
  ): Promise<BusinessDay | null> {
    const [r] = await this.db
      .select()
      .from(schema.businessDays)
      .where(
        and(
          eq(schema.businessDays.organizationId, organizationId),
          eq(schema.businessDays.stationId, stationId),
          eq(schema.businessDays.businessDate, businessDate),
        ),
      )
      .limit(1);
    return r ? toBusinessDayEntity(r) : null;
  }
}

// ---------------- Shifts ----------------
/**
 * A shift row plus its opening cash, derived as the sum of its Drawers'
 * Opening Floats (ADR 0005, #278) — the shift itself stores no opening cash.
 */
const shiftColumns = {
  ...getTableColumns(schema.shifts),
  // Qualified by hand: Drizzle renders `${schema.shifts.id}` unqualified in an
  // unjoined select, where a bare "id" resolves to `sa.id` and the sum is 0.
  openingCash: sql<string>`(SELECT COALESCE(SUM(sa.opening_float), 0)::text
    FROM shift_staff_assignments sa WHERE sa.shift_id = shifts.id)`,
};
type ShiftRow = typeof schema.shifts.$inferSelect & { openingCash: string };

type ShiftTimestamps =
  | 'openedAt'
  | 'closedAt'
  | 'lockedAt'
  | 'cancelledAt'
  | 'createdAt'
  | 'updatedAt';
type GatedShiftRow = Timestamped<typeof schema.shifts.$inferSelect, ShiftTimestamps>;

function toGatedShift(r: GatedShiftRow): GatedShift {
  return {
    id: r.id,
    organizationId: r.organizationId,
    stationId: r.stationId,
    businessDayId: r.businessDayId,
    shiftTemplateId: r.shiftTemplateId,
    status: r.status as Shift['status'],
    openedBy: r.openedBy,
    openedAt: isoOf(r.openedAt),
    closedBy: r.closedBy,
    closedAt: isoOrNull(r.closedAt),
    lockedAt: isoOrNull(r.lockedAt),
    cancelledAt: isoOrNull(r.cancelledAt),
    cancelledBy: r.cancelledBy ?? null,
    cancelReason: r.cancelReason ?? null,
    closingCash: r.closingCash,
    denominationCount: r.denominationCount,
    createdAt: isoOf(r.createdAt),
    updatedAt: isoOf(r.updatedAt),
  };
}

function toShiftEntity(r: ShiftRow): Shift {
  return { ...toGatedShift(r), openingCash: r.openingCash };
}

/**
 * The Shift-write gate in two statements (#248), where the repositories spent
 * six: discovery is one unlocked join, and the Station -> Business Day -> Shift
 * locks plus both re-reads are one statement.
 *
 * Lock order inside that statement is forced by data dependency: each locking
 * CTE carries an uncorrelated filter over the previous one, which Postgres
 * evaluates as a one-time gate BEFORE scanning its own table — so the Business
 * Day is not touched until the Station lock is held, nor the Shift until the
 * Business Day lock is. The Station filter is always true, so the Business Day
 * lock is attempted even when the Station row is absent, as the sequential
 * reads did. The Shift filter admits the scan only when the locked Business
 * Day is at the target station with a status that allows the write; otherwise
 * the write is refused and, as before, the Shift lock is never taken.
 *
 * Rows come out of the FOR UPDATE scans themselves: under READ COMMITTED a
 * locking scan returns the latest committed version of a row it waited on, so
 * the re-reads see whatever the transaction they queued behind committed. Any
 * other read in that statement would still see its pre-wait snapshot, which is
 * why the Opening Floats sum is a separate `readOpeningCash` statement.
 */
export class DrizzleShiftWriteGateReader implements ShiftWriteGateReader {
  constructor(private readonly db: DbExecutor) {}

  async discover(shiftId: string): Promise<ShiftWriteGateRows> {
    // tenancy-allow: ShiftWriteGateReader.discover port takes shiftId only; lockForWrite enforces org+station (out of scope for #718)
    const [r] = await this.db
      .select({ shift: schema.shifts, businessDay: schema.businessDays })
      .from(schema.shifts)
      .leftJoin(schema.businessDays, eq(schema.businessDays.id, schema.shifts.businessDayId))
      .where(eq(schema.shifts.id, shiftId))
      .limit(1);
    if (!r) return { shift: null, businessDay: null };
    return {
      shift: toGatedShift(r.shift),
      businessDay: r.businessDay ? toBusinessDayEntity(r.businessDay) : null,
    };
  }

  async lockForWrite(target: ShiftWriteLockTarget): Promise<ShiftWriteGateRows> {
    const { organizationId, stationId, businessDayId, shiftId, writableDayStatuses } = target;
    const dayAdmitsWrite = writableDayStatuses.length
      ? sql`status IN (${sql.join(
          writableDayStatuses.map((s) => sql`${s}`),
          sql`, `,
        )})`
      : sql`false`;
    const [row] = (await this.db.execute(sql`
      WITH station_lock AS (
        SELECT id FROM stations
        WHERE id = ${stationId} AND organization_id = ${organizationId}
        FOR UPDATE
      ),
      day_lock AS (
        SELECT * FROM business_days
        WHERE id = ${businessDayId} AND organization_id = ${organizationId}
          AND (SELECT count(*) FROM station_lock) >= 0
        FOR UPDATE
      ),
      shift_lock AS (
        SELECT * FROM shifts
        WHERE id = ${shiftId}
          AND EXISTS (
            SELECT 1 FROM day_lock WHERE station_id = ${stationId} AND ${dayAdmitsWrite}
          )
        FOR UPDATE
      )
      SELECT
        (SELECT ${rowJson(schema.businessDays, 'd')} FROM day_lock d) AS business_day,
        (SELECT ${rowJson(schema.shifts, 's')} FROM shift_lock s) AS shift
    `)) as unknown as [{ business_day: BusinessDayRow | null; shift: GatedShiftRow | null }];
    return {
      shift: row?.shift ? toGatedShift(row.shift) : null,
      businessDay: row?.business_day ? toBusinessDayEntity(row.business_day) : null,
    };
  }

  async readOpeningCash(shiftId: string): Promise<string> {
    const [r] = await this.db
      .select({
        openingCash: sql<string>`COALESCE(SUM(${schema.shiftStaffAssignments.openingFloat}), 0)::text`,
      })
      .from(schema.shiftStaffAssignments)
      .where(eq(schema.shiftStaffAssignments.shiftId, shiftId));
    return r?.openingCash ?? '0';
  }
}

export class DrizzleShiftAssignmentReader implements ShiftAssignmentReader {
  constructor(private readonly db: DbExecutor) {}

  async listByShift(organizationId: string, shiftId: string) {
    const assignments = schema.shiftStaffAssignments;
    const shifts = schema.shifts;
    return this.db
      .select({ duId: assignments.duId, userId: assignments.userId })
      .from(assignments)
      .innerJoin(shifts, eq(shifts.id, assignments.shiftId))
      .where(and(eq(assignments.shiftId, shiftId), eq(shifts.organizationId, organizationId)));
  }

  async isCounterSeller(organizationId: string, stationId: string, userId: string) {
    const { users, shifts, shiftStaffAssignments: assignments } = schema;
    const openAssignment = this.db
      .select({ userId: assignments.userId })
      .from(assignments)
      .innerJoin(shifts, eq(shifts.id, assignments.shiftId))
      .where(
        and(
          eq(assignments.userId, userId),
          eq(shifts.organizationId, organizationId),
          eq(shifts.stationId, stationId),
          eq(shifts.status, 'OPEN'),
        ),
      );
    const [seller] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.id, userId),
          eq(users.organizationId, organizationId),
          ne(users.role, 'Attendant'),
          notExists(openAssignment),
        ),
      );
    return Boolean(seller);
  }
}

export class DrizzleShiftRepository implements ShiftRepository {
  constructor(private readonly db: DbExecutor) {}
  async hasNewerShiftForDus(
    organizationId: string,
    stationId: string,
    duIds: string[],
    openedAt: string,
    shiftId: string,
  ): Promise<boolean> {
    if (duIds.length === 0) return false;
    // Compare the stored instant when present. The write gate's public ISO
    // timestamp has millisecond precision even for older imported rows.
    const storedOpenedAt = sql`(
      SELECT target.opened_at FROM shifts target WHERE target.id = ${shiftId}
        AND target.organization_id = ${organizationId} AND target.station_id = ${stationId}
    )`;
    const [row] = await this.db.execute<{ found: boolean }>(sql`
      SELECT ${newerShiftForDusSql({
        organizationId: sql`${organizationId}`,
        stationId: sql`${stationId}`,
        openedAt: sql`COALESCE(${storedOpenedAt}, ${openedAt}::timestamp)`,
        shiftId: sql`${shiftId}::uuid`,
        duIds: sql.join(
          duIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        ),
      })} AS found
    `);
    return row?.found ?? false;
  }
  async hasOpenShift(businessDayId: string): Promise<boolean> {
    // tenancy-allow: ShiftRepository.hasOpenShift port takes businessDayId only (out of scope for #718)
    const [row] = await this.db
      .select({ id: schema.shifts.id })
      .from(schema.shifts)
      .where(and(eq(schema.shifts.businessDayId, businessDayId), eq(schema.shifts.status, 'OPEN')))
      .limit(1);
    return Boolean(row);
  }
  async findById(id: string): Promise<Shift | null> {
    // tenancy-allow: ShiftRepository.findById port takes id only (out of scope for #718)
    const [r] = await this.db
      .select(shiftColumns)
      .from(schema.shifts)
      .where(eq(schema.shifts.id, id))
      .limit(1)
      .for('update', { of: schema.shifts });
    return r ? toShiftEntity(r) : null;
  }
  async findByIdWithoutLock(id: string): Promise<Shift | null> {
    // tenancy-allow: ShiftRepository.findByIdWithoutLock port takes id only (out of scope for #718)
    const [r] = await this.db
      .select(shiftColumns)
      .from(schema.shifts)
      .where(eq(schema.shifts.id, id))
      .limit(1);
    return r ? toShiftEntity(r) : null;
  }
  async save(s: Shift): Promise<void> {
    await this.db
      .insert(schema.shifts)
      .values({
        id: s.id,
        organizationId: s.organizationId,
        stationId: s.stationId,
        businessDayId: s.businessDayId,
        shiftTemplateId: s.shiftTemplateId,
        status: s.status,
        openedBy: s.openedBy,
        openedAt: new Date(s.openedAt),
        closedBy: s.closedBy,
        closedAt: s.closedAt ? new Date(s.closedAt) : null,
        lockedAt: s.lockedAt ? new Date(s.lockedAt) : null,
        cancelledAt: s.cancelledAt ? new Date(s.cancelledAt) : null,
        cancelledBy: s.cancelledBy ?? null,
        cancelReason: s.cancelReason ?? null,
        closingCash: s.closingCash,
        denominationCount: s.denominationCount,
        createdAt: new Date(s.createdAt),
        updatedAt: new Date(s.updatedAt),
      })
      .onConflictDoUpdate({
        target: schema.shifts.id,
        setWhere: eq(schema.shifts.organizationId, s.organizationId),
        set: {
          status: s.status,
          closedBy: s.closedBy,
          closedAt: s.closedAt ? new Date(s.closedAt) : null,
          lockedAt: s.lockedAt ? new Date(s.lockedAt) : null,
          cancelledAt: s.cancelledAt ? new Date(s.cancelledAt) : null,
          cancelledBy: s.cancelledBy ?? null,
          cancelReason: s.cancelReason ?? null,
          closingCash: s.closingCash,
          denominationCount: s.denominationCount,
          updatedAt: new Date(s.updatedAt),
        },
      });
  }
  async findOpenByStation(organizationId: string, stationId: string): Promise<Shift | null> {
    const [r] = await this.db
      .select(shiftColumns)
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, organizationId),
          eq(schema.shifts.stationId, stationId),
          eq(schema.shifts.status, 'OPEN'),
        ),
      )
      .orderBy(schema.shifts.openedAt, schema.shifts.id)
      .limit(1);
    return r ? toShiftEntity(r) : null;
  }
  async listOpenByStation(organizationId: string, stationId: string): Promise<Shift[]> {
    const rows = await this.db
      .select(shiftColumns)
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, organizationId),
          eq(schema.shifts.stationId, stationId),
          eq(schema.shifts.status, 'OPEN'),
        ),
      )
      .orderBy(schema.shifts.openedAt, schema.shifts.id);
    return rows.map(toShiftEntity);
  }
  async addStaffAssignments(shiftId: string, assignments: StaffAssignmentInput[]): Promise<void> {
    if (assignments.length === 0) return;
    await this.db.insert(schema.shiftStaffAssignments).values(
      assignments.map((a) => ({
        shiftId,
        userId: a.userId,
        duId: a.duId,
        openingFloat: String(a.openingFloat ?? 0),
      })),
    );
  }
  async addTerminalLinks(shiftId: string, links: TerminalLinkInput[]): Promise<void> {
    if (links.length === 0) return;
    await this.db
      .insert(schema.shiftTerminalLinks)
      .values(links.map((l) => ({ shiftId, terminalId: l.terminalId, duId: l.duId ?? null })));
  }
}

// ---------------- Nozzle Readings ----------------
export class DrizzleNozzleReadingRepository implements NozzleReadingRepository {
  constructor(private readonly db: DbExecutor) {}
  private toEntity(r: typeof schema.nozzleReadings.$inferSelect): NozzleReading {
    return {
      id: r.id,
      shiftId: r.shiftId,
      nozzleId: r.nozzleId,
      openingReading: r.openingReading,
      closingReading: r.closingReading,
      volumeSold: r.volumeSold,
      testingVolume: r.testingVolume,
      unitPrice: r.unitPrice,
      createdAt: r.createdAt.toISOString(),
    };
  }
  async lastClosingByNozzleIds(
    nozzleIds: string[],
    organizationId?: string,
  ): Promise<Map<string, number>> {
    const m = new Map<string, number>();
    if (nozzleIds.length === 0) return m;
    const rows = await this.db
      .select({
        nozzleId: schema.nozzleReadings.nozzleId,
        closingReading: schema.nozzleReadings.closingReading,
      })
      .from(schema.nozzleReadings)
      .innerJoin(schema.shifts, eq(schema.nozzleReadings.shiftId, schema.shifts.id))
      .where(
        and(
          inArray(schema.nozzleReadings.nozzleId, nozzleIds),
          organizationId ? eq(schema.shifts.organizationId, organizationId) : undefined,
          inArray(schema.shifts.status, ['CLOSED', 'LOCKED']),
        ),
      )
      .orderBy(desc(schema.shifts.openedAt), desc(schema.shifts.id));
    for (const r of rows) {
      if (!m.has(r.nozzleId)) m.set(r.nozzleId, Number(r.closingReading));
    }
    return m;
  }
  async saveMany(readings: NozzleReading[]): Promise<void> {
    if (readings.length === 0) return;
    await this.db.insert(schema.nozzleReadings).values(
      readings.map((r) => ({
        id: r.id,
        shiftId: r.shiftId,
        nozzleId: r.nozzleId,
        openingReading: r.openingReading,
        closingReading: r.closingReading,
        volumeSold: r.volumeSold,
        testingVolume: r.testingVolume,
        unitPrice: r.unitPrice,
        createdAt: new Date(r.createdAt),
      })),
    );
  }
  async listByShift(shiftId: string): Promise<NozzleReading[]> {
    const rows = await this.db
      .select()
      .from(schema.nozzleReadings)
      .where(eq(schema.nozzleReadings.shiftId, shiftId));
    return rows.map((r) => this.toEntity(r));
  }
  async updateClosingMany(updates: NozzleClosingUpdate[]): Promise<void> {
    await updateReadingColumns(
      this.db,
      updates.map((u) => ({
        id: u.id,
        closingReading: u.closingReading,
        volumeSold: u.volumeSold,
      })),
    );
  }
}

// ---------------- Attendant Handover ----------------
export class DrizzleHandoverContextReader implements HandoverContextReader {
  constructor(private readonly db: DbExecutor) {}

  async load(
    organizationId: string,
    stationId: string,
    shiftId: string,
    attendantId: string,
    duId: string,
    expenses?: HandoverExpenseInput[],
  ): Promise<HandoverContext> {
    const products =
      expenses?.flatMap((e) => (e.mode === 'STOCK_OWN_USE' && e.productId ? [e.productId] : [])) ??
      [];
    // ONE statement for the whole handover context (#231): the previous eight
    // Promise.all selects were serialized on the wire by the max:1 driver —
    // eight round-trips inside the handover transaction.
    const [row] = (await this.db.execute(sql`
      SELECT
        (SELECT jsonb_build_object(
            'id', u.id,
            'organizationId', u.organization_id,
            'fullName', u.full_name,
            'role', u.role,
            'status', u.status)
          FROM users u
          WHERE u.id = ${attendantId} AND u.organization_id = ${organizationId}) AS attendant,
        ${handoverExpensesJson(organizationId, stationId, shiftId, sql`he.du_id=${duId} AND he.attendant_id=${attendantId}`)} AS expenses,
        ${expenses?.length ? sql`(SELECT jsonb_agg(id) FROM expense_categories WHERE organization_id=${organizationId} AND id IN ${expenses.map((e) => e.categoryId)})` : sql`NULL`} AS categories,
        ${products.length ? sql`(SELECT jsonb_object_agg(id,selling_price) FROM products WHERE organization_id=${organizationId} AND id IN ${products} AND is_active AND stock_tracked AND inventory_type='ITEM' AND product_type<>'FUEL')` : sql`NULL`} AS merchandise_prices,
        (SELECT jsonb_build_object(
            'id', d.id,
            'organizationId', d.organization_id,
            'stationId', d.station_id,
            'name', d.name,
            'code', d.code,
            'status', d.status)
          FROM dispenser_units d
          WHERE d.id = ${duId} AND d.organization_id = ${organizationId}
            AND d.station_id = ${stationId}) AS dispenser,
        EXISTS(SELECT 1
          FROM shift_staff_assignments sa
          JOIN shifts sh ON sh.id = sa.shift_id
            AND sh.organization_id = ${organizationId} AND sh.station_id = ${stationId}
          WHERE sa.shift_id = ${shiftId} AND sa.user_id = ${attendantId}
            AND sa.du_id = ${duId}) AS assigned,
        (SELECT COALESCE(SUM(sa.opening_float), 0)::float8
          FROM shift_staff_assignments sa
          WHERE sa.shift_id = ${shiftId} AND sa.user_id = ${attendantId}
            AND sa.du_id = ${duId}) AS opening_float,
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'reading', CASE WHEN nr.id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', nr.id,
              'shiftId', nr.shift_id,
              'nozzleId', nr.nozzle_id,
              'productId', nz.product_id,
              'openingReading', nr.opening_reading::text,
              'closingReading', nr.closing_reading::text,
              'volumeSold', nr.volume_sold::text,
              'testingVolume', nr.testing_volume::text,
              'unitPrice', nr.unit_price::text,
              'createdAt', ${tsIso('nr.created_at')}) END,
            'nozzleId', nz.id,
            'organizationId', nz.organization_id,
            'stationId', nz.station_id,
            'duId', nz.du_id,
            'nozzleName', nz.name
          ))
          FROM nozzles nz
          LEFT JOIN nozzle_readings nr
            ON nr.nozzle_id = nz.id AND nr.shift_id = ${shiftId}
          WHERE nz.organization_id = ${organizationId} AND nz.station_id = ${stationId}
            AND nz.du_id = ${duId}), '[]'::jsonb) AS reading_rows,
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'id', pt.id,
            'organizationId', pt.organization_id,
            'stationId', pt.station_id,
            'label', pt.label,
            'supportsCard', pt.supports_card,
            'supportsUpi', pt.supports_upi,
            'isActive', pt.is_active,
            'linkedDuId', l.du_id
          ))
          FROM payment_terminals pt
          LEFT JOIN shift_terminal_links l
            ON l.terminal_id = pt.id AND l.shift_id = ${shiftId}
          WHERE pt.organization_id = ${organizationId} AND pt.station_id = ${stationId}
            AND pt.is_active = true), '[]'::jsonb) AS terminals,
        (SELECT COALESCE(SUM(ct.amount), 0)::float8
          FROM customer_transactions ct
          JOIN shifts sh ON sh.id = ct.shift_id
            AND sh.organization_id = ${organizationId} AND sh.station_id = ${stationId}
          WHERE ct.shift_id = ${shiftId} AND ct.attendant_id = ${attendantId}
            AND ct.du_id = ${duId}
            AND ct.transaction_type = 'Credit Sale'
            AND ct.reference_type = 'CREDIT_SALE') AS credit_sales,
        (SELECT COALESCE(SUM(ct.amount), 0)::float8
          FROM customer_transactions ct
          JOIN shifts sh ON sh.id = ct.shift_id
            AND sh.organization_id = ${organizationId} AND sh.station_id = ${stationId}
          WHERE ct.shift_id = ${shiftId} AND ct.attendant_id = ${attendantId}
            AND ct.du_id = ${duId}
            AND ct.transaction_type = 'OMC Sale'
            AND ct.reference_type = 'OMC_CARD_SALE') AS omc_card_sales,
        (SELECT COALESCE(SUM(s.total_amount - COALESCE(s.non_cash_amount, 0)), 0)::float8
          FROM sales s
          JOIN shifts sh ON sh.id = s.shift_id
            AND sh.organization_id = ${organizationId} AND sh.station_id = ${stationId}
          WHERE s.shift_id = ${shiftId} AND s.attendant_id = ${attendantId}
            AND s.sale_type <> 'Fuel' AND s.payment_method = 'Cash') AS merchandise_cash,
        -- Every DU the Attendant holds this Shift: one of them counts the
        -- product cash above (productCashDrawer, #419).
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'duId', d.id,
            'duCode', d.code,
            'duName', d.name))
          FROM shift_staff_assignments sa
          JOIN shifts sh ON sh.id = sa.shift_id
            AND sh.organization_id = ${organizationId} AND sh.station_id = ${stationId}
          JOIN dispenser_units d ON d.id = sa.du_id
            AND d.organization_id = ${organizationId}
          WHERE sa.shift_id = ${shiftId} AND sa.user_id = ${attendantId}), '[]'::jsonb) AS attendant_dus
    `)) as unknown as [Record<string, any>];

    const readingRows: Array<{
      reading: Record<string, any> | null;
      nozzleId: string;
      organizationId: string;
      stationId: string;
      duId: string;
      nozzleName: string;
    }> = row.reading_rows ?? [];

    return {
      attendant: (row.attendant as HandoverContext['attendant']) ?? null,
      expenses: row.expenses ?? [],
      expenseCategoryIds: row.categories ?? [],
      merchandisePrices: row.merchandise_prices ?? {},
      dispenser: (row.dispenser as HandoverContext['dispenser']) ?? null,
      assigned: Boolean(row.assigned),
      openingFloat: Number(row.opening_float ?? 0),
      nozzleReadings: readingRows
        .filter((r) => r.reading !== null)
        .map(({ reading, ...nozzle }) => ({
          ...(reading as Record<string, any>),
          organizationId: nozzle.organizationId,
          stationId: nozzle.stationId,
          duId: nozzle.duId,
          nozzleName: nozzle.nozzleName,
        })) as HandoverContext['nozzleReadings'],
      missingReadingNozzleIds: readingRows.filter((r) => r.reading === null).map((r) => r.nozzleId),
      terminals: (row.terminals as HandoverContext['terminals']) ?? [],
      creditSales: Number(row.credit_sales ?? 0),
      omcCardSales: Number(row.omc_card_sales ?? 0),
      merchandiseCash: Number(row.merchandise_cash ?? 0),
      attendantDus: (row.attendant_dus as HandoverContext['attendantDus']) ?? [],
    };
  }
}

export class DrizzleHandoverRepository implements HandoverRepository {
  constructor(private readonly db: DbExecutor) {}

  async replaceCurrent(
    handover: AttendantHandover,
    terminalEntries: HandoverTerminalEntry[],
    expenseActorId?: string,
  ) {
    await this.db.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`${handover.organizationId}:${handover.stationId}:${handover.shiftId}:${handover.attendantId}:${handover.duId}`}, 0))`,
    );
    // Upsert in one statement; xmax <> 0 on the returned row tells us whether
    // an existing handover was replaced (#231 — was a select + upsert pair).
    const [row] = (await this.db.execute(sql`
      INSERT INTO attendant_handovers (
        id, organization_id, station_id, shift_id, user_id, du_id,
        cash_handed_over, card_handed_over, upi_handed_over, credit_handed_over,
        testing_volume, expected_sales, opening_float, cash_drops, expected_cash,
        drawer_expense_total, own_use_total, variance_amount, denomination_count, created_at
      ) VALUES (
        ${handover.id}, ${handover.organizationId}, ${handover.stationId},
        ${handover.shiftId}, ${handover.attendantId}, ${handover.duId},
        ${handover.cashHandedOver}::numeric, ${handover.cardHandedOver}::numeric,
        ${handover.upiHandedOver}::numeric, ${handover.creditHandedOver}::numeric,
        ${handover.testingVolume}::numeric, ${handover.expectedSales}::numeric,
        ${handover.openingFloat}::numeric, ${handover.cashDrops}::numeric,
        ${handover.expectedCash}::numeric, ${handover.drawerExpenseTotal ?? 0},
        ${handover.ownUseTotal ?? 0}, ${handover.varianceAmount}::numeric,
        ${handover.denominationCount ? JSON.stringify(handover.denominationCount) : null}::jsonb,
        ${handover.createdAt}::timestamp
      )
      ON CONFLICT (organization_id, station_id, shift_id, user_id, du_id)
      DO UPDATE SET
        cash_handed_over = EXCLUDED.cash_handed_over,
        card_handed_over = EXCLUDED.card_handed_over,
        upi_handed_over = EXCLUDED.upi_handed_over,
        credit_handed_over = EXCLUDED.credit_handed_over,
        testing_volume = EXCLUDED.testing_volume,
        expected_sales = EXCLUDED.expected_sales,
        opening_float = EXCLUDED.opening_float,
        cash_drops = EXCLUDED.cash_drops,
        drawer_expense_total = EXCLUDED.drawer_expense_total,
        own_use_total = EXCLUDED.own_use_total,
        expected_cash = EXCLUDED.expected_cash,
        variance_amount = EXCLUDED.variance_amount,
        denomination_count = EXCLUDED.denomination_count,
        created_at = EXCLUDED.created_at
      RETURNING
        id,
        organization_id AS "organizationId",
        station_id AS "stationId",
        shift_id AS "shiftId",
        user_id AS "userId",
        du_id AS "duId",
        cash_handed_over::text AS "cashHandedOver",
        card_handed_over::text AS "cardHandedOver",
        upi_handed_over::text AS "upiHandedOver",
        credit_handed_over::text AS "creditHandedOver",
        testing_volume::text AS "testingVolume",
        expected_sales::text AS "expectedSales",
        opening_float::text AS "openingFloat",
        cash_drops::text AS "cashDrops",
        expected_cash::text AS "expectedCash",
        variance_amount::text AS "varianceAmount",
        denomination_count AS "denominationCount",
        to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
        (xmax <> 0) AS replaced
    `)) as unknown as [Record<string, any>];

    // Swap the terminal entries in one data-modifying-CTE statement
    // (was a delete followed by an insert).
    let savedEntries: Array<Record<string, any>> = [];
    if (terminalEntries.length > 0) {
      const entryRows = sql.join(
        terminalEntries.map(
          (entry) => sql`(
            ${entry.id}, ${handover.organizationId}, ${handover.stationId}, ${row.id},
            ${handover.shiftId}, ${entry.terminalId}, ${entry.duId},
            ${entry.cardAmount}::numeric, ${entry.upiAmount}::numeric,
            ${entry.batchRef}, ${entry.createdAt}::timestamp
          )`,
        ),
        sql`, `,
      );
      savedEntries = await this.db.execute(sql`
        WITH removed AS (
          DELETE FROM handover_terminal_entries WHERE handover_id = ${row.id}
        )
        INSERT INTO handover_terminal_entries (
          id, organization_id, station_id, handover_id, shift_id, terminal_id,
          du_id, card_amount, upi_amount, batch_ref, created_at
        ) VALUES ${entryRows}
        RETURNING
          id,
          handover_id AS "handoverId",
          terminal_id AS "terminalId",
          du_id AS "duId",
          card_amount::text AS "cardAmount",
          upi_amount::text AS "upiAmount",
          batch_ref AS "batchRef",
          to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt"
      `);
    } else {
      await this.db
        .delete(schema.handoverTerminalEntries)
        .where(
          and(
            eq(schema.handoverTerminalEntries.handoverId, row.id),
            eq(schema.handoverTerminalEntries.organizationId, row.organizationId),
          ),
        );
    }

    if (expenseActorId) {
      const t = schema.handoverExpenses;
      if (row.replaced)
        await this.db
          .delete(t)
          .where(
            and(
              eq(t.organizationId, handover.organizationId),
              eq(t.stationId, handover.stationId),
              eq(t.handoverId, row.id),
            ),
          );
      if (handover.expenses?.length)
        await this.db.insert(t).values(
          handover.expenses.map((e) => ({
            ...e,
            organizationId: handover.organizationId,
            stationId: handover.stationId,
            shiftId: handover.shiftId,
            handoverId: row.id,
            duId: handover.duId,
            attendantId: handover.attendantId,
            createdBy: expenseActorId,
            amount: String(e.amount),
            quantity: e.quantity?.toString() ?? null,
            unitPrice: e.unitPrice?.toString() ?? null,
          })),
        );
    }
    const saved: AttendantHandover = {
      expenses: handover.expenses,
      drawerExpenseTotal: handover.drawerExpenseTotal,
      ownUseTotal: handover.ownUseTotal,
      id: row.id,
      organizationId: row.organizationId,
      stationId: row.stationId,
      shiftId: row.shiftId,
      attendantId: row.userId,
      duId: row.duId,
      cashHandedOver: row.cashHandedOver,
      cardHandedOver: row.cardHandedOver,
      upiHandedOver: row.upiHandedOver,
      creditHandedOver: row.creditHandedOver,
      testingVolume: row.testingVolume,
      expectedSales: row.expectedSales,
      openingFloat: row.openingFloat,
      cashDrops: row.cashDrops,
      expectedCash: row.expectedCash,
      varianceAmount: row.varianceAmount,
      denominationCount: (row.denominationCount as Record<string, number> | null) ?? null,
      createdAt: row.createdAt,
    };
    return {
      handover: saved,
      replaced: Boolean(row.replaced),
      terminalEntries: savedEntries.map((entry) => ({
        id: entry.id,
        handoverId: entry.handoverId,
        terminalId: entry.terminalId,
        duId: entry.duId ?? handover.duId,
        cardAmount: entry.cardAmount,
        upiAmount: entry.upiAmount,
        batchRef: entry.batchRef,
        createdAt: entry.createdAt,
      })),
    };
  }

  async updateReadings(readings: AcceptedHandoverReading[]): Promise<void> {
    await updateReadingColumns(
      this.db,
      readings.map((r) => ({
        id: r.id,
        closingReading: String(r.closingReading),
        volumeSold: String(r.grossVolume),
        testingVolume: String(r.testingVolume),
      })),
    );
  }
}

// ---------------- Shift Reconciliation (drawer model) ----------------
// The shared SQL (recon totals, credit-sale lines, batched reading updates)
// lives in shift-recon-sql.ts, used by close, status, and the projection.

/**
 * Consolidated close-shift read (#229): shift row (locked FOR UPDATE), nozzle
 * readings, station nozzles, drawer totals, and credit sales — ONE statement
 * instead of five sequential port reads under the station advisory lock.
 */
export class DrizzleCloseShiftContextReader implements CloseShiftContextReader {
  constructor(private readonly db: DbExecutor) {}

  async load(organizationId: string, shiftId: string): Promise<CloseShiftContext> {
    const [row] = (await this.db.execute(sql`
      WITH locked_shift AS (
        SELECT * FROM shifts WHERE id = ${shiftId} AND organization_id=${organizationId} FOR UPDATE
      )
      SELECT
        (SELECT ${rowJson(schema.shifts, 's')} FROM locked_shift s) AS shift,
        (SELECT settings FROM stations WHERE organization_id=${organizationId} AND id=(SELECT station_id FROM locked_shift)) AS station_settings,
        ${handoverExpensesJson(organizationId, sql`(SELECT station_id FROM locked_shift)`, shiftId)} AS expenses,
        COALESCE((SELECT jsonb_agg(${rowJson(schema.nozzleReadings, 'nr')} ORDER BY nr.created_at, nr.id)
          FROM nozzle_readings nr WHERE nr.shift_id = ${shiftId}), '[]'::jsonb) AS readings,
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'id', n.id, 'productId', n.product_id, 'tankId', n.tank_id))
          FROM nozzles n
          WHERE n.organization_id = ${organizationId}
            AND n.station_id = (SELECT station_id FROM locked_shift)), '[]'::jsonb) AS nozzles,
        ${reconTotalsJson(shiftId)} AS recon,
        ${creditSaleLinesJson(shiftId)} AS credit_sales
    `)) as unknown as [Record<string, any>];

    return {
      shift: (row.shift as CloseShiftContext['shift']) ?? null,
      // Read settings.timezone inline to preserve the single-query close read (#229).
      timeZone: businessDateSettings(row.station_settings).timeZone,
      expenses: row.expenses ?? [],
      readings: (row.readings as CloseShiftContext['readings']) ?? [],
      nozzles: (row.nozzles as CloseShiftContext['nozzles']) ?? [],
      totals: assembleReconTotals(row.recon ?? {}),
      creditSales: ((row.credit_sales as CreditSaleLineRow[]) ?? []).map(toCreditSaleRecord),
    };
  }
}

// ---------------- Cancel Empty Shift ----------------
export class DrizzleCancelShiftStateReader implements CancelShiftStateReader {
  constructor(private readonly db: DbExecutor) {}

  async countActivity(
    organizationId: string,
    stationId: string,
    shiftId: string,
  ): Promise<ShiftActivityCounts> {
    return readShiftActivityCounts(this.db, organizationId, stationId, shiftId);
  }

  async loadSetupSnapshot(
    organizationId: string,
    shiftId: string,
  ): Promise<{
    staffAssignments: CancelledShiftSetupSnapshot['staffAssignments'];
    terminalLinks: CancelledShiftSetupSnapshot['terminalLinks'];
  }> {
    const [row] = (await this.db.execute(sql`
      SELECT
        COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'userId', sa.user_id,
            'duId', sa.du_id,
            'openingFloat', sa.opening_float::float8
          ) ORDER BY sa.assigned_at, sa.id)
          FROM shift_staff_assignments sa
          JOIN shifts sh ON sh.id = sa.shift_id
          WHERE sh.organization_id = ${organizationId} AND sa.shift_id = ${shiftId}
        ), '[]'::jsonb) AS staff_assignments,
        COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'terminalId', tl.terminal_id,
            'duId', tl.du_id
          ) ORDER BY tl.assigned_at, tl.id)
          FROM shift_terminal_links tl
          JOIN shifts sh ON sh.id = tl.shift_id
          WHERE sh.organization_id = ${organizationId} AND tl.shift_id = ${shiftId}
        ), '[]'::jsonb) AS terminal_links
    `)) as unknown as [Record<string, unknown> | undefined];

    const staffRaw =
      (row?.staff_assignments as CancelledShiftSetupSnapshot['staffAssignments']) ?? [];
    const terminalsRaw =
      (row?.terminal_links as CancelledShiftSetupSnapshot['terminalLinks']) ?? [];
    return {
      staffAssignments: staffRaw.map((a) => ({
        userId: a.userId,
        duId: a.duId,
        openingFloat: Number(a.openingFloat ?? 0),
      })),
      terminalLinks: terminalsRaw.map((t) => ({
        terminalId: t.terminalId,
        duId: t.duId ?? null,
      })),
    };
  }
}

// ---------------- Stock Movements ----------------
export class DrizzleStockMovementWriter implements StockMovementWriter {
  constructor(private readonly db: DbExecutor) {}
  async saveMany(movements: StockMovementInput[]): Promise<void> {
    if (movements.length === 0) return;
    await this.db.insert(schema.stockMovements).values(
      movements.map((m) => ({
        shiftId: m.shiftId,
        businessDayId: m.businessDayId,
        productId: m.productId,
        tankId: m.tankId,
        movementType: m.movementType,
        quantity: m.quantity,
        referenceType: m.referenceType ?? null,
        referenceId: m.referenceId ?? null,
        notes: m.notes ?? null,
        createdAt: new Date(),
      })),
    );
  }
}

// ---------------- Shift Summaries ----------------
export class DrizzleShiftSummaryWriter implements ShiftSummaryStore {
  constructor(private readonly db: DbExecutor) {}
  async save(shiftId: string, snapshot: Record<string, unknown>): Promise<void> {
    // Replace-in-one-statement: shift_summaries has no unique index on shift_id,
    // so the swap is a data-modifying CTE instead of a delete + insert pair (#229).
    await this.db.execute(sql`
      WITH removed AS (
        DELETE FROM shift_summaries WHERE shift_id = ${shiftId}
      )
      INSERT INTO shift_summaries (shift_id, snapshot_data, generated_at)
      VALUES (${shiftId}, ${JSON.stringify(snapshot)}::jsonb, now())
    `);
  }
  async deleteForShift(shiftId: string): Promise<void> {
    await this.db.delete(schema.shiftSummaries).where(eq(schema.shiftSummaries.shiftId, shiftId));
  }
  async findByShift(shiftId: string): Promise<Record<string, unknown> | null> {
    const [row] = await this.db
      .select({ snapshotData: schema.shiftSummaries.snapshotData })
      .from(schema.shiftSummaries)
      .where(eq(schema.shiftSummaries.shiftId, shiftId))
      .limit(1);
    return (row?.snapshotData as Record<string, unknown>) ?? null;
  }
}

// ---------------- Staff directory (who may be put on a dispenser) ----------------

/** Who may be put on a dispenser: see `assignableStaffWhere` (#286, #301). */
export class DrizzleStaffDirectory implements StaffDirectory {
  constructor(private readonly db: DbClient) {}

  /** One query: the subset of `userIds` that are assignable staff. */
  async findAssignableUserIds(
    organizationId: string,
    stationId: string,
    userIds: string[],
  ): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const rows = (await this.db.execute(sql`
      SELECT u.id FROM users u
      WHERE ${assignableStaffWhere(organizationId, stationId)}
        AND u.id::text IN (${sql.join(
          userIds.map((id) => sql`${id}`),
          sql`, `,
        )})
    `)) as unknown as { id: string }[];
    return new Set(rows.map((r) => r.id));
  }
}

// ---------------- Fuel names (which fuels block a shift open, #630) ----------------

/** The names of this organization's products, by id. */
export class DrizzleFuelNameReader implements FuelNameReader {
  constructor(private readonly db: DbClient) {}

  async findNames(organizationId: string, productIds: string[]): Promise<Map<string, string>> {
    if (productIds.length === 0) return new Map();
    const rows = await this.db
      .select({ id: schema.products.id, name: schema.products.name })
      .from(schema.products)
      .where(
        and(
          eq(schema.products.organizationId, organizationId),
          inArray(schema.products.id, productIds),
        ),
      );
    return new Map(rows.map((r) => [r.id, r.name]));
  }
}
