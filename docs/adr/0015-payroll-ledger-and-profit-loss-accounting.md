# Payroll ledger postings, P&L recognition, and shortage recovery

Status: accepted (2026-12-24). Extends ADR 0005 (office money anchoring).

Payroll spans three different moments in time: mid-month Staff Advances, the end of a pay period when wages are earned, and the later Entry Dates when net salaries and statutory remittances (ESI, EPF, PT) are actually disbursed across cash and bank accounts. Treating every cash payout as an immediate Expense double-counts advances or drops them from Profit & Loss, while posting net pay alone omits advances, statutory remittances, and recovered forecourt shortages.

We decided to separate **cash movement** from **P&L cost recognition**:

1. **Daily Cash Book stays strictly cash-basis by Entry Date.** Every real money movement posts a `ledger_entries` row against its Funding Account (`CASH_IN_HAND`, `PETTY_CASH`, `BANK`, `OWNER`) on the station-timezone calendar date it occurs, using dedicated source types: `STAFF_ADVANCE` (outflow when issued; inflow on direct cash/bank repayment), `SALARY_PAYMENT` (outflow for each Salary Payout batch or individual payment), and `STATUTORY_REMITTANCE` (outflow when ESI/EPF/PT is remitted).
2. **Staff Advances are balance-tracked receivables, not P&L Expenses.** Issuing an advance reduces cash/bank in the Daily Cash Book without hitting P&L. An open advance clears through Pay Run recovery (full or partial with carry-forward), direct Cash/Bank Repayment, or an explicit Owner/Manager Write-off (which posts an Expense so the uncollectible amount hits P&L on the write-off Entry Date).
3. **Finalized Pay Runs recognize Payroll Cost in P&L on `period_end`.** Each Pay Run is anchored to a Station, a `pay_cycle` (`MONTHLY`, `WEEKLY`, `BIWEEKLY`, `CUSTOM`), and `period_start` → `period_end`. Finalizing a Pay Run creates an immutable snapshot (`PAYROLL_FINALIZED`), locks recovered advances and shortages, and recognizes Indirect payroll expense in P&L on `period_end`:
