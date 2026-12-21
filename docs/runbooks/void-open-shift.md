# Void an abandoned open shift

Use this runbook when a station opened a shift by mistake — most commonly right
after onboarding — never recorded any operational activity on it, and needs to
start fresh with new opening nozzle readings.

PumpOS does not currently expose a UI/API action to void or cancel an open
shift. Closing the shift in the UI will **not** let the station enter fresh
opening readings for the next shift, because `OpenShift` seeds each nozzle's
opening reading from the latest `nozzle_readings.closing_reading` and
`OpenShiftForm` only shows the initial-readings inputs when the station has no
prior shift.

---

## When to use (and when NOT to use) this

| What's on the open shift                                                                                                   | Safe to void?                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **No activity at all**                                                                                                     | **Yes.** Run Step 2 as-is.                                                                                                                        |
| **Partial handovers only** (`attendant_handovers` / `handover_terminal_entries` > 0, all other `shift:*` counts = `0`)     | **Yes.** Handovers do not post to ledger, stock, or sales until shift close. Set `v_allow_delete_handovers := true` in Step 2.                    |
| **Any `sales`, `customer_transactions`, `ledger_entries`, `stock_movements`, `stock_variances`, or `shift_summaries` > 0** | **No.** Real financial, customer, or stock records exist. Close the shift properly in the UI, or review and reverse those records manually first. |
| **Shift status is `CLOSED` or `LOCKED`**                                                                                   | **No.** Never delete a closed or locked shift.                                                                                                    |

The cleanup script enforces these guards and will abort if violated.

---

## Step 1 — Pre-flight check (read-only)

Run in the **Supabase SQL Editor**. If you do not have the shift UUID yet, find
open shifts for the station first:

```sql
SELECT s.id AS shift_id, s.station_id, st.name AS station_name,
       bd.business_date, s.status, s.opened_at
FROM shifts s
JOIN stations st ON st.id = s.station_id
JOIN business_days bd ON bd.id = s.business_day_id
WHERE s.status = 'OPEN'
ORDER BY s.opened_at DESC;
```

Then replace the UUID in `params` and run the pre-flight check:

```sql
WITH params AS (
  SELECT '00000000-0000-0000-0000-000000000000'::uuid AS shift_id
),
target AS (
  SELECT s.id AS shift_id, s.business_day_id, s.station_id, s.status, s.opened_at
  FROM shifts s
  JOIN params p ON p.shift_id = s.id
)
SELECT 'SHIFT' AS scope, status AS detail, 1::bigint AS row_count FROM target
UNION ALL SELECT 'shift:sales',                     NULL, (SELECT count(*) FROM sales                     WHERE shift_id = (SELECT shift_id FROM target))
UNION ALL SELECT 'shift:attendant_handovers',       NULL, (SELECT count(*) FROM attendant_handovers       WHERE shift_id = (SELECT shift_id FROM target))
UNION ALL SELECT 'shift:handover_terminal_entries', NULL, (SELECT count(*) FROM handover_terminal_entries WHERE shift_id = (SELECT shift_id FROM target))
UNION ALL SELECT 'shift:customer_transactions',     NULL, (SELECT count(*) FROM customer_transactions     WHERE shift_id = (SELECT shift_id FROM target))
UNION ALL SELECT 'shift:ledger_entries',            NULL, (SELECT count(*) FROM ledger_entries            WHERE shift_id = (SELECT shift_id FROM target))
UNION ALL SELECT 'shift:stock_movements',           NULL, (SELECT count(*) FROM stock_movements           WHERE shift_id = (SELECT shift_id FROM target))
UNION ALL SELECT 'shift:stock_variances',           NULL, (SELECT count(*) FROM stock_variances           WHERE shift_id = (SELECT shift_id FROM target))
UNION ALL SELECT 'shift:shift_summaries',           NULL, (SELECT count(*) FROM shift_summaries           WHERE shift_id = (SELECT shift_id FROM target))
UNION ALL SELECT 'day:other_shifts',                NULL, (SELECT count(*) FROM shifts                    WHERE business_day_id = (SELECT business_day_id FROM target) AND id <> (SELECT shift_id FROM target))
UNION ALL SELECT 'day:purchases',                   NULL, (SELECT count(*) FROM purchases                 WHERE business_day_id = (SELECT business_day_id FROM target))
UNION ALL SELECT 'day:decantations',                NULL, (SELECT count(*) FROM decantations              WHERE business_day_id = (SELECT business_day_id FROM target))
UNION ALL SELECT 'day:stock_movements',             NULL, (SELECT count(*) FROM stock_movements           WHERE business_day_id = (SELECT business_day_id FROM target))
UNION ALL SELECT 'day:stock_variances',             NULL, (SELECT count(*) FROM stock_variances           WHERE business_day_id = (SELECT business_day_id FROM target))
UNION ALL SELECT 'day:sales',                       NULL, (SELECT count(*) FROM sales                     WHERE business_day_id = (SELECT business_day_id FROM target))
UNION ALL SELECT 'day:ledger_entries',              NULL, (SELECT count(*) FROM ledger_entries            WHERE business_day_id = (SELECT business_day_id FROM target))
UNION ALL SELECT 'day:customer_transactions',       NULL, (SELECT count(*) FROM customer_transactions     WHERE business_day_id = (SELECT business_day_id FROM target));
```

