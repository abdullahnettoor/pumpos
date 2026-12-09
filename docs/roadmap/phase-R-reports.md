# Phase R — Reports (A + B)

Build the 18 reports the team approved as PDF mock-ups (`docs/report-proposals/` on the `docs/report-proposal-pdfs` reference branch; PR #682, closed unmerged) into the
app, plus the seven small data additions ("group B") they depend on. The mock-ups are the spec for
columns, totals, filters and wording; this page fixes the order, the shared rules and what each
ticket must deliver. Status lives in the GitHub issues, not here.

## Definition of done (every report ticket)

1. **Read model in core.** A framework-free use-case under
   `packages/core/src/capabilities/reporting/<report>/` that composes the figures from snapshots,
   events and operational records (never UI maths). Unit-tested on fixtures.
2. **API.** One `GET /reports/<slug>` route in `apps/api/src/routes/reports.ts` (or the capability's
   router where one already owns the data), envelope + station scoping + RLS, `featureFlagGuard` for its wave, with a budget test
   like the existing `*-budget.test.ts`.
3. **Screen.** A Reports entry (`ReportsOverview.tsx`) behind its wave's Feature Flag (see _Branching & rollout_) using `PageLayout`, `ReportRangeBar` and the
   shared filter bar; `DataTable` for the grid; operational cache tier (15 s, not persisted).
4. **Export.** PDF from the approved template: copy the one template the report needs (`<name>Doc.tsx`
   plus the `shared.tsx`/`charts.tsx` pieces it uses) from `packages/ui/src/services/reports/proposals/`
   on the `docs/report-proposal-pdfs` branch into `services/reports/`, fix its lint and style-check
   findings there, and feed it live data. The template props already mirror the read model.
   Excel through the shared CSV export (R0). Print via `ExportMenu`.
5. **Anchoring.** Forecourt figures by `business_day_id`; office records by entry date (ADR
   0005/0007). Reports from sealed snapshots print open days as a _preview_.
6. **Access.** Role guard per `guards.ts`; read-only routes need no Restricted Access declaration,
   but any new mutating route (group B) declares one (`pump-access-gating`).
7. Columns marked `*` in the mock-up appear only once their group-B ticket has shipped; until then
   the report ships without them (never with fake values).

## Branching & rollout

- **Reference branch:** `docs/report-proposal-pdfs` holds the approved PDFs, their templates and
  this spec. Its PR (#682) is closed unmerged; the branch is **never deleted** (like `pr-assets`),
  because tickets and #725 link to it. Nothing merges from it wholesale.
- **Data tickets (B1–B8) and R0** merge straight to `dev`, one small PR each. Schema changes never
  sit on a long-lived branch (ADR 0012).
- **Report tickets (R01–R18)** also merge to `dev`, one PR each, but stay hidden until switched on.
  Each new Reports entry, and its API route, is behind its wave's **Feature Flag**.
- **Releasing a wave** means turning its flag on, as its own `dev → main` release
  (`RELEASING.md`). The flag commit contains nothing else.
- **Why a Feature Flag, not a Product Capability:** per `GLOSSARY.md` and ADR 0004, a Feature
  Flag is PumpOS's temporary rollout control. A Product Capability is customer-visible commercial
  packaging, granted per Organization. If a report later becomes a paid extra, it gets a
  Capability in `PRODUCT_ACCESS_REGISTRY` then (`pump-access-gating`). The rollout flag is removed
  once its wave is live.
- **The flag mechanism (added by R01, #735)**:
  - One typed registry in `@pump/shared`, with one flag per wave (`reports.wave1` …
    `reports.wave7`), all off by default.
  - **Server:** `featureFlagGuard('reports.waveN')` on each new report route. When the flag is off
    the route answers 404, as if it does not exist, so a hidden report cannot be called directly.
  - **Client:** `isFeatureEnabled('reports.waveN')` hides the Reports nav entry and the route. A
    bookmark to a hidden report goes to the Reports overview.
  - **Preview:** an environment override (a comma-separated list on the API and the web/desktop
    build) turns waves on in dev and preview environments without changing the code default.
- **Existing screens** that a report replaces or extends (cash book, ledgers, P&L) keep working
  unchanged until their wave's flag is on.

## Shared rules

- **Stock remark** (`autoStockRemark`, move to `@pump/shared`):
  `|var| < 0.005 → OK`; `limit = sales × tolerance% / 100` (0 when nothing sold);
  `var < −limit → Loss`; `var > limit → Excess`; else fuel loss → `Evaporation Loss`, otherwise `OK`.
  Expected = Opening + Receipts − Sales; Variance = Actual − Expected. Loss over tolerance is red.
- **Variance reasons** (fixed list): Evaporation, Leakage, Meter Error, Spillage, Entry Mistake.
- **Ageing buckets**: 0–30, 31–60, 61–90, 90+ days, FIFO settlement (replaces 0–7 / 8–30 / 30+ in
  the new reports; existing screens keep theirs until migrated).
- **Overdue**: `due = bill date + credit days`; overdue days = `max(0, asOf − due)`. Customer is
  _over limit_ when balance > `credit_limit` (red), _overdue_ when any bill is overdue (amber).
- **Advances** (supplier paid ahead) are shown as `Adv` and excluded from Total Payables.
- **Net position** = Total Debtors − Total Payables; _change from yesterday_ uses the previous
  day's snapshot (B7).
- **Excel export** = UTF-8 CSV with BOM (opens in Excel, no new dependency). A real `.xlsx` is a
  later ticket only if asked.
- **Charts on screen** reuse the hand-built SVG approach (`CategoryAnalytics`, `ProfitLossView`);
  the PDF charts live in `proposals/charts.tsx`. No chart library.

## Group-B additions

Each is a small schema PR to `dev` on its own (ADR 0012), with a migration via the `drizzle`
skill, settings UI and tests.

| Ticket | Addition                                | Change                                                                                                                                                                                                                        | Unlocks    |
| ------ | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| B1     | Product category + reorder level        | Categories stay per organization (spelling reused) with suggestions Engine oil, Coolant, Grease, AdBlue, Accessories; **Fuel** is reserved for tank fuels (MS, HSD, XP95…) and comes from `product_type`; new `reorder_level` | 01, 02, 03 |
| B2     | Per-product tolerance + variance reason | `products.variance_tolerance_pct` (default 0.5, replaces the global `STOCK_VARIANCE_TOLERANCE_PCT`); `stock_variances.reason` constrained to the fixed list (+ free-text note); remark derived, never stored                  | 03, 04     |
| B3     | Daily dip entry screen                  | One screen: every tank's closing dip for a business day in a grid, with expected, variance, remark and reason inline (writes the existing `POST /inventory/count`)                                                            | 03, 04     |
| B4     | Credit days                             | `customers.credit_days`, `suppliers.credit_days` (nullable int)                                                                                                                                                               | 09, 10, 18 |
| B5     | Daily debtors/payables snapshot         | `party_balance_snapshots (org, station, date, total_debtors, total_payables, per-party jsonb)` written at day close and backfilled lazily                                                                                     | 18         |
| B6     | Denomination count                      | Persist the note/coin count already entered at Handover and Shift close (`jsonb` on the handover drawer and shift close)                                                                                                      | 06         |
| B7     | Voucher numbers                         | `document_sequences` series `EXP`, `INC`, `SPY` on Expenses, Income, Supplier Payments                                                                                                                                        | 05, 11, 17 |
| B8     | Direct / Indirect flag                  | `kind` on `expense_categories` and `income_categories` (default Indirect)                                                                                                                                                     | 12, 13, 16 |

Already present (no ticket): customer credit limit (`customers.credit_limit`), tanker invoice vs
received quantity (`decantation_purchases`).

## Execution order

Waves follow the client's priority (feedback sections 1–3 first) and dependencies. Each report
ticket is one PR.

| Wave | Tickets                                                                        | Why                                                                                |
| ---- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| 0    | R0 report kit                                                                  | Filter bar, CSV export, screen chart, Reports nav sections — every report needs it |
| 1    | B1 → R01 Product-wise Sales                                                    | Feedback §1                                                                        |
| 2    | B2, B3 → R04 Tank Variation → R03 Stock Statement                              | Feedback §2 + app changes                                                          |
| 3    | B4, B5 → R09 Debtors → R10 Creditors → R18 Daily Debtors & Payables            | Feedback §3                                                                        |
| 4    | R07 Attendant variance → B6 → R06 Shift cash variance → R08 POS reconciliation | Cash control                                                                       |
| 5    | B7 → R05 Cash Book (closes #292) → R17 Day Book → R11 Ledger                   | Books                                                                              |
| 6    | B8 → R12 Expense → R13 Income → R16 Profit & Loss                              | P&L                                                                                |
| 7    | R02 Product-wise Purchases → R14 GSTR-1 → R15 GSTR-3B                          | Tax                                                                                |

## Starting points (from the code inventory)

| #     | Existing code to extend                                                                         |
| ----- | ----------------------------------------------------------------------------------------------- |
| 01    | `reporting/insights/get-insights-sales.ts`, `dssr/compose.ts`, `GET /transactions/sales`        |
| 02    | `GET /transactions/purchases`, `/purchases/:id/items`, `PurchaseGstPanel`                       |
| 03    | `/transactions/inventory/status                                                                 | movements`, `dssr/compose-stock-status`      |
| 04    | `/transactions/inventory/variances`, `insights/get-insights-stock-loss.ts`, `stock-variance.ts` |
| 05    | `GET /finance/cash-book` (one date), `DailyCashBook.tsx`, `cash-bank/cashBankPdf.ts`            |
| 06    | `shift-summaries`, `shift-close-cash.ts`, `ShiftSummaryView`                                    |
| 07    | `reporting/attendant-report/*`, `AttendantHandoverReportPanel` (mostly done)                    |
| 08    | `handover_terminal_entries`, `POST /finance/settlements` (no read model yet)                    |
| 09/10 | `reporting/receivables                                                                          | payables/*`, `reporting/age.ts`              |
| 11    | `UnifiedLedger.tsx`, `ledgerDoc.tsx` (add expense/income-head ledger)                           |
| 12/13 | `GET /transactions/expenses                                                                     | income`, `ExpenseRegister`, `IncomeGstPanel` |
| 14/15 | `sales/tax-register`, `income/gst-register`, `purchases/gst-register`                           |
| 16    | `reporting/profit-loss/compose.ts`, `ProfitLossView`                                            |
| 17    | DSR + `/finance/cash-book` + `/transactions/money-movements`                                    |
| 18    | receivables/payables read models + B5                                                           |
