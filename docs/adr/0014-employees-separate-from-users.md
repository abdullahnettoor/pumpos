# Employees are a separate station-scoped entity with an optional link to a User

Status: accepted (2026-12-24).

PumpOS already supports record-only team members on `users` (`auth_user_id IS NULL`), and 18 operational foreign keys (`shift_staff_assignments`, `attendant_handovers`, `sales.attendant_id`, `handover_expenses`, `customer_transactions.attendant_id`) reference `users.id`. However, fuel stations also employ people who never touch shifts or the app (cooks, housekeeping, security guards, tanker drivers) and need station-scoped HR, payout, and compliance records.

We decided to model **Employee** (`employees`) as a dedicated, Station-scoped entity with an optional 1:1 link to `users.id` (`user_id`, nullable unique). Importing a person from Team creates a linked Employee pre-filled from `users` and keeps `full_name` and `phone` synchronized while linked. Non-operational workers exist cleanly as unlinked Employees (`user_id IS NULL`) without appearing in Team management or Shift Dispenser Unit pickers. **Designation** and **Payroll Group** live on `employees` as Organization-canonicalized free-text fields (matching the Product Category pattern) with seeded Indian fuel-station defaults, fully decoupled from a user's app **Role**.

## Considered options

- **Extend `users` with HR and payroll columns.** Rejected: forces cooks, cleaners, and drivers into `users` and Shift pickers, conflicts with `users`'s many-to-many `user_station_assignments` (payroll is Station-scoped), and tangles HR exit dates with login deactivation.
- **One-time unlinked copy when importing from Team.** Rejected: severs the identity link needed to prefill Shift counts / Scheduled Shift Window hours and to surface unrecovered Attendant Handover shortages during Payroll.
- **Re-anchor Shifts and Handovers to `employees.id` in v1.** Rejected for now: high migration surface across 18 foreign keys and mobile/desktop Handover flows when record-only `users` already handle non-app Attendants. The 1:1 link preserves a clean path if needed later.

## Consequences

- Each Employee belongs to one primary `station_id` within an `organization_id` in v1. Queried fields (`station_id`, `user_id`, `employee_code`, `full_name`, `phone`, `designation`, `payroll_group`, `payment_mode`, `status`, join/exit dates) use explicit columns; rare payout and compliance metadata (bank/UPI details, UAN, ESIC IP, PAN, PMSBY/PMJJBY status, notes) fold into structured JSONB.
- Employee HR status is independent of `User` login status; deactivating an Employee does not silently revoke app access (the UI offers an explicit opt-in checkbox when linked).
- Shift and Handover assignments stay on `users.id`. For linked Employees, Payroll reads closed Shifts (Scheduled Shift Window hours from `shift_templates`, never `opened_at`/`closed_at` audit timestamps) as editable prefills and reads unrecovered Handover cash variances as suggested deductions.
- Employees & Payroll sits in its own Desktop/Web sidebar section outside Owner-only `Organization → Team`, with its own delegable Permissions (Managers and Accountants can view and prepare payroll; Owners and Managers finalize and disburse).
- The Employees directory is included in `CORE`; Advances and Payroll are gated under a `PRO` Product Capability (`employees.payroll`). Under Restricted Access, new Employee and Payroll mutations are blocked while historical records and payslips remain readable.
