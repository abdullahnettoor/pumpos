import { sql, type SQL } from 'drizzle-orm';

export function newerShiftForDusSql(target: {
  organizationId: SQL;
  stationId: SQL;
  openedAt: SQL;
  shiftId: SQL;
  duIds: SQL;
}): SQL {
  return sql`EXISTS (
    SELECT 1 FROM shifts newer
    JOIN shift_staff_assignments sa ON sa.shift_id = newer.id
    WHERE newer.organization_id = ${target.organizationId}
      AND newer.station_id = ${target.stationId}
      AND newer.status <> 'CANCELLED'
      AND (newer.opened_at, newer.id) > (${target.openedAt}, ${target.shiftId})
      AND sa.du_id IN (${target.duIds})
  )`;
}

/** Additional reopen conditions for the closed Shift aliased as `s` in status reads. */
export const shiftCanReacquireResourcesSql = sql`
  NOT EXISTS (
    SELECT 1 FROM open_shift_locks l
    WHERE l.organization_id = s.organization_id AND l.station_id = s.station_id AND l.shift_id <> s.id
      AND (
        (l.resource_type = 'DU' AND l.resource_id IN (
          SELECT du_id FROM shift_staff_assignments WHERE shift_id = s.id
        )) OR (l.resource_type = 'ATTENDANT' AND l.resource_id IN (
          SELECT user_id FROM shift_staff_assignments WHERE shift_id = s.id
        )) OR (l.resource_type = 'TERMINAL' AND l.resource_id IN (
          SELECT terminal_id FROM shift_terminal_links WHERE shift_id = s.id
        ))
      )
  ) AND NOT ${newerShiftForDusSql({
    organizationId: sql`s.organization_id`,
    stationId: sql`s.station_id`,
    openedAt: sql`s.opened_at`,
    shiftId: sql`s.id`,
    duIds: sql`SELECT du_id FROM shift_staff_assignments WHERE shift_id = s.id`,
  })} AND NOT EXISTS (
    SELECT 1 FROM stock_variances v WHERE v.shift_id = s.id AND v.organization_id = s.organization_id
      AND v.station_id = s.station_id
  )
`;
