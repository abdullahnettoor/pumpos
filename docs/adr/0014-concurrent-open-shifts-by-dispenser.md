# Concurrent open Shifts with disjoint Dispensers

Status: accepted, implemented (#869; decided 2026-12-29)

Stations operating 24 hours often run Dispensers on staggered schedules based on
traffic and fuel mix — for example, DU1 and DU2 on 8-hour rotations
(`06:00–14:00`, `14:00–22:00`, `22:00–06:00`) while DU3 and DU4 run 12-hour
rotations (`06:00–18:00`, `18:00–06:00`). At each rotation, a reliever takes
over immediately and the office counts cash and settles the outgoing Shift so
Attendants can leave without waiting for other Dispensers to close.

We decided to relax the station-wide single-open-Shift rule to a **per-Dispenser
open-Shift rule**: a Station may have multiple `OPEN` Shifts at the same time
provided their active Dispensers, Attendants, and Payment Terminals are
disjoint. Every concurrent Shift remains a first-class Shift anchored to its
Business Day, with its own Shift Label (`YYYYMMDD-N`), Handovers, office cash
count, and Shift Summary.

## Considered options

- **Mid-shift Dispenser rotation inside a single open Shift.** Rejected: when
  8-hour and 12-hour rotations never align until the next morning, a single
  Shift would stay open for 24 hours with no office cash count, expense posting,
  or Shift Summary at 14:00 and 18:00. It also breaks the 1:1
  `(shift_id, nozzle_id)` model in `nozzle_readings` and `shift_handovers`.
- **Pure per-Dispenser Shifts (remove multi-Dispenser Shifts).** Rejected:
  stations running all Dispensers on one schedule would have to open, count
  cash, and close one Shift per Dispenser on every rotation. Concurrent Shifts
  with disjoint Dispensers already allow 1-Dispenser Shifts when a Station wants
  them without penalising the standard case.

## Consequences

- **Disjointness invariants.** Within a Station's `OPEN` Shifts:
  - A Dispenser belongs to at most one `OPEN` Shift.
  - An Attendant belongs to at most one `OPEN` Shift (they may still cover
    multiple Dispensers within that same Shift).
  - A Payment Terminal belongs to at most one `OPEN` Shift. Shared terminals
    (`du_id IS NULL`) continue to work within a single open Shift, but cannot be
    shared across two concurrent `OPEN` Shifts.
- **Database enforcement.** `shifts_station_open_uniq` is replaced by a
  transactionally maintained lock table (`open_shift_locks`) with a unique
  constraint per `(organization_id, station_id, resource_type, resource_id)` so
  concurrent opens cannot race.
- **Nozzle continuity and Reopen.** Opening a new Shift on a Dispenser still
  seeds opening readings from that Nozzle's latest closed reading. Reopening a
  closed Shift is allowed when its Business Day is open, none of its
  Dispensers/Attendants/Terminals are in another `OPEN` Shift, and no newer
  non-cancelled Shift has already used any of its Dispensers.
- **Business Day, DSR, and Anchoring unchanged.** All concurrent Shifts belong
  to their Business Day. Day Close still requires every Shift in the Business
  Day to be closed, and DSR rolls up all Shift Summaries in the day.
- **Single-Shift UX preserved.** Stations that open all Dispensers in one Shift
  see no extra controls. Shift selectors appear only when more than one Shift is
  open.
- **Shift Planning stays separate.** Advance scheduling (planning which
  Dispensers and Attendants work upcoming windows) is a separate planning layer
  that pre-fills Shift opening and never mutates operational records.

See [`docs/specs/concurrent-open-shifts.md`](../specs/concurrent-open-shifts.md)
for the technical specification.
