import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import { schema, type DbClient } from '@pump/db';
import type {
  ShiftCashVarianceQuery,
  ShiftCashVarianceReader,
  ShiftCashVarianceSourceRow,
} from '@pump/core';
import { shiftSequenceSql } from '../shift-sequence-sql.js';

/**
 * Reads finalized Shifts and their immutable Shift Summary snapshots for a
 * Business-Date range in a single query.
 */
export class DrizzleShiftCashVarianceReader implements ShiftCashVarianceReader {
  constructor(private readonly db: DbClient) {}

  async read(query: ShiftCashVarianceQuery): Promise<ShiftCashVarianceSourceRow[]> {
    const filters = [
      eq(schema.shifts.organizationId, query.organizationId),
      eq(schema.shifts.stationId, query.stationId),
      inArray(schema.shifts.status, ['CLOSED', 'LOCKED']),
      gte(schema.businessDays.businessDate, query.from),
      lte(schema.businessDays.businessDate, query.to),
    ];
    if (query.shiftId) {
      filters.push(eq(schema.shifts.id, query.shiftId));
    }

    const rows = await this.db
      .select({
        shiftId: schema.shifts.id,
        businessDate: schema.businessDays.businessDate,
        shiftSequence: shiftSequenceSql('shifts'),
        shiftTemplateName: schema.shiftTemplates.name,
        closedAt: schema.shifts.closedAt,
        denominationCount: schema.shifts.denominationCount,
        snapshotData: schema.shiftSummaries.snapshotData,
      })
      .from(schema.shifts)
      .innerJoin(
        schema.businessDays,
        and(
          eq(schema.shifts.businessDayId, schema.businessDays.id),
          eq(schema.businessDays.organizationId, query.organizationId),
          eq(schema.businessDays.stationId, query.stationId),
        ),
      )
      .innerJoin(schema.shiftSummaries, eq(schema.shiftSummaries.shiftId, schema.shifts.id))
      .leftJoin(
        schema.shiftTemplates,
        and(
          eq(schema.shifts.shiftTemplateId, schema.shiftTemplates.id),
          eq(schema.shiftTemplates.organizationId, query.organizationId),
        ),
      )
      .where(and(...filters));

    return rows.map((r) => ({
      shiftId: r.shiftId,
      businessDate: r.businessDate,
      shiftSequence: r.shiftSequence ?? null,
      shiftTemplateName: r.shiftTemplateName ?? null,
      closedAt: r.closedAt ? r.closedAt.toISOString() : null,
      denominationCount: r.denominationCount ?? null,
      snapshot: (r.snapshotData ?? {}) as ShiftCashVarianceSourceRow['snapshot'],
    }));
  }
}
