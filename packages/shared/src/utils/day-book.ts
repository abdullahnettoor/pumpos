import type { DayBookEntry, DayBookKpis } from '../types/day-book-report.js';

const sum = (entries: readonly DayBookEntry[], type: string, column: 'debit' | 'credit') =>
  entries
    .filter((entry) => entry.type === type)
    .reduce((total, entry) => total + (entry[column] ?? 0), 0);

export function calculateDayBookKpis(entries: readonly DayBookEntry[]): DayBookKpis {
  const sale = sum(entries, 'Sale', 'debit') + sum(entries, 'Credit sale', 'debit');
  const collectionsIncome = sum(entries, 'Collection', 'debit') + sum(entries, 'Income', 'debit');
  const purchases = sum(entries, 'Purchase', 'credit');
  const expensesSupplierPayments =
    sum(entries, 'Expense', 'credit') + sum(entries, 'Supplier payment', 'credit');
  return {
    sales: Math.round(sale * 100) / 100,
    collectionsIncome: Math.round(collectionsIncome * 100) / 100,
    purchases: Math.round(purchases * 100) / 100,
    expensesSupplierPayments: Math.round(expensesSupplierPayments * 100) / 100,
  };
}
