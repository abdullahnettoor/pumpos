# Technical Specification: Concurrent Open Shifts (Disjoint Dispensers)

Status: Proposed (2026-12-29)  
Decision: [ADR 0014](../adr/0014-concurrent-open-shifts-by-dispenser.md)

## 1. Problem & Goal

24-hour stations frequently run Dispensers on staggered schedules (e.g. DU1–DU2
on 8h rotations `06:00–14:00 / 14:00–22:00 / 22:00–06:00`; DU3–DU4 on 12h
rotations `06:00–18:00 / 18:00–06:00`). At each rotation:

1. A new Attendant takes over the outgoing Dispensers immediately.
2. The office collects and counts cash, posts drawer expenses, and seals a Shift
   Summary for the closing Dispensers while the remaining Dispensers keep
   operating.

Today, PumpOS blocks this with a station-wide single-open-Shift constraint:

- DB: `shifts_station_open_uniq` on `(organization_id, station_id) WHERE status = 'OPEN'`
  (`packages/db/src/schema.ts`).
- Core: `OpenShift` and `ReopenShift` call `shifts.findOpenByStation(...)`.
- API & UI: `/shifts/status` and client hooks expose a single `activeShift`.

**Goal (Phase 1):** Allow multiple concurrent `OPEN` Shifts at a Station with
disjoint Dispensers, Attendants, and Payment Terminals — with zero regression or
clutter for single-Shift stations.

**Goal (Phase 2, outlined in §8):** Add a decoupled **Shift Planning** tab for
day/week-ahead rosters that 1-click pre-fill `OpenShiftForm`.

---

## 2. Domain Invariants

Within a Station's `OPEN` Shifts:

| Resource                   | Invariant                                                                                                                                                                                                                     | Notes                                                                                                                                                          |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dispenser (DU)**         | At most **1** `OPEN` Shift per DU.                                                                                                                                                                                            | Guarantees linear nozzle reading continuity (`closing → next opening`).                                                                                        |
| **Attendant (User)**       | At most **1** `OPEN` Shift per User.                                                                                                                                                                                          | An Attendant may still be assigned to multiple DUs _within the same Shift_. Keeps mobile `/shifts/my-assignment` unambiguous.                                  |
| **Payment Terminal**       | At most **1** `OPEN` Shift per Terminal.                                                                                                                                                                                      | DU-linked terminals belong to that DU's Shift. Shared terminals (`du_id IS NULL`) work within one Shift but cannot be claimed by two concurrent `OPEN` Shifts. |
| **In-Service DUs on Open** | Every in-service DU is either assigned in the new Shift, already running in another `OPEN` Shift, or explicitly in `skippedDuIds`.                                                                                            | Preserves `#258` / `#848` protection against accidentally leaving a pump blank. At least 1 DU must be assigned in the Shift.                                   |
| **Reopen Shift**           | Allowed only if the Business Day is `OPEN`, no Tank Dip is attributed to the Shift, none of the Shift's DUs/Attendants/Terminals are locked by an `OPEN` Shift, **and** no newer non-cancelled Shift has used any of its DUs. | Prevents breaking nozzle reading chains on a Dispenser.                                                                                                        |
| **Business Day & DSR**     | Unchanged.                                                                                                                                                                                                                    | All concurrent Shifts anchor to `business_day_id`. Day Close requires all Shifts in the day to be `CLOSED` / `LOCKED` / `CANCELLED`.                           |

---

## 3. Database Schema & Migration (Small Schema PR per ADR 0012)

### 3.1 Drop Station-Wide Unique Index

Drop `shifts_station_open_uniq` on `shifts` (`packages/db/src/schema.ts`).

### 3.2 Add `open_shift_locks` Table

Enforce all three disjointness invariants at the database level without triggers
or denormalized status columns on child tables:

```ts
export const openShiftLocks = pgTable(
  'open_shift_locks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    shiftId: uuid('shift_id')
      .references(() => shifts.id, { onDelete: 'cascade' })
      .notNull(),
    resourceType: varchar('resource_type', { length: 16 }).notNull(), // 'DU' | 'ATTENDANT' | 'TERMINAL'
    resourceId: uuid('resource_id').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    resourceUniq: uniqueIndex('open_shift_locks_resource_uniq').on(
      t.organizationId,
      t.stationId,
      t.resourceType,
      t.resourceId,
    ),
    shiftIdx: index('open_shift_locks_shift_idx').on(t.shiftId),
  }),
);
```

- **RLS:** Standard tenant policy on `organization_id` (matching `shifts`),
  added via a custom migration and synced to `supabase/migrations`.
- **Backfill in migration:** Insert lock rows for every existing `OPEN` shift:
  - `'DU'` from `shift_staff_assignments.du_id`
  - `'ATTENDANT'` from `DISTINCT shift_staff_assignments.user_id`
  - `'TERMINAL'` from `shift_terminal_links.terminal_id`
- **Why a lock table instead of partial indexes on child tables:**
  `shift_staff_assignments` and `shift_terminal_links` do not carry `shift.status`,
  and an Attendant can have multiple rows in `shift_staff_assignments` for the
  same Shift. A dedicated lock table enforces all 3 constraints with one unique
  index, zero triggers, and atomic cleanup on Close/Cancel inside
  `runInTransaction`.

---

## 4. Core Use Cases (`packages/core`)

### 4.1 Repository Ports (`packages/core/src/capabilities/station-ops/shifts/ports.ts`)

- `ShiftRepository`:
  - Add `listOpenByStation(organizationId: string, stationId: string): Promise<Shift[]>`
    (ordered by `openedAt ASC, id ASC`).
  - Keep `findOpenByStation` only for boolean "is any shift open?" checks (or
    replace with `hasOpenByStation` in `RecordStockCount`).
  - Add `hasNewerShiftForDus(organizationId: string, stationId: string, duIds: string[], afterOpenedAt: string, excludeShiftId: string): Promise<boolean>`.
- Add `OpenShiftLockRepository`:
  - `listByStation(organizationId: string, stationId: string): Promise<OpenShiftLock[]>`
  - `acquire(shiftId: string, organizationId: string, stationId: string, resources: LockResource[]): Promise<void>`
  - `replaceForShift(shiftId: string, organizationId: string, stationId: string, resources: LockResource[]): Promise<void>`
  - `releaseForShift(shiftId: string): Promise<void>`

### 4.2 `OpenShift` (`open-shift.ts`)

1. Keep `businessDays.lockStation(organizationId, stationId)` to serialize
   station shift mutations.
2. Remove `if (existingOpen) return err(conflictError(...))`.
3. Read `existingLocks = await openShiftLocks.listByStation(orgId, stationId)`.
4. Partition `existingLocks` into `busyDuIds`, `busyAttendantIds`, and
   `busyTerminalIds` (mapping each to its owning `shiftId`).
5. Validate:
   - None of `assignedDuIds` is in `busyDuIds` → `conflictError('Dispenser is already running in another open shift', { conflicts })`.
   - None of unique assigned `userId`s is in `busyAttendantIds` → `conflictError('Attendant is already assigned to another open shift', { conflicts })`.
   - None of `terminalLinks` `terminalId`s is in `busyTerminalIds` → `conflictError('Payment terminal is already in use by another open shift', { conflicts })`.
   - Every `inServiceDuId` not in `busyDuIds` is either in `assignedDuIds` or `skippedDuIds` (and `skippedDuIds` cannot include a DU in `busyDuIds`).
   - At least 1 in-service DU is assigned when any in-service DU is idle.
6. Insert the Shift, staff assignments, terminal links, nozzle readings, and
   `openShiftLocks.acquire(...)` in the same transaction.
7. Verify `nozzleReadings.lastClosingByNozzleIds(activeNozzleIds)` filters strictly
   to `shifts.status IN ('CLOSED', 'LOCKED')` so open or cancelled shifts never
   interfere with reading seeding.

### 4.3 `UpdateOpenShiftSetup` (`update-open-shift-setup.ts`)

- When staff assignments or terminal links change on an open Shift:
  - Validate new DUs, Attendants, and Terminals against `openShiftLocks` owned
    by _other_ open Shifts (`lock.shiftId !== shift.id`).
  - Call `openShiftLocks.replaceForShift(...)` atomically in the same
    transaction.

### 4.4 `CloseShift` & `CancelShift`

- Call `openShiftLocks.releaseForShift(shift.id)` inside the close/cancel
  transaction.

### 4.5 `ReopenShift` (`reopen-shift.ts`)

- Replace `findOpenByStation` check with:
  1. Load this Shift's DUs, unique Attendants, and Terminals; verify none are
     present in `openShiftLocks.listByStation(...)`.
  2. Call `shifts.hasNewerShiftForDus(...)`; if true, return
     `invariantViolation('Cannot reopen: a newer shift has already used one or more of these dispensers')`.
- Call `openShiftLocks.acquire(...)` for this Shift's resources inside the
  reopen transaction.

### 4.6 `RecordStockCount` (`packages/core/src/capabilities/inventory/record-stock-count.ts`)

- `openShiftAtRecording` continues to evaluate true whenever any Shift is open
  at the Station (`listOpenByStation(...).length > 0`). No behavior regression.

---

## 5. API Contracts (`apps/api`)

### 5.1 `GET /shifts/status` (`apps/api/src/routes/shifts.ts`)

Extend the response additively so existing consumers don't break mid-rollout:

```ts
{
  activeShifts: ActiveShiftPayload[],       // ordered by openedAt ASC
  activeShift: ActiveShiftPayload | null,   // activeShifts[0] ?? null (back-compat)
  busyResources: {
    duIds: Record<string, { shiftId: string; shiftLabel: string }>,
    attendantIds: Record<string, { shiftId: string; shiftLabel: string }>,
    terminalIds: Record<string, { shiftId: string; shiftLabel: string }>,
  },
  // existing fields: lastShift, businessDay, ...
}
```

- Supports both `?lite=1` (topbar / badge: returns `id`, `businessDate`,
  `shiftSequence`, `templateName`, `openedAt`, `duCodes`) and full mode.

### 5.2 `GET /shifts/dashboard-summary`

- Add `activeShifts` (array of summaries) alongside `activeShift`.

### 5.3 `GET /shifts/my-assignment` (Mobile)

- Instead of querying "the station's single open shift", query `shifts` where
  `status = 'OPEN'` joined with `shift_staff_assignments` for `userId = ctx.userId`.
- Because of the `ATTENDANT` lock, this resolves to at most 1 open Shift — the
  response shape (`MyAssignment`) does not change.

### 5.4 Forecourt Writes (Sales, Credit Sales, Cash Drops)

- All forecourt write routes already accept `shiftId`.
- Validate that:
  - When a `duId` is provided, that DU belongs to `shiftId`.
  - When an `attendantId` is provided, that Attendant is assigned to `shiftId`.
- No new mutating routes are added in Phase 1; existing Restricted Access
  declarations remain intact.

---

## 6. Frontend & Mobile (`packages/ui`, `apps/desktop`, `apps/console`, `apps/mobile`)

### 6.1 Progressive Disclosure (Single-Shift Stations Unchanged)

- **1 Shift open covering all DUs:** Exact same layout and actions as today.
- **1 Shift open with idle DUs remaining:** Show the active Shift as today, plus
  a compact banner/action: _"DU3, DU4 idle — Open shift"_ which opens
  `OpenShiftForm` with idle DUs pre-selected.
- **Multiple Shifts open (`activeShifts.length > 1`):**
  - **Shifts page:** Compact pill/tab strip at the top switching between open
    Shifts (e.g. `20261229-1 · DU1, DU2` | `20261229-2 · DU3, DU4` | `+ Open shift`
    when idle DUs exist).
  - **Top bar (`useOpenShiftLabel`):** Shows `Shift 20261229-1 open · 3h 12m`
    for 1 open Shift; shows `2 shifts open` with a click popover listing each
    open Shift and jumping directly to it.

### 6.2 `OpenShiftForm`

- Reads `busyResources` from `useShiftStatus`:
  - Busy DUs are shown muted/disabled with badge `In Shift 20261229-1` and
    excluded from the payload.
  - Idle DUs are pre-selected by default.
  - Busy Attendants are disabled in the Attendant picker with `In Shift 20261229-1`.
  - Busy Payment Terminals (including shared terminals claimed by another open
    Shift) are disabled with `In Shift 20261229-1`.

### 6.3 Non-DU Forecourt Forms

- Merchandise Sales (counter) and unassigned Cash Drops render a compact Shift
  dropdown **only when `activeShifts.length > 1`**. When 1 Shift is open, it
  auto-selects silently.

### 6.4 Mobile App (`apps/mobile`)

- **Attendant role:** Zero UI change (at most 1 open Shift per Attendant).
- **Owner / Manager / Staff on mobile:** If `activeShifts.length > 1`, show a
  compact Shift selector on the Shift overview screen.

### 6.5 Caching (`pump-data-caching`)

- `useShiftStatus`, `useDashboardSummary`, and `useMyAssignment` are all
  `TIER.operational` (15s `staleTime`, not persisted) — no `CACHE_BUSTER` bump
  needed.
- `OpenShift`, `UpdateOpenShiftSetup`, `CloseShift`, `CancelShift`, and
  `ReopenShift` mutations continue invalidating via `useInvalidateOperational`.

---

## 7. Testing & Rollout Plan

### PR 1 — Schema Only (ADR 0012)

- Add `open_shift_locks`, RLS policy, backfill for existing `OPEN` shifts, drop
  `shifts_station_open_uniq`.
- Verify `npm run db:check -w @pump/db`.

### PR 2 — Core + API

- Implement `OpenShiftLockRepository` and update `OpenShift`,
  `UpdateOpenShiftSetup`, `CloseShift`, `CancelShift`, `ReopenShift`.
- Update `/shifts/status`, `/shifts/dashboard-summary`, `/shifts/my-assignment`.
- Integration tests covering:
  1. Opening Shift 1 (DU1, DU2) and Shift 2 (DU3, DU4) concurrently.
  2. Rejecting overlapping DU, Attendant, or Payment Terminal (including shared
     terminal) with clear `CONFLICT` errors.
  3. Closing Shift 1 at 14:00 and opening Shift 3 (DU1, DU2) while Shift 2 is
     still open — verifying Shift 3's opening nozzle readings chain from Shift
     1's closing readings.
  4. Rejecting `ReopenShift` on Shift 1 once Shift 3 has opened on DU1, while
     allowing `ReopenShift` on Shift 1 if DU1 & DU2 are still idle.
  5. Allowing one Attendant to cover DU1 + DU2 in Shift 1 while rejecting
     assigning that Attendant to Shift 2.
  6. Mobile `/shifts/my-assignment` returning the correct Shift for each
     Attendant across concurrent Shifts.

### PR 3 — UI & Mobile

- Update `useOpenShiftLabel`, Shifts page switcher, `OpenShiftForm` busy-state
  handling, and conditional Shift selector on non-DU forecourt forms.

---

## 8. Phase 2 Preview: Shift Planning (Roster) Tab

Once Phase 1 is shipped and validated, **Shift Planning** layers on cleanly as a
separate tab under Shifts with zero rework to Phase 1:

- **Decoupled tables:** `shift_plans` (`station_id`, `business_date`,
  `shift_template_id`, `notes`, `status: 'PLANNED' | 'OPENED' | 'SKIPPED'`,
  `opened_shift_id`) and `shift_plan_assignments` (`plan_id`, `du_id`,
  `user_id`, `terminal_id`).
- **Planning ≠ Execution:** Plans never create `business_days`,
  `nozzle_readings`, or `stock_movements`, and never block ad-hoc Shift opening.
- **Workflow:**
  - Compact daily/weekly DU × Time grid with **"Copy from yesterday / last week"**.
  - Overlap warnings if a DU or Attendant is double-booked in the same window.
  - **"Up next from plan"** strip on the Shifts tab → 1 click pre-fills
    `OpenShiftForm` with planned template, DUs, Attendants, and terminals.
  - Optional mobile card showing an Attendant's upcoming planned duties.
