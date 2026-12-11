/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import type { ExpenseReport } from '@pump/shared';
import { renderWithProviders } from '../../test/renderWithProviders.js';
import { formatMoney, formatPercent } from '../../utils/format.js';
import { __setFeatureFlagOverridesForTests } from '../../utils/featureFlags.js';

const mocks = vi.hoisted(() => ({
  expenseReport: vi.fn(),
  expenseCategories: vi.fn(),
  fundingAccounts: vi.fn(),
}));

vi.mock('../../query/hooks.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useExpenseReport: mocks.expenseReport,
  useExpenseCategories: mocks.expenseCategories,
  useFundingAccounts: mocks.fundingAccounts,
}));

vi.mock('../expenses/CategoryAnalytics.js', () => ({
  CategoryAnalytics: () => <div>Existing expense register</div>,
}));

const { ExpenseRegister } = await import('./ExpenseRegister.js');

const H1 = '11111111-1111-4111-8111-111111111111';
const H2 = '22222222-2222-4222-8222-222222222222';
const A1 = '33333333-3333-4333-8333-333333333301';
const A2 = '44444444-4444-4444-8444-444444444401';

const E1 = {
  id: 'e1',
  date: '2026-12-01',
  headId: H1,
  head: 'Generator Diesel',
  type: 'DIRECT' as const,
  payee: 'Fuel depot',
  accountId: A1,
  account: 'Cash in Hand',
  amount: 1200,
};
const E2 = { ...E1, id: 'e2', date: '2026-12-02', payee: 'Top-up', amount: 300 };
const E3 = {
  id: 'e3',
  date: '2026-12-03',
  headId: H2,
  head: 'Office Stationery',
  type: 'INDIRECT' as const,
  payee: 'Paper',
  accountId: A2,
  account: 'Bank',
  amount: 200,
};

const REPORT: ExpenseReport = {
  stationId: 'st-1',
  from: '2026-12-01',
  to: '2026-12-31',
  generatedAt: '2026-12-31T06:00:00.000Z',
  filters: {
    period: 'Dec 2026',
    head: 'All heads',
    type: 'All types',
    account: 'All Funding Accounts',
  },
  entries: [E1, E2, E3],
  registerGroups: [
    { headId: H1, head: 'Generator Diesel', type: 'DIRECT', entries: [E1, E2], subtotal: 1500 },
    { headId: H2, head: 'Office Stationery', type: 'INDIRECT', entries: [E3], subtotal: 200 },
  ],
  byHead: [
    {
      headId: H1,
      head: 'Generator Diesel',
      type: 'DIRECT',
      entries: 2,
      amount: 1500,
      share: 88.24,
    },
    {
      headId: H2,
      head: 'Office Stationery',
      type: 'INDIRECT',
      entries: 1,
      amount: 200,
      share: 11.76,
    },
  ],
  byAccount: [
    { accountId: A1, account: 'Cash in Hand', entries: 2, amount: 1500, share: 88.24 },
    { accountId: A2, account: 'Bank', entries: 1, amount: 200, share: 11.76 },
  ],
  totals: {
    direct: 1500,
    indirect: 200,
    grand: 1700,
    entries: 3,
    directShare: 88.24,
    indirectShare: 11.76,
  },
};

