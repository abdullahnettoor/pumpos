# Technical Specification: Shift Planning (Roster) Tab

Status: Proposed (2027-01-01)  
Builds on: [ADR 0014](../adr/0014-concurrent-open-shifts-by-dispenser.md) · [Concurrent Open Shifts Spec](./concurrent-open-shifts.md) (#869)

## 1. Problem & Goal

Phase 1 (#869, PR #876) unlocked concurrent open Shifts with disjoint
Dispensers so 24-hour stations can run staggered schedules (for example,
DU1–DU2 on 8-hour rotations `06:00–14:00 / 14:00–22:00 / 22:00–06:00` while
DU3–DU4 run 12-hour rotations `06:00–18:00 / 18:00–06:00`).

Without an advance roster, Managers still have to remember and manually pick
the Shift Template, Dispensers, Attendants, and Payment Terminals every time a
Shift rotates.

**Goal (Phase 2):** Add a decoupled **Shift Planning** tab under Shifts so
Owners and Managers can plan day-ahead and week-ahead rosters in seconds, spot
scheduling overlaps before a Shift starts, pre-fill `OpenShiftForm` in one
click, and let Attendants see their upcoming duties on mobile — with zero
clutter for stations that do not use planning.

---

## 2. Domain Invariants (Plan ≠ Execution)

| Rule                                | Invariant                                                                                                                                                                                                                                                                                                              | Notes                                                                                                                            |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **Strict decoupling**               | Plans never create `business_days`, `shifts`, `nozzle_readings`, `stock_movements`, `open_shift_locks`, or `shift_summaries`.                                                                                                                                                                                          | Planning is advisory only; operational records are created strictly at Shift open.                                               |
| **Ad-hoc opening never blocked**    | A Manager can always open a Shift without a plan, skip a plan, or swap DUs/Attendants/Terminals/floats in `OpenShiftForm` before opening.                                                                                                                                                                              | Absent Attendants or last-minute changes never stall the forecourt.                                                              |
| **Date anchor**                     | `business_date` is `varchar(10)` `YYYY-MM-DD`, resolved via `resolveBusinessDate` / `shiftBusinessDate` (`@pump/shared`).                                                                                                                                                                                              | Never `new Date().toISOString().slice(0, 10)`.                                                                                   |
| **Slot uniqueness**                 | At most **1** active (non-archived) plan per `(organization_id, station_id, business_date, shift_template_id)`.                                                                                                                                                                                                        | Deleting a plan sets `archived_at` (soft delete), freeing the slot while preserving history.                                     |
| **Within a plan**                   | Each `du_id` appears at most once in `shift_plan_assignments`; each `terminal_id` appears at most once in `shift_plan_terminal_links`, and a single DU may hold **multiple** POS terminals (plus shift-wide shared terminals with `du_id IS NULL`); one Attendant (`user_id`) may cover multiple DUs in the same plan. | Mirrors Phase 1's `shift_staff_assignments` + `shift_terminal_links` model 1:1.                                                  |
| **Plan lifecycle**                  | `PLANNED` → `OPENED` (linked via `opened_shift_id`) or `SKIPPED`. `OPENED` plans are immutable.                                                                                                                                                                                                                        | If the linked Shift is later cancelled (`CancelShift`), `opened_shift_id` is cleared and the plan returns to `PLANNED`.          |
| **Overlap warnings (non-blocking)** | Overlapping time windows at the same Station sharing a Dispenser, Attendant, or Payment Terminal emit structured conflict warnings.                                                                                                                                                                                    | Surfaced in the grid and editor without blocking draft edits; execution still hard-enforces disjointness via `open_shift_locks`. |
| **Copy-forward (skip existing)**    | Copying from yesterday or last week fills only empty `(business_date, shift_template_id)` slots and never overwrites existing plans.                                                                                                                                                                                   | Returns exact `copiedCount` and `skippedCount` so the Manager knows what changed.                                                |

---

## 3. Permissions & Access Gating

### 3.1 Permissions (`packages/shared/src/permissions/catalogue.ts`)

Add one new Permission (editable per user by Owner per ADR 0013):

```ts
'shifts.plan': def('Shifts', 'Plan and schedule shifts', OM, { requires: ['pages.shifts'] }),
```

- **View Planning tab & "Up next from plan" strip:** Any role holding
  `pages.shifts` (Owner, Manager, Accountant, Staff).
- **Create / edit / copy / skip / delete plans:** Requires `shifts.plan`
  (Owner & Manager by default).
- **1-click "Open shift" from a plan:** Requires `shifts.open` (Owner, Manager,
  Staff).
- **Mobile "Your upcoming shifts":** Self-scoped read for the authenticated
  user (`user_id = ctx.userId`); returns zero station-wide or financial data.

### 3.2 Restricted Access (`writePolicyGuard`)

Every new mutating route (`POST /shifts/plans`, `PATCH /shifts/plans/:planId`,
`DELETE /shifts/plans/:planId`, `POST /shifts/plans/copy`) must declare its
Restricted Access policy in the write-policy registry (blocked during
Restricted Access / Organization Suspension). Verify with the route coverage
test suite.

### 3.3 Domain Events (Transactional Outbox)

All plan mutations run inside `runInTransaction(db, (tx, events) => ...)` and
emit standard outbox events carrying `organization_id`, `station_id`,
`entity_type: 'shift_plan'`, and `entity_id`:

- `SHIFT_PLAN_CREATED`
- `SHIFT_PLAN_UPDATED`
- `SHIFT_PLAN_SKIPPED`
- `SHIFT_PLAN_ARCHIVED`
- `SHIFT_PLANS_COPIED`

---

## 4. Database Schema & Migration (Small Schema PR per ADR 0012)

### 4.1 `shift_plans` Table (`packages/db/src/schema.ts`)

```ts
export const shiftPlans = pgTable(
  'shift_plans',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    stationId: uuid('station_id')
      .references(() => stations.id)
      .notNull(),
    businessDate: varchar('business_date', { length: 10 }).notNull(), // YYYY-MM-DD
    shiftTemplateId: uuid('shift_template_id')
      .references(() => shiftTemplates.id)
      .notNull(),
    status: varchar('status', { length: 20 }).default('PLANNED').notNull(), // 'PLANNED' | 'OPENED' | 'SKIPPED'
    openedShiftId: uuid('opened_shift_id').references(() => shifts.id, {
      onDelete: 'set null',
    }),
    notes: text('notes'),
    createdBy: uuid('created_by')
      .references(() => users.id)
      .notNull(),
    updatedBy: uuid('updated_by').references(() => users.id),
    archivedAt: timestamp('archived_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => ({
    slotUniq: uniqueIndex('shift_plans_station_date_template_uniq')
      .on(t.organizationId, t.stationId, t.businessDate, t.shiftTemplateId)
      .where(sql`${t.archivedAt} IS NULL`),
    stationDateIdx: index('shift_plans_station_date_idx').on(
      t.organizationId,
      t.stationId,
      t.businessDate,
    ),
    openedShiftIdx: index('shift_plans_opened_shift_idx').on(t.openedShiftId),
  }),
);
```

### 4.2 `shift_plan_assignments` & `shift_plan_terminal_links` Tables

Mirrors `shift_staff_assignments` + `shift_terminal_links` 1:1 so a single DU
assignment can carry **multiple** POS terminals (and a plan can also attach
shift-wide shared terminals with `du_id IS NULL`):

```ts
export const shiftPlanAssignments = pgTable(
  'shift_plan_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    planId: uuid('plan_id')
      .references(() => shiftPlans.id, { onDelete: 'cascade' })
      .notNull(),
    duId: uuid('du_id')
      .references(() => dispenserUnits.id)
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id)
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    planDuUniq: uniqueIndex('shift_plan_assignments_plan_du_uniq').on(t.planId, t.duId),
    userIdx: index('shift_plan_assignments_user_idx').on(t.organizationId, t.userId),
  }),
);

export const shiftPlanTerminalLinks = pgTable(
  'shift_plan_terminal_links',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id)
      .notNull(),
    planId: uuid('plan_id')
      .references(() => shiftPlans.id, { onDelete: 'cascade' })
      .notNull(),
    terminalId: uuid('terminal_id')
      .references(() => paymentTerminals.id)
      .notNull(),
    duId: uuid('du_id').references(() => dispenserUnits.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => ({
    planTerminalUniq: uniqueIndex('shift_plan_terminal_links_plan_terminal_uniq').on(
      t.planId,
      t.terminalId,
    ),
    planIdx: index('shift_plan_terminal_links_plan_idx').on(t.planId),
  }),
);
```

### 4.3 RLS & Migration Verification

- Add standard tenant RLS policies on `shift_plans`, `shift_plan_assignments`,
  and `shift_plan_terminal_links` (matching `shifts`) via
  `npm run db:generate:custom -w @pump/db -- shift_plans_rls`.
- Sync to `supabase/migrations` via `npm run db:sync-supabase -w @pump/db`.
- Verify with `npm run db:check -w @pump/db`.

---

## 5. Core Use Cases (`packages/core`)

Add a `shift-plans` submodule under `packages/core/src/capabilities/station-ops/shift-plans/`.

### 5.1 Repository Port (`ShiftPlanRepository`)

- `listByStationDateRange(orgId, stationId, fromDate, toDate): Promise<ShiftPlanWithAssignments[]>`
- `listUpNextByStation(orgId, stationId, businessDates: string[]): Promise<ShiftPlanWithAssignments[]>`
- `listUpcomingForUser(orgId, userId, fromDate, toDate): Promise<UserUpcomingPlan[]>`
- `findById(orgId, planId): Promise<ShiftPlanWithAssignments | null>`
- `findActiveBySlot(orgId, stationId, businessDate, shiftTemplateId): Promise<ShiftPlanWithAssignments | null>`
- `create(input): Promise<ShiftPlanWithAssignments>`
- `update(planId, patch, assignments?): Promise<ShiftPlanWithAssignments>`
- `archive(planId, updatedBy): Promise<void>`
- `markOpened(planId, shiftId, updatedBy): Promise<void>`
- `reopenFromCancelledShift(shiftId, updatedBy): Promise<void>`

### 5.2 Conflict Detection (`detectShiftPlanConflicts`)

Pure helper in `@pump/shared` (reused by both API and UI):

1. For each active `PLANNED` plan in the queried window (plus 1 adjacent day on
   each edge to catch overnight templates like `22:00–06:00`), compute its
   concrete `[startMinute, endMinute)` interval relative to station
   `business_day_starts_at`.
2. Whenever two distinct `PLANNED` plans at the same Station have overlapping
   intervals, flag every shared:
   - `DU` (`duId`)
   - `ATTENDANT` (`userId`)
   - `TERMINAL` (`terminalId`)
3. Return structured warnings:
   `{ planId, conflictingPlanId, conflictingTemplateName, conflictingBusinessDate, resourceType, resourceId }`.

### 5.3 Use Cases

- **`CreateShiftPlan` / `UpdateShiftPlan`:**
  - Validates `shiftTemplateId`, all `duId`s, `userId`s, and optional
    `terminalId`s belong to the organization/station and are active.
  - Validates at least 1 assignment per plan, unique `duId`s, and unique
    non-null `terminalId`s (and that a DU-linked terminal is only paired with
    its own DU).
  - Rejects edits to `OPENED` plans (`invariantViolation`).
  - Saves plan + assignments in one transaction, emits outbox event, and
    returns the saved plan plus any overlap `warnings`.
- **`UpdateShiftPlanStatus` (Skip / Restore):**
  - Toggles `PLANNED ↔ SKIPPED`; rejects if `status === 'OPENED'`.
- **`ArchiveShiftPlan`:**
  - Sets `archived_at = now()`; rejects if `status === 'OPENED'`.
- **`CopyShiftPlans`:**
  - Input: `{ stationId, mode: 'day' | 'week', sourceStartDate, targetStartDate }`.
  - For `day`, maps `[sourceStartDate]` → `[targetStartDate]`.
  - For `week`, maps 7 consecutive dates starting at `sourceStartDate` to 7
    consecutive dates starting at `targetStartDate` (using `shiftBusinessDate`).
  - **Skip-existing policy:** For each non-archived, non-`SKIPPED` source plan:
    - If an active plan already exists at `(stationId, targetDate, shiftTemplateId)`,
      leave it untouched and increment `skippedCount`.
    - Otherwise clone the plan (`status = 'PLANNED'`, `openedShiftId = null`)
      and its assignments whose DU, Attendant, and optional Terminal are still
      active (if an optional terminal is inactive, drop the terminal link; if
      no valid DU/Attendant assignments remain, skip and record a notice).
  - Emits `SHIFT_PLANS_COPIED` and returns `{ copiedCount, skippedCount, createdPlans, warnings }`.
- **`OpenShift` integration (`open-shift.ts`):**
  - Accept optional `planId?: string`.
  - When provided, verify the plan belongs to `(orgId, stationId)`, is not
    archived, and has `status === 'PLANNED'` (else `conflictError`), then call
    `shiftPlans.markOpened(planId, shift.id, ctx.userId)` inside the same
    transaction.
- **`CancelShift` integration (`cancel-shift.ts`):**
  - Inside the cancel transaction, call
    `shiftPlans.reopenFromCancelledShift(shift.id, ctx.userId)` so a cancelled
    zero-state Shift restores its originating plan to `PLANNED`.

---

## 6. API Contracts (`apps/api`)

Mount under `/api/shifts` (in `apps/api/src/routes/shifts.ts` or a dedicated
`shift-plans.ts` sub-router mounted on `shiftsRouter`):

| Method & Path                         | Permission                  | Restricted Access | Behavior                                                                                                                                                 |
| ------------------------------------- | --------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /shifts/plans?stationId&from&to` | `pages.shifts`              | Allowed (read)    | Lists non-archived plans in `[from, to]` with hydrated template/DU/Attendant/Terminal labels and `warnings`. Max range 31 days.                          |
| `GET /shifts/plans/up-next?stationId` | `pages.shifts`              | Allowed (read)    | Lists `PLANNED` plans for the station's current Business Day (and next Business Day if none remain today), ordered by `businessDate ASC, startTime ASC`. |
| `POST /shifts/plans`                  | `shifts.plan`               | Blocked           | Creates a plan + assignments (honours `Idempotency-Key`).                                                                                                |
| `PATCH /shifts/plans/:planId`         | `shifts.plan`               | Blocked           | Updates assignments/notes or toggles `status` (`PLANNED` / `SKIPPED`).                                                                                   |
| `DELETE /shifts/plans/:planId`        | `shifts.plan`               | Blocked           | Soft-archives a non-`OPENED` plan.                                                                                                                       |
| `POST /shifts/plans/copy`             | `shifts.plan`               | Blocked           | Copies day or week with skip-existing semantics (honours `Idempotency-Key`).                                                                             |
| `GET /shifts/my-upcoming-plans`       | Authenticated (self-scoped) | Allowed (read)    | Returns next 7 Business Days of `PLANNED` assignments for `ctx.userId` across their assigned stations. Zero financial or other-staff fields.             |

`POST /shifts/open` accepts optional `planId?: string` in its request body.

---

## 7. Frontend UI (`packages/ui`)

Follows `DESIGN.md` and `pump-ds` (compact density, List → Drawer → Edit, no
modals).

### 7.1 Shifts Page Tab (`ShiftsManagement.tsx`)

- Add a **`Planning`** tab alongside `Live shift`, `Business days`, and
  `History` (visible when `can(principal, 'pages.shifts')`).
- All write buttons (`+ Plan shift`, edit, copy, skip, delete) are shown only
  when `can(principal, 'shifts.plan')`; Staff/Accountant get a clean read-only
  roster view.

### 7.2 `ShiftPlanningTab.tsx`

- **Header controls:**
  - View switch: **Day** | **Week**
  - Date / week navigator (`←`, date label, `Today`, `→`)
  - Copy action (`shifts.plan` only): **Copy from yesterday** (Day view) or
    **Copy from last week** (Week view). Shows a toast with exact counts
    (e.g. _"Copied 5 shifts · 2 existing slots kept"_).
  - Primary button (`shifts.plan` only): **`+ Plan shift`**
- **Day view (24h Horizontal Dispenser Gantt + Attendant hours strip — validated in `prototype/shift-planning-ui` Variant D):**
  - Rows = active Dispensers at the Station across a proportional 24h time axis
    (`06:00 → 06:00`, anchored to `business_day_starts_at` with 4-hour guide lines).
  - Each shift bar spans its template window and displays the Attendant name,
    template name + time window, assigned POS terminal labels, and status dot
    (or amber conflict warning icon if overlapping).
  - Clicking a bar opens `ShiftPlanDrawer` for that plan.
  - Below the tracks, a compact **Attendant hours** strip summarizes each
    Attendant's scheduled hours and shift count for the day (highlighting
    conflicted Attendants in amber).
- **Week view (7-column 24h Vertical Time Grid — validated in `prototype/shift-planning-ui` Variant D):**
  - Left `06:00 → 06:00` 24h time-axis gutter with 4-hour horizontal guide lines
    across 7 Business Date columns.
  - Shift blocks are positioned and sized proportionally to their window;
    overlapping staggered rotations (e.g. 8h vs. 12h tracks) automatically split
    into side-by-side lanes within the day column, while non-overlapping shifts
    span full column width so gaps in 24h coverage are immediately visible.
  - Clicking a day column header jumps directly into the 24h Day view for that
    date; clicking a block opens `ShiftPlanDrawer`; clicking `+` starts a new
    plan for that date.
- **`ShiftPlanDrawer.tsx`:**
  - Right-hand `Drawer` using `FormShell`: Shift Template selector, Business
    Date, per-Dispenser Attendant selector + multi-select `ToggleChip` POS
    terminal picker (supporting multiple POS terminals per DU, disabling
    terminals already claimed by another DU in the same plan) + shift-wide
    shared terminals section (`du_id IS NULL`), optional Notes, live inline
    conflict warning banner, and `Skip` / `Delete` actions for non-`OPENED` plans.

### 7.3 1-Click Bridge on the Live Shifts Tab

- On the Live Shifts tab (`ShiftsManagement.tsx` / `IdleShiftView.tsx`), when
  `useUpNextShiftPlans` returns at least one `PLANNED` plan for today:
  - Render a compact **"Up next from plan"** strip showing each upcoming plan
    (e.g. `Morning 8h (06:00–14:00) · DU1, DU2 · Ravi, Kiran`) with an
    **`Open shift`** button (gated by `shifts.open`) and a `Skip` action
    (gated by `shifts.plan`).
  - Stations with no plans see nothing — zero visual clutter.
- Clicking **`Open shift`** opens `OpenShiftForm` pre-filled with:
  - `planId`
  - `shiftTemplateId`
  - Planned Dispensers and Attendants (if a planned DU, Attendant, or Terminal
    is currently busy in another open Shift, `OpenShiftForm`'s Phase 1
    `busyResources` handling flags it clearly so the Manager can adjust before
    opening)
  - Planned default Payment Terminals
  - Opening floats left for the Manager to confirm/enter.

### 7.4 Caching (`pump-data-caching`)

- `useShiftPlans`, `useUpNextShiftPlans`, and `useMyUpcomingPlans` use
  `TIER.operational` (15s `staleTime`, not persisted — no `CACHE_BUSTER` bump).
- Plan mutations invalidate `queryKeys.shiftPlans` and
  `queryKeys.upNextShiftPlans`.
- `OpenShift` and `CancelShift` invalidate shift plans as part of
  `useInvalidateOperational`.

---

## 8. Mobile Attendant Card (`apps/mobile`)

- On `apps/mobile/src/screens/HomeScreen.tsx`, for Attendants (and Staff with
  planned duties), fetch `GET /shifts/my-upcoming-plans` (`TIER.operational`).
- When at least one upcoming planned Shift exists, render a compact read-only
  **"Your upcoming shifts"** card listing the next 3–5 planned duties (date,
  template name + time window, Dispenser codes, and station name if
  multi-station).
- When no plans exist, hide the card completely.

---

## 9. Rollout & Testing Plan

### PR 1 — Schema Only (ADR 0012)

- Add `shift_plans`, `shift_plan_assignments`, and `shift_plan_terminal_links`
  to `packages/db/src/schema.ts`, generate Drizzle migration + custom tenant
  RLS migration, sync to `supabase/migrations`, verify
  `npm run db:check -w @pump/db`.

### PR 2 — Permissions, Core Use Cases & API

- Add `shifts.plan` permission to `@pump/shared`.
- Implement `detectShiftPlanConflicts` in `@pump/shared`.
- Implement `ShiftPlanRepository`, plan CRUD + `CopyShiftPlans`, and
  `OpenShift`/`CancelShift` plan linkage in `@pump/core`.
- Expose `/shifts/plans*` and `/shifts/my-upcoming-plans` in `apps/api` with
  `writePolicyGuard` coverage.
- Integration tests against real Postgres with RLS verifying:
  1. Plan CRUD, soft-archive slot reuse, and `OPENED` immutability.
  2. Conflict warnings across overlapping same-day and overnight templates for
     shared DU, Attendant, and Terminal.
  3. `CopyShiftPlans` (day and week) skipping existing slots without
     overwriting and reporting exact counts.
  4. Opening a Shift with `planId` marks the plan `OPENED` and sets
     `opened_shift_id`; cancelling that Shift restores it to `PLANNED`.
  5. Permission enforcement (`shifts.plan` required for writes; `pages.shifts`
     sufficient for reads; `my-upcoming-plans` strictly self-scoped).

### PR 3 — Desktop/Console Shift Planning Tab & 1-Click Open Bridge

- Build `ShiftPlanningTab` (Day + Week views), `ShiftPlanDrawer`, copy-forward
  controls, and conflict badges.
- Add "Up next from plan" strip on Shifts tab and `OpenShiftForm` pre-fill.
- Component tests verifying zero clutter when no plans exist, read-only mode
  without `shifts.plan`, conflict badge rendering, and 1-click pre-fill into
  `OpenShiftForm`.

### PR 4 — Mobile Attendant Upcoming Shifts Card

- Add "Your upcoming shifts" card to `apps/mobile/src/screens/HomeScreen.tsx`
  with DOM tests for empty (hidden) and populated states.
