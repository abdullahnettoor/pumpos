# First-shift opening reading corrections

Status: accepted (2027-01-01)

A Nozzle's opening reading on its first shift is entered manually (seeded from
`initialReadings` or `nozzles.current_reading`); every later shift inherits the
previous `CLOSED` or `LOCKED` shift's closing reading (`lastClosingByNozzleIds`).
When a station enters a wrong opening reading on day 1 — for example, dropping
decimal digits — and records a Handover before noticing, cancelling the shift is
blocked by design (#840) and previously required a direct database edit.

We decided to allow correcting a Nozzle's opening reading **in place on an
`OPEN` shift only when that Nozzle has no prior `CLOSED` or `LOCKED` shift**.

## Considered options

- **Allow editing opening readings on any open Shift.** Rejected: on day 2+,
  `opening[shift N]` must equal `closing[shift N-1]`. Casual mid-shift edits
  break meter continuity, create silent fuel gaps or overlaps, and offer a way
  to hide shrinkage without adjusting closing readings. Meter replacements or
  rollovers belong in a separate audited event if needed later.
- **Allow cancelling a Shift after a Handover exists.** Rejected: discards valid
  closing readings, cash/card/UPI counts, denominations, testing volumes, and
  expenses just to fix one opening digit, and undermines the zero-state rule in
  #840.

## Decision & consequences

- **Per-nozzle eligibility.** A Nozzle reading is editable while the Shift is
  `OPEN` if and only if no other Shift for that Nozzle in the same Organization
  and Station has status `CLOSED` or `LOCKED`. `CANCELLED` shifts do not lock
  it, and reopening Shift 1 before Shift 2 opens keeps it eligible.
- **Permissions and audit.** Rides on `PATCH /shifts/:id/setup` and
  `UpdateOpenShiftSetup`: `shifts.open` in zero state (optional reason),
  `shifts.editActive` once active (mandatory reason), audited via
  `SHIFT_SETUP_UPDATED` (`before`/`after` opening readings, `changeSummary:
  'opening readings'`).
- **Atomic writes.** Under the existing Station → Business Day → Shift locks:
  - Untouched zero-state readings (`no handover on DU`, `closing = opening`,
    `testing = 0`) move both `opening_reading` and `closing_reading` to the new
    value with `volume_sold = 0.000`, so upward corrections succeed.
  - Touched or handed-over readings keep `closing_reading`, enforce
    `0 <= newOpening <= closingReading - testingVolume`, write gross
    `volume_sold`, and recalculate affected `attendant_handovers`
    (`expected_sales`, `expected_cash`, `variance_amount`) via `reconcileDrawer`.
  - `nozzles.current_reading` updates in sync so the master record matches the
    corrected first-shift baseline.
- **UI stays out of the daily path.** `EditShiftSetupDrawer` renders the
  "First-shift opening readings" panel only when `hasPriorClosedShift === false`
  (fail closed when absent). After a Nozzle's first Shift closes, the control
  disappears permanently.
