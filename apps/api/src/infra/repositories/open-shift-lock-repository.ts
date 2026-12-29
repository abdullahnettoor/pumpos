import { and, eq, sql } from 'drizzle-orm';
import { schema, type DbExecutor } from '@pump/db';
import type { LockResource, OpenShiftLock, OpenShiftLockRepository } from '@pump/core';
import { shiftDisplayLabel } from '@pump/shared';
import { shiftSequenceSql } from '../shift-sequence-sql.js';

export class DrizzleOpenShiftLockRepository implements OpenShiftLockRepository {
  constructor(private readonly db: DbExecutor) {}

  async listByStation(organizationId: string, stationId: string): Promise<OpenShiftLock[]> {
    const rows = await this.db.execute<{
      resourceType: LockResource['resourceType'];
      resourceId: string;
      shiftId: string;
      businessDate: string | null;
      shiftSequence: number;
      resourceName: string;
    }>(sql`
      SELECT l.resource_type AS "resourceType", l.resource_id AS "resourceId", l.shift_id AS "shiftId",
        bd.business_date AS "businessDate", ${shiftSequenceSql('s')} AS "shiftSequence",
        COALESCE(du.code, du.name, u.full_name, t.label, l.resource_id::text) AS "resourceName"
      FROM open_shift_locks l
      JOIN shifts s ON s.id = l.shift_id AND s.organization_id = l.organization_id
        AND s.station_id = l.station_id AND s.status = 'OPEN'
      LEFT JOIN business_days bd ON bd.id = s.business_day_id AND bd.organization_id = s.organization_id
        AND bd.station_id = s.station_id
      LEFT JOIN dispenser_units du ON l.resource_type = 'DU' AND du.id = l.resource_id
        AND du.organization_id = l.organization_id AND du.station_id = l.station_id
      LEFT JOIN users u ON l.resource_type = 'ATTENDANT' AND u.id = l.resource_id
        AND u.organization_id = l.organization_id
      LEFT JOIN payment_terminals t ON l.resource_type = 'TERMINAL' AND t.id = l.resource_id
        AND t.organization_id = l.organization_id AND t.station_id = l.station_id
      WHERE l.organization_id = ${organizationId} AND l.station_id = ${stationId}
      ORDER BY l.resource_type, l.resource_id
    `);
    return rows.map(({ businessDate, shiftSequence, ...lock }) => ({
      ...lock,
      shiftLabel: shiftDisplayLabel({ businessDate, shiftSequence, shiftId: lock.shiftId }),
    }));
  }

  async acquire(
    shiftId: string,
    organizationId: string,
    stationId: string,
    resources: LockResource[],
  ): Promise<void> {
    if (resources.length === 0) return;
    await this.db
      .insert(schema.openShiftLocks)
      .values(resources.map((resource) => ({ ...resource, shiftId, organizationId, stationId })));
  }

  async releaseForShift(organizationId: string, stationId: string, shiftId: string): Promise<void> {
    await this.db
      .delete(schema.openShiftLocks)
      .where(
        and(
          eq(schema.openShiftLocks.organizationId, organizationId),
          eq(schema.openShiftLocks.stationId, stationId),
          eq(schema.openShiftLocks.shiftId, shiftId),
        ),
      );
  }

  async replaceForShift(
    shiftId: string,
    organizationId: string,
    stationId: string,
    resources: LockResource[],
  ): Promise<void> {
    // Both statements run inside the caller's station-locked setup transaction.
    await this.releaseForShift(organizationId, stationId, shiftId);
    await this.acquire(shiftId, organizationId, stationId, resources);
  }
}