function queryResult(overrides: Record<string, unknown> = {}) {
  return {
    data: REPORT,
    isPending: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-11T10:00:00.000Z'));
  __setFeatureFlagOverridesForTests('reports.wave6');
  mocks.expenseReport.mockReturnValue(queryResult());
  mocks.expenseCategories.mockReturnValue({
    data: [
      { id: H1, name: 'Generator Diesel', kind: 'DIRECT' },
      { id: H2, name: 'Office Stationery', kind: 'INDIRECT' },
    ],
  });
  mocks.fundingAccounts.mockReturnValue({
    data: [
      { id: A1, name: 'Cash in Hand' },
      { id: A2, name: 'Bank' },
    ],
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  __setFeatureFlagOverridesForTests(undefined);
});

describe('ExpenseRegister', () => {
  it('renders filters, per-head subtotals, Direct / Indirect / Grand totals, Funding Account totals, and register entries', () => {
    renderWithProviders(<ExpenseRegister selectedStation={{ id: 'st-1', name: 'Station' }} />);

    expect(screen.getByLabelText('Head')).toBeTruthy();
    expect(screen.getByLabelText('Type')).toBeTruthy();
    expect(screen.getByLabelText('Funding account')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Report period/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export Expense Report' })).toBeTruthy();

    expect(screen.getAllByText('Direct expenses').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Indirect expenses').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Grand total').length).toBeGreaterThan(0);
    expect(screen.getByText('Direct share')).toBeTruthy();
    expect(screen.getAllByText(formatPercent(88.24)).length).toBeGreaterThan(0);
    expect(screen.getByText('Summary by head')).toBeTruthy();
    expect(screen.getAllByText(formatMoney(1500)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(formatMoney(200)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(formatMoney(1700)).length).toBeGreaterThan(0);
    expect(screen.getByText('Generator Diesel subtotal')).toBeTruthy();
    expect(screen.getByText('Office Stationery subtotal')).toBeTruthy();
    expect(screen.getByText('Generator Diesel · Direct')).toBeTruthy();
    expect(screen.getByText('Office Stationery · Indirect')).toBeTruthy();
    expect(screen.getAllByText('Cash in Hand').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Bank').length).toBeGreaterThan(0);
    expect(screen.getByText('Fuel depot')).toBeTruthy();
    expect(screen.getByText('Paper')).toBeTruthy();
  });

  it('passes head, type, Funding Account, period, and station filters into the shared query hook', () => {
    renderWithProviders(<ExpenseRegister selectedStation={{ id: 'st-1' }} />);

    expect(mocks.expenseReport).toHaveBeenLastCalledWith(
      expect.objectContaining({
        stationId: 'st-1',
        headId: undefined,
        type: undefined,
        fundingAccountId: undefined,
      }),
    );

    fireEvent.change(screen.getByLabelText('Head'), { target: { value: H1 } });
    expect(mocks.expenseReport).toHaveBeenLastCalledWith(expect.objectContaining({ headId: H1 }));

    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'DIRECT' } });
    expect(mocks.expenseReport).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'DIRECT' }),
    );

    fireEvent.change(screen.getByLabelText('Funding account'), { target: { value: A1 } });
    expect(mocks.expenseReport).toHaveBeenLastCalledWith(
      expect.objectContaining({ fundingAccountId: A1 }),
    );
  });

  it('renders empty only when query succeeded with no matching Expenses', () => {
    mocks.expenseReport.mockReturnValue(
      queryResult({
        data: {
          ...REPORT,
          entries: [],
          registerGroups: [],
          byHead: [],
          byAccount: [],
          totals: {
            direct: 0,
            indirect: 0,
            grand: 0,
            entries: 0,
            directShare: 0,
            indirectShare: 0,
          },
        },
      }),
    );
    renderWithProviders(<ExpenseRegister selectedStation={{ id: 'st-1' }} />);
    expect(screen.getByText('No expenses')).toBeTruthy();
    expect(screen.getByText('No Expenses in this period match the filters.')).toBeTruthy();
  });

  it('renders failed query with Retry, never an empty report', () => {
    mocks.expenseReport.mockReturnValue(
      queryResult({ data: undefined, isError: true, error: new Error('boom') }),
    );
    renderWithProviders(<ExpenseRegister selectedStation={{ id: 'st-1' }} />);
    expect(screen.getByRole('alert').textContent).toContain("Couldn't load expense report");
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(screen.queryByText('No expenses')).toBeNull();
  });

  it('keeps the existing Expense register unchanged until reports.wave6 is enabled', () => {
    __setFeatureFlagOverridesForTests(undefined);
    renderWithProviders(
      <ExpenseRegister selectedStation={{ id: 'st-1' }} canViewReports={false} />,
    );
    expect(screen.getByText('Existing expense register')).toBeTruthy();
    expect(screen.queryByLabelText('Head')).toBeNull();
    expect(mocks.expenseReport).not.toHaveBeenCalled();
  });

  it('renders nothing for users without reports.view when reports.wave6 is enabled', () => {
    renderWithProviders(
      <ExpenseRegister selectedStation={{ id: 'st-1' }} canViewReports={false} />,
    );
    expect(screen.queryByText('Existing expense register')).toBeNull();
    expect(screen.queryByLabelText('Head')).toBeNull();
    expect(screen.queryByText('Expense Report')).toBeNull();
    expect(mocks.expenseReport).not.toHaveBeenCalled();
  });
});
