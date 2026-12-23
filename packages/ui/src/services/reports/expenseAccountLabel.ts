import type { ExpenseReportEntry } from '@pump/shared';

export function expenseAccountLabel(entry: ExpenseReportEntry) {
  return entry.mode === 'STOCK_OWN_USE' ? 'Own use (non-cash)' : entry.account;
}
