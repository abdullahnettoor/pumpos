// @vitest-environment jsdom
import { describe, expect, it } from 'vite-plus/test';
import { renderHook } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useInvalidateOperational, queryKeys } from './hooks.js';

/**
 * Operational caches must not survive the write that moved them. A shift
 * closes, a handover is corrected, a sale is recorded — anything an operator
 * does next must read the new truth, not the pre-write snapshot.
 *
 * This asserts the keys an operational write invalidates. It is a list that
 * grows silently wrong: a new operational query added without a matching
 * invalidation shows same-session stale data, which in a package that reports
 * attendant variance is money-visible.
 */

function invalidatedKeysAfterOperationalWrite(): string[] {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidated: string[] = [];
  const original = client.invalidateQueries.bind(client);
  client.invalidateQueries = ((filters?: { queryKey?: readonly unknown[] }) => {
    const key = filters?.queryKey?.[0];
    if (typeof key === 'string') invalidated.push(key);
    return original(filters as never);
  }) as typeof client.invalidateQueries;

  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  const { result } = renderHook(() => useInvalidateOperational(), { wrapper });
  result.current('station-1');
  return invalidated;
}

describe('useInvalidateOperational', () => {
  it('refreshes the stations cache, which carries the tank levels (#520)', () => {
    expect(invalidatedKeysAfterOperationalWrite()).toContain(queryKeys.stations()[0]);
  });

  it('refreshes the Attendant Handover Report, which reads closed-shift handovers', () => {
    // Closing or correcting a shift changes this report; without the
    // invalidation an operator keeps seeing the pre-close variance.
    expect(invalidatedKeysAfterOperationalWrite()).toContain(
      queryKeys.attendantHandoverReport('station-1', '2026-03-01', '2026-03-31')[0],
    );
  });

  it('refreshes the Decantation Report', () => {
    expect(invalidatedKeysAfterOperationalWrite()).toContain(
      queryKeys.decantationReport('station-1', '2026-03-01', '2026-03-31')[0],
    );
  });

  it('refreshes the Product-wise Sales Report', () => {
    expect(invalidatedKeysAfterOperationalWrite()).toContain(
      queryKeys.productSalesReport('station-1', '2026-03-01', '2026-03-31')[0],
    );
  });

  it('refreshes both Office Expenses and the Expense Report after shift close', () => {
    const keys = invalidatedKeysAfterOperationalWrite();
    expect(keys).toContain(queryKeys.expenses()[0]);
    expect(keys).toContain(queryKeys.expenseReportPrefix()[0]);
  });

  it('refreshes the Income Report', () => {
    expect(invalidatedKeysAfterOperationalWrite()).toContain(queryKeys.incomeReportPrefix()[0]);
  });

  it('refreshes the Profit & Loss Report', () => {
    expect(invalidatedKeysAfterOperationalWrite()).toContain(queryKeys.profitLossReportPrefix()[0]);
  });

  it('refreshes the Stock Statement Report', () => {
    expect(invalidatedKeysAfterOperationalWrite()).toContain(
      queryKeys.stockStatementReport('station-1', '2026-03-01', '2026-03-31')[0],
    );
  });

  it('refreshes the shift, day and summary caches a write moves', () => {
    const keys = invalidatedKeysAfterOperationalWrite();
    for (const key of [
      'shift-status',
      'business-day-status',
      'shift-summaries',
      'dssr-preview',
      // The mobile Home's trend reads closed days' snapshots.
      'dssr-range',
      // Closing a Business Day (from the desktop Business Day tab too) moves the
      // end of every mobile Insights range.
      'insights-sales',
      // Receivables move with every credit sale and collection, like a customer's balance.
      'receivables',
      'customer-statement',
      // Payables move with every purchase and supplier payment, like a supplier's balance.
      'payables',
      'supplier-statement',
      // The Suppliers → Payments tab lists every Supplier Payment.
      'supplier-payments',
      // Insights part 2: closed-day Shift Summaries, Tank Dips, Credit Sales and
      // (by Entry Date) Collections all move with a write.
      'insights-attendant-variance',
      'insights-stock-loss',
      'insights-credit-health',
    ]) {
      expect(keys).toContain(key);
    }
  });

  it('refreshes Decantations, linkable Fuel Purchases and tank stock with a Decantation write', () => {
    const keys = invalidatedKeysAfterOperationalWrite();
    for (const key of ['decantations', 'linkable-purchases', 'purchases', 'inventory-status']) {
      expect(keys).toContain(key);
    }
  });

  it('refreshes GSTR-1 and GSTR-3B with in-scope sales, income and purchase writes', () => {
    const keys = invalidatedKeysAfterOperationalWrite();
    expect(keys).toContain(queryKeys.gstr1ReportPrefix()[0]);
    expect(keys).toContain(queryKeys.gstr3bReportPrefix()[0]);
    expect(queryKeys.gstr3bReport('station-1', '2026-12-01', '2026-12-31')).toEqual([
      queryKeys.gstr3bReportPrefix()[0],
      'station-1',
      '2026-12-01',
      '2026-12-31',
    ]);
  });

  it('refreshes range-based Insights sales queries under the insights-sales prefix', () => {
    const keys = invalidatedKeysAfterOperationalWrite();
    const rangeKey = queryKeys.insightsSalesRange('station-1', {
      from: '2026-10-01',
      to: '2026-10-30',
      compareFrom: '2026-09-01',
      compareTo: '2026-09-30',
    });
    expect(rangeKey[0]).toBe('insights-sales');
    expect(rangeKey[1]).toBe('range');
    expect(keys).toContain(rangeKey[0]);
  });

  it('refreshes range-based Insights margin and expenses queries (#834)', () => {
    const keys = invalidatedKeysAfterOperationalWrite();
    const filter = {
      from: '2026-10-01',
      to: '2026-10-30',
      compareFrom: '2026-09-01',
      compareTo: '2026-09-30',
    };
    const marginKey = queryKeys.insightsMarginRange('station-1', filter);
    const expensesKey = queryKeys.insightsExpensesRange('station-1', filter);
    expect(marginKey[0]).toBe('insights-margin');
    expect(marginKey[1]).toBe('range');
    expect(expensesKey[0]).toBe('insights-expenses');
    expect(expensesKey[1]).toBe('range');
    expect(keys).toContain(marginKey[0]);
    expect(keys).toContain(expensesKey[0]);
  });

  it('refreshes range-based Variance, Stock Loss and Credit Health Insights queries under existing prefixes', () => {
    const keys = invalidatedKeysAfterOperationalWrite();
    const filter = {
      from: '2026-10-01',
      to: '2026-10-30',
      compareFrom: '2026-09-01',
      compareTo: '2026-09-30',
    };

    const attendantKey = queryKeys.insightsAttendantVarianceRange('station-1', filter);
    expect(attendantKey[0]).toBe('insights-attendant-variance');
    expect(attendantKey[1]).toBe('range');
    expect(keys).toContain(attendantKey[0]);

    const stockLossKey = queryKeys.insightsStockLossRange('station-1', filter);
    expect(stockLossKey[0]).toBe('insights-stock-loss');
    expect(stockLossKey[1]).toBe('range');
    expect(keys).toContain(stockLossKey[0]);

    const creditHealthKey = queryKeys.insightsCreditHealthRange('station-1', filter);
    expect(creditHealthKey[0]).toBe('insights-credit-health');
    expect(creditHealthKey[1]).toBe('range');
    expect(keys).toContain(creditHealthKey[0]);
  });
});
