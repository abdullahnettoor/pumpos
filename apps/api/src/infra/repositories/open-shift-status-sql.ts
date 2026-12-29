import { sql } from 'drizzle-orm';
import type { LockResource } from '@pump/core';
import { shiftDisplayLabel, type BusyShiftResources, type OpenShiftIdentity } from '@pump/shared';

// Reuse the assigned Dispenser labels in both status modes and the dashboard (shift alias s).
export const openShiftDuCodesSql = sql`COALESCE((SELECT jsonb_agg(du.code ORDER BY du.code, du.id)
    FROM shift_staff_assignments sa JOIN dispenser_units du ON du.id = sa.du_id
      AND du.organization_id = s.organization_id AND du.station_id = s.station_id
    WHERE sa.shift_id = s.id), '[]'::jsonb)`;

// Fetch lock ownership with the status identities so they describe the same moment.
export const openShiftResourcesSql = sql`jsonb_build_object(
  'duCodes', ${openShiftDuCodesSql},
  'locks', COALESCE((SELECT jsonb_agg(jsonb_build_object('type', l.resource_type, 'id', l.resource_id))
    FROM open_shift_locks l WHERE l.shift_id = s.id
      AND l.organization_id = s.organization_id AND l.station_id = s.station_id), '[]'::jsonb)
)`;

export type OpenStatusRow = Omit<OpenShiftIdentity, 'templateName'> & {
  templateName?: string;
  locks: { type: LockResource['resourceType']; id: string }[];
};

export function readOpenShiftStatus(rows: OpenStatusRow[] = []) {
  const busyResources: BusyShiftResources = { duIds: {}, attendantIds: {}, terminalIds: {} };
  const byType = {
    DU: busyResources.duIds,
    ATTENDANT: busyResources.attendantIds,
    TERMINAL: busyResources.terminalIds,
  };
  const activeShifts = rows.map(({ locks, ...shift }) => {
    const shiftId = shift.id;
    const shiftLabel = shiftDisplayLabel({ ...shift, shiftId });
    for (const lock of locks ?? []) {
      const entries = byType[lock.type];
      if (entries) entries[lock.id] = { shiftId, shiftLabel };
    }
    return shift;
  });
  return { activeShifts, busyResources };
}