Verify:

- `SHIFT` shows `status = OPEN`.
- Every posted `shift:*` row (`sales`, `customer_transactions`, `ledger_entries`,
  `stock_movements`, `stock_variances`, `shift_summaries`) has `row_count = 0`.
- If `shift:attendant_handovers` or `shift:handover_terminal_entries` is
  non-zero and you intentionally want to discard those partial handovers, set
  `v_allow_delete_handovers := true` in Step 2.
- Note any non-zero `day:*` rows (for example, onboarding opening
  `stock_movements`). The cleanup script will **preserve** the `business_days`
  row if anything else references it.

---

## Step 2 — Delete the abandoned shift (atomic)

Paste the same UUID into `v_shift_id` (and flip `v_allow_delete_handovers` to
`true` only if Step 1 showed partial handovers you intend to discard) and run
in the **Supabase SQL Editor**:

```sql
DO $$
DECLARE
  v_shift_id               uuid    := '00000000-0000-0000-0000-000000000000';
  v_allow_delete_handovers boolean := false;
  v_business_day_id        uuid;
  v_status                 text;
  v_day_status             text;
  v_posted_refs            bigint;
  v_handover_refs          bigint;
  v_day_refs               bigint;
BEGIN
  SELECT business_day_id, status
    INTO v_business_day_id, v_status
  FROM shifts
  WHERE id = v_shift_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shift % not found', v_shift_id;
  END IF;

  IF v_status <> 'OPEN' THEN
    RAISE EXCEPTION 'Shift % has status %, expected OPEN', v_shift_id, v_status;
  END IF;

  -- Hard guard: abort if any posted financial/inventory/customer records exist
  SELECT
      (SELECT count(*) FROM sales                 WHERE shift_id = v_shift_id)
    + (SELECT count(*) FROM customer_transactions WHERE shift_id = v_shift_id)
    + (SELECT count(*) FROM ledger_entries        WHERE shift_id = v_shift_id)
    + (SELECT count(*) FROM stock_movements       WHERE shift_id = v_shift_id)
    + (SELECT count(*) FROM stock_variances       WHERE shift_id = v_shift_id)
    + (SELECT count(*) FROM shift_summaries       WHERE shift_id = v_shift_id)
  INTO v_posted_refs;

  IF v_posted_refs > 0 THEN
    RAISE EXCEPTION 'Aborting: shift % has % posted operational rows attached', v_shift_id, v_posted_refs;
  END IF;

  -- Opt-in guard: abort on partial handovers unless explicitly allowed
  SELECT
      (SELECT count(*) FROM attendant_handovers       WHERE shift_id = v_shift_id)
    + (SELECT count(*) FROM handover_terminal_entries WHERE shift_id = v_shift_id)
  INTO v_handover_refs;

  IF v_handover_refs > 0 AND NOT v_allow_delete_handovers THEN
    RAISE EXCEPTION 'Aborting: shift % has % handover rows (set v_allow_delete_handovers := true to discard them)',
      v_shift_id, v_handover_refs;
  END IF;

  -- Remove partial handovers + their events (when opted in)
  IF v_handover_refs > 0 THEN
    DELETE FROM events
    WHERE aggregate_type = 'AttendantHandover'
      AND aggregate_id IN (SELECT id FROM attendant_handovers WHERE shift_id = v_shift_id);
    DELETE FROM handover_terminal_entries WHERE shift_id = v_shift_id;
    DELETE FROM attendant_handovers       WHERE shift_id = v_shift_id;
  END IF;

  -- Remove shift setup rows + shift + its events
  DELETE FROM nozzle_readings         WHERE shift_id = v_shift_id;
  DELETE FROM shift_staff_assignments WHERE shift_id = v_shift_id;
  DELETE FROM shift_terminal_links    WHERE shift_id = v_shift_id;
  DELETE FROM events                  WHERE aggregate_type = 'Shift' AND aggregate_id = v_shift_id;
  DELETE FROM shifts                  WHERE id = v_shift_id;

  -- Lock the business day before checking whether it is orphaned and still OPEN
  SELECT status
    INTO v_day_status
  FROM business_days
  WHERE id = v_business_day_id
  FOR UPDATE;

  SELECT
      (SELECT count(*) FROM shifts                WHERE business_day_id = v_business_day_id)
    + (SELECT count(*) FROM sales                 WHERE business_day_id = v_business_day_id)
    + (SELECT count(*) FROM purchases             WHERE business_day_id = v_business_day_id)
    + (SELECT count(*) FROM decantations          WHERE business_day_id = v_business_day_id)
    + (SELECT count(*) FROM stock_movements       WHERE business_day_id = v_business_day_id)
    + (SELECT count(*) FROM stock_variances       WHERE business_day_id = v_business_day_id)
    + (SELECT count(*) FROM ledger_entries        WHERE business_day_id = v_business_day_id)
    + (SELECT count(*) FROM customer_transactions WHERE business_day_id = v_business_day_id)
    + (SELECT count(*) FROM events                WHERE business_day_id = v_business_day_id
                                                    AND NOT (aggregate_type = 'BusinessDay'
                                                             AND aggregate_id = v_business_day_id))
  INTO v_day_refs;

  IF v_day_refs = 0 AND v_day_status = 'OPEN' THEN
    DELETE FROM events        WHERE aggregate_type = 'BusinessDay' AND aggregate_id = v_business_day_id;
    DELETE FROM business_days WHERE id = v_business_day_id;
    RAISE NOTICE 'Deleted shift % (handover rows removed: %) and orphaned business_day %',
      v_shift_id, v_handover_refs, v_business_day_id;
  ELSE
    RAISE NOTICE 'Deleted shift % (handover rows removed: %; kept business_day % with status % and % remaining refs)',
      v_shift_id, v_handover_refs, v_business_day_id, v_day_status, v_day_refs;
  END IF;
END $$;
```

---

## Step 3 — Post-cleanup

1. Have the customer hard-refresh (or reopen) the desktop/web app so cached
   shift status clears.
2. When they open today's shift:
   - If the station now has **no prior shifts**, the Open Shift form treats it
     as the **First operational shift** and prompts for fresh opening nozzle
     readings.
   - If the station had **earlier closed shifts**, the Open Shift form will
     carry forward the last closed shift's closing readings as usual.
3. If the old `business_days` row was preserved (e.g. because onboarding
   `stock_movements` referenced it), it does not block today's business day or
   shifts. The customer can close that old day from the UI whenever they want.
