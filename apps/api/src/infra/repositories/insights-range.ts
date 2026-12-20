import { sql, type SQL } from 'drizzle-orm';
import { resolveInsightsComparisonRange } from '@pump/shared';

export interface InsightsRangeSqlOptions {
  days?: number;
  from?: string;
  to?: string;
  compareFrom?: string;
  compareTo?: string;
  includeDrafts?: boolean;
}

export function businessDayStatusPredicate(includeDrafts?: boolean): SQL {
  return includeDrafts ? sql`bd.status IN ('CLOSED', 'OPEN')` : sql`bd.status = 'CLOSED'`;
}

/**
 * The Insights date window, shared by every Insights reader so they all cover
 * the SAME period.
 *
 * Supports two modes in one `WITH` fragment:
 *
 * 1. **Preset `days` mode** (`days` set):
 *    - `last_closed(d)`: newest CLOSED (or OPEN when `includeDrafts=true`)
 *      Business Day that has a DSSR snapshot.
 *    - `bounds("to", "from", "previousTo", "previousFrom")`: `days` ending at
 *      `d` and the equal period immediately before it.
 *
 * 2. **Explicit `from`/`to` mode** (`from` + `to` set):
 *    - `bounds("to", "from", "previousTo", "previousFrom")`: exact requested
 *      window and comparison window (defaults to equal `previous_period`
 *      immediately before `from`).
 *
 * Tenancy: `organization_id` + `station_id` predicates on `business_days` and
 * `dssr_snapshots`; later CTEs must keep scoping the tables they add.
 * Indexes: `business_days_org_station_date_uniq`, `dssr_snapshots_org_station_date_idx`.
 */
export function insightsRangeCtes(
  org: string,
  stationId: string,
  daysOrOpts: number | InsightsRangeSqlOptions,
) {
  const opts: InsightsRangeSqlOptions =
    typeof daysOrOpts === 'number' ? { days: daysOrOpts } : daysOrOpts;

  if (opts.from && opts.to) {
    const comparison =
      opts.compareFrom && opts.compareTo
        ? { from: opts.compareFrom, to: opts.compareTo }
        : resolveInsightsComparisonRange({ from: opts.from, to: opts.to }, 'previous_period');
    return sql`
      bounds AS (
        SELECT
          ${opts.to}::varchar(10) AS "to",
          ${opts.from}::varchar(10) AS "from",
          ${comparison.to}::varchar(10) AS "previousTo",
          ${comparison.from}::varchar(10) AS "previousFrom"
      )`;
  }

  const days = opts.days ?? 0;
  const statusPredicate = businessDayStatusPredicate(opts.includeDrafts);
  return sql`
      last_closed AS (
        SELECT bd.business_date AS d
        FROM business_days bd
        WHERE bd.organization_id = ${org} AND bd.station_id = ${stationId} AND ${statusPredicate}
          AND EXISTS (
            SELECT 1 FROM dssr_snapshots ds
            WHERE ds.organization_id = bd.organization_id AND ds.station_id = bd.station_id
              AND ds.business_date = bd.business_date)
        ORDER BY bd.business_date DESC
        LIMIT 1
      ),
      bounds AS (
        SELECT
          d AS "to",
          to_char(d::date - (${days}::int - 1), 'YYYY-MM-DD') AS "from",
          to_char(d::date - ${days}::int, 'YYYY-MM-DD') AS "previousTo",
          to_char(d::date - (2 * ${days}::int - 1), 'YYYY-MM-DD') AS "previousFrom"
        FROM last_closed
      )`;
}

/**
 * `closed_days(id, business_date)`: the included Business Days of the current
 * period (needs `bounds` before it). Closed only unless `includeDrafts` is true.
 * Indexes: `business_days_org_station_date_uniq`.
 */
export function insightsClosedDaysCte(org: string, stationId: string, includeDrafts = false) {
  const statusPredicate = businessDayStatusPredicate(includeDrafts);
  return sql`
      closed_days AS (
        SELECT bd.id, bd.business_date
        FROM bounds b
        JOIN business_days bd
          ON bd.organization_id = ${org} AND bd.station_id = ${stationId} AND ${statusPredicate}
         AND bd.business_date BETWEEN b."from" AND b."to"
      )`;
}

/**
 * `sealed_days`: one row per DSSR snapshot of an included Business Day in
 * EITHER period (`current_period` tells them apart; `draft` marks non-closed
 * days when `includeDrafts=true`), with the caller's extra `columns`.
 *
 * Matching each period separately via `LATERAL VALUES` handles non-adjacent
 * comparisons (e.g. same period last year) and overlapping custom ranges
 * without scanning the gap between them.
 *
 * Needs `bounds` before it.
 * Indexes: `dssr_snapshots_org_station_date_idx`, `business_days_org_station_date_uniq`.
 */
export function insightsSealedDaysCte(
  org: string,
  stationId: string,
  columns: SQL,
  includeDrafts = false,
) {
  const statusPredicate = businessDayStatusPredicate(includeDrafts);
  return sql`
      sealed_days AS (
        SELECT ds.business_date AS date,
               p.current_period,
               (bd.status <> 'CLOSED') AS draft,
               ${columns}
        FROM bounds b
        CROSS JOIN LATERAL (
          VALUES (true, b."from", b."to"), (false, b."previousFrom", b."previousTo")
        ) AS p(current_period, p_from, p_to)
        JOIN dssr_snapshots ds
          ON ds.organization_id = ${org} AND ds.station_id = ${stationId}
         AND ds.business_date BETWEEN p.p_from AND p.p_to
        JOIN business_days bd
          ON bd.organization_id = ds.organization_id AND bd.station_id = ds.station_id
         AND bd.business_date = ds.business_date AND ${statusPredicate}
      )`;
}
