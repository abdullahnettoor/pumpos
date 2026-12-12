/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { IncomeReport } from '@pump/shared';
import { renderWithProviders } from '../../test/renderWithProviders.js';
import { formatMoney } from '../../utils/format.js';
import { __setFeatureFlagOverridesForTests } from '../../utils/featureFlags.js';

const mocks = vi.hoisted(() => ({
  incomeReport: vi.fn(),
  incomeCategories: vi.fn(),
  fundingAccounts: vi.fn(),
}));

vi.mock('../../query/hooks.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useIncomeReport: mocks.incomeReport,
  useIncomeCategories: mocks.incomeCategories,
  useFundingAccounts: mocks.fundingAccounts,
}));

const { IncomeRegister } = await import('./IncomeRegister.js');

const H1 = '11111111-1111-4111-8111-111111111111';
const H2 = '22222222-2222-4222-8222-222222222222';
const A1 = '33333333-3333-4333-8333-333333333301';
const A2 = '44444444-4444-4444-8444-444444444401';

const E1 = {
  id: 'i1',
  date: '2026-12-01',
  headId: H1,
  head: 'Commission',
  type: 'DIRECT' as const,
  payer: 'IOCL',
  accountId: A1,
  account: 'Bank',
  taxable: 1000,
  gstRate: 18,
  gst: 180,
  amount: 1180,
};
const E2 = {
  ...E1,
  id: 'i2',
  date: '2026-12-02',
  payer: 'Pump',
  taxable: 500,
  gst: 90,
  amount: 590,
};
const E3 = {
  id: 'i3',
  date: '2026-12-03',
  headId: H2,
  head: 'Rent from ATM',
  type: 'INDIRECT' as const,
  payer: 'Fresh Mart',
  accountId: A2,
  account: 'Cash in Hand',
  taxable: 2000,
  gstRate: 18,
  gst: 360,
  amount: 2360,
};

const REPORT: IncomeReport = {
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
    {
      headId: H1,
      head: 'Commission',
      type: 'DIRECT',
      entries: [E1, E2],
      taxable: 1500,
      gst: 270,
      amount: 1770,
      gstRateSummary: 'GST 18%',
    },
    {
      headId: H2,
      head: 'Rent from ATM',
      type: 'INDIRECT',
      entries: [E3],
      taxable: 2000,
      gst: 360,
      amount: 2360,
      gstRateSummary: 'GST 18%',
    },
  ],
  byHead: [
    {
      headId: H1,
      head: 'Commission',
      type: 'DIRECT',
      entries: 2,
      taxable: 1500,
      gst: 270,
      amount: 1770,
      share: 42.85,
    },
    {
      headId: H2,
      head: 'Rent from ATM',
      type: 'INDIRECT',
      entries: 1,
      taxable: 2000,
      gst: 360,
      amount: 2360,
      share: 57.15,
    },
  ],
  byAccount: [
    { accountId: A1, account: 'Bank', entries: 1, amount: 1180, share: 28.57 },
    { accountId: A2, account: 'Cash in Hand', entries: 2, amount: 2950, share: 71.38 },
  ],
  totals: {
    direct: { taxable: 1500, gst: 270, amount: 1770 },
    indirect: { taxable: 2000, gst: 360, amount: 2360 },
    grand: { taxable: 3500, gst: 630, amount: 4130 },
    taxableAt18Gst: 3500,
    entries: 3,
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

function emptyTotals() {
  return {
    direct: { taxable: 0, gst: 0, amount: 0 },
    indirect: { taxable: 0, gst: 0, amount: 0 },
    grand: { taxable: 0, gst: 0, amount: 0 },
    taxableAt18Gst: 0,
    entries: 0,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-11T10:00:00.000Z'));
  __setFeatureFlagOverridesForTests('reports.wave6');
  mocks.incomeReport.mockReturnValue(queryResult());
  mocks.incomeCategories.mockReturnValue({
    data: [
      { id: H1, name: 'Commission', kind: 'DIRECT' },
      { id: H2, name: 'Rent from ATM', kind: 'INDIRECT' },
    ],
  });
  mocks.fundingAccounts.mockReturnValue({
    data: [
      { id: A1, name: 'Bank' },
      { id: A2, name: 'Cash in Hand' },
    ],
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  __setFeatureFlagOverridesForTests(undefined);
});

describe('IncomeRegister', () => {
  it('renders filters, per-head taxable, GST and total subtotals; Direct / Indirect / Grand totals; Funding Account totals; register entries', () => {
    renderWithProviders(<IncomeRegister selectedStation={{ id: 'st-1', name: 'Station' }} />);

    expect(screen.getByLabelText('Head')).toBeTruthy();
    expect(screen.getByLabelText('Type')).toBeTruthy();
    expect(screen.getByLabelText('Funding Account')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Report period/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export Income Report' })).toBeTruthy();

    expect(screen.getByText('GST collected')).toBeTruthy();
    expect(screen.getByText('Taxable at 18% GST')).toBeTruthy();
    expect(screen.getByText('Direct / Indirect totals')).toBeTruthy();
    expect(screen.getByText('Direct taxable')).toBeTruthy();
    expect(screen.getByText('Direct GST')).toBeTruthy();
    expect(screen.getByText('Indirect taxable')).toBeTruthy();
    expect(screen.getByText('Indirect GST')).toBeTruthy();
    expect(screen.getByText('Summary by head')).toBeTruthy();
    expect(screen.getByText('Commission · Direct')).toBeTruthy();
    expect(screen.getByText('Rent from ATM · Indirect')).toBeTruthy();
    expect(screen.getByText('IOCL')).toBeTruthy();
    expect(screen.getByText('Fresh Mart')).toBeTruthy();

    const register = screen.getByRole('table', { name: 'Income by head with subtotals' });
    const table = within(register);
    expect(screen.getByText('Direct income')).toBeTruthy();
    expect(screen.getByText('Indirect income')).toBeTruthy();
    expect(table.getByText('Grand total')).toBeTruthy();
    expect(table.getByText('Commission subtotal')).toBeTruthy();
    expect(table.getByText('Rent from ATM subtotal')).toBeTruthy();
    expect(table.getAllByText('Bank')).toHaveLength(2);
    expect(table.getByText('Cash in Hand')).toBeTruthy();
    expect(table.getByText(formatMoney(1500))).toBeTruthy();
    expect(table.getByText(formatMoney(270))).toBeTruthy();
    expect(table.getByText(formatMoney(1770))).toBeTruthy();
    expect(table.getAllByText(formatMoney(2000))).toHaveLength(2);
    expect(table.getByText(formatMoney(4130))).toBeTruthy();

    const summaryByHead = screen.getByText('Summary by head').closest('section');
    expect(summaryByHead).not.toBeNull();
    expect(within(summaryByHead!).getByText(String(REPORT.totals.entries))).toBeTruthy();
    const summaryByAccount = screen.getByText('By Funding Account').closest('section');
    expect(summaryByAccount).not.toBeNull();
    expect(within(summaryByAccount!).getByText(String(REPORT.totals.entries))).toBeTruthy();
  });

  it('passes head, type, Funding Account, period, and station filters into the shared query hook', () => {
    renderWithProviders(<IncomeRegister selectedStation={{ id: 'st-1' }} />);

    expect(mocks.incomeReport).toHaveBeenLastCalledWith(
      expect.objectContaining({
        stationId: 'st-1',
        headId: undefined,
        type: undefined,
        fundingAccountId: undefined,
      }),
    );

    fireEvent.change(screen.getByLabelText('Head'), { target: { value: H1 } });
    expect(mocks.incomeReport).toHaveBeenLastCalledWith(expect.objectContaining({ headId: H1 }));

    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'DIRECT' } });
    expect(mocks.incomeReport).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'DIRECT' }),
    );

    fireEvent.change(screen.getByLabelText('Funding Account'), { target: { value: A1 } });
    expect(mocks.incomeReport).toHaveBeenLastCalledWith(
      expect.objectContaining({ fundingAccountId: A1 }),
    );
  });

  it('renders empty only when query succeeded with no matching Income', () => {
    mocks.incomeReport.mockReturnValue(
      queryResult({
        data: {
          ...REPORT,
          entries: [],
          registerGroups: [],
          byHead: [],
          byAccount: [],
          totals: emptyTotals(),
        },
      }),
    );
    renderWithProviders(<IncomeRegister selectedStation={{ id: 'st-1' }} />);
    expect(screen.getByText('No income')).toBeTruthy();
    expect(screen.getByText('No income in this period matches the filters.')).toBeTruthy();
  });

  it('renders failed query with Retry, never an empty report', () => {
    mocks.incomeReport.mockReturnValue(
      queryResult({ data: undefined, isError: true, error: new Error('boom') }),
    );
    renderWithProviders(<IncomeRegister selectedStation={{ id: 'st-1' }} />);
    expect(screen.getByRole('alert').textContent).toContain("Couldn't load income report");
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(screen.queryByText('No income')).toBeNull();
  });

  it('renders nothing when reports.wave6 is off', () => {
    __setFeatureFlagOverridesForTests(undefined);
    renderWithProviders(<IncomeRegister selectedStation={{ id: 'st-1' }} />);
    expect(screen.queryByLabelText('Head')).toBeNull();
    expect(screen.queryByText('Income Report')).toBeNull();
    expect(mocks.incomeReport).not.toHaveBeenCalled();
  });

  it('renders nothing for users without reports.view when reports.wave6 is enabled', () => {
    renderWithProviders(<IncomeRegister selectedStation={{ id: 'st-1' }} canViewReports={false} />);
    expect(screen.queryByLabelText('Head')).toBeNull();
    expect(screen.queryByText('Income Report')).toBeNull();
    expect(mocks.incomeReport).not.toHaveBeenCalled();
  });
});
