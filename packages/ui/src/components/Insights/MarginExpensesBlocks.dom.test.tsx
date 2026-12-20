// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { InsightsExpenses, InsightsMargin, InsightsSales, Station } from '@pump/shared';
import { CloudProductService, CloudShiftService } from '../../services/cloud.js';
import { resetEffectivePrincipal } from '../../access/effectivePrincipal.js';
import { ToastProvider } from '../primitives/ToastProvider.js';
import { TooltipProvider } from '../primitives/Tooltip.js';
import { InsightsPage } from './InsightsPage.js';
import { MarginBlock } from './MarginBlock.js';
import { ExpensesBlock } from './ExpensesBlock.js';

beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class ResizeObserver {
      private callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }
      observe(target: Element) {
        this.callback(
          [
            {
              target,
              contentRect: { width: 800, height: 280 } as DOMRectReadOnly,
            } as ResizeObserverEntry,
          ],
          this as unknown as globalThis.ResizeObserver,
        );
      }
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => 800);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => 800);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => 280);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => 280);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () =>
      ({
        width: 800,
        height: 280,
        top: 0,
        left: 0,
        right: 800,
        bottom: 280,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect,
  );
});

const STATION = {
  id: 'st-1',
  name: 'Highway Fuels',
  settings: { timezone: 'Asia/Kolkata', business_day_starts_at: '06:00' },
} as unknown as Station;

const SAMPLE_SALES: InsightsSales = {
  range: { from: '2026-10-01', to: '2026-10-30' },
  previousRange: { from: '2026-09-01', to: '2026-09-30' },
  closedDays: 28,
  previousClosedDays: 30,
  draftDays: 0,
  total: 4250000,
  previousTotal: 4000000,
  totalVolume: 42000,
  previousTotalVolume: 40000,
  volumeChangePct: 5.0,
  changePct: 6.3,
  average: 151786,
  previousAverage: 133333,
  best: { date: '2026-10-18', sales: 215000 },
  trend: [{ date: '2026-10-01', sales: 140000, volume: 1400, closed: true }],
  previousTrend: [{ date: '2026-09-01', sales: 130000, volume: 1320, closed: true }],
  productMix: [],
  otherUnitFuels: [],
  otherProducts: { total: 0, previousTotal: 0, changePct: null, top: null },
  shiftTemplates: [],
  productBreakdown: [],
  categoryBreakdown: [],
  dayOfWeek: [],
};

const SAMPLE_MARGIN: InsightsMargin = {
  range: { from: '2026-10-01', to: '2026-10-30' },
  previousRange: { from: '2026-09-01', to: '2026-09-30' },
  closedDays: 28,
  previousClosedDays: 30,
  draftDays: 0,
  totalRevenue: 4250000,
  totalCogs: 4046000,
  grossMargin: 204000,
  marginPct: 4.8,
  previousGrossMargin: 180000,
  previousMarginPct: 4.5,
  marginPctDelta: 0.3,
  marginChangePct: 13.3,
  trend: [
    {
      date: '2026-10-01',
      revenue: 140000,
      cogs: 133000,
      grossMargin: 7000,
      marginPct: 5.0,
      closed: true,
    },
    {
      date: '2026-10-02',
      revenue: 165000,
      cogs: 157000,
      grossMargin: 8000,
      marginPct: 4.8,
      closed: true,
    },
  ],
  previousTrend: [
    {
      date: '2026-09-01',
      revenue: 130000,
      cogs: 124000,
      grossMargin: 6000,
      marginPct: 4.6,
      closed: true,
    },
    {
      date: '2026-09-02',
      revenue: 155000,
      cogs: 148000,
      grossMargin: 7000,
      marginPct: 4.5,
      closed: true,
    },
  ],
  byProduct: [
    {
      productId: 'p-ms',
      productCode: 'MS',
      name: 'Petrol',
      category: 'FUEL',
      revenue: 2400000,
      cogs: 2292000,
      grossMargin: 108000,
      marginPct: 4.5,
      previousGrossMargin: 96000,
      changePct: 12.5,
      share: 52.9,
    },
    {
      productId: 'p-oil',
      productCode: 'EO1L',
      name: 'Engine Oil 1L',
      category: 'LUBRICANT',
      revenue: 50000,
      cogs: 35000,
      grossMargin: 15000,
      marginPct: 30.0,
      previousGrossMargin: 12000,
      changePct: 25.0,
      share: 7.4,
    },
  ],
};

const SAMPLE_EXPENSES: InsightsExpenses = {
  range: { from: '2026-10-01', to: '2026-10-30' },
  previousRange: { from: '2026-09-01', to: '2026-09-30' },
  closedDays: 28,
  previousClosedDays: 30,
  draftDays: 0,
  totalExpenses: 85000,
  previousTotalExpenses: 76000,
  changePct: 11.8,
  totalSales: 4250000,
  previousTotalSales: 4000000,
  expenseRatio: 2.0,
  previousExpenseRatio: 1.9,
  expenseRatioDelta: 0.1,
  trend: [
    { date: '2026-10-01', total: 12000, byCategory: { 'cat-gen': 7000, 'cat-tea': 5000 } },
    { date: '2026-10-02', total: 8000, byCategory: { 'cat-tea': 8000 } },
  ],
  previousTrend: [
    { date: '2026-09-01', total: 10000 },
    { date: '2026-09-02', total: 6500 },
  ],
  byCategory: [
    {
      categoryId: 'cat-gen',
      categoryName: 'Generator Diesel',
      kind: 'DIRECT',
      total: 52000,
      previousTotal: 46000,
      share: 61.2,
      changePct: 13.0,
    },
    {
      categoryId: 'cat-tea',
      categoryName: 'Staff Tea & Snacks',
      kind: 'INDIRECT',
      total: 33000,
      previousTotal: 30000,
      share: 38.8,
      changePct: 10.0,
    },
  ],
};

function makeClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
}

function renderWithClient(ui: React.ReactElement) {
  const client = makeClient();
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <TooltipProvider>{ui}</TooltipProvider>
        </ToastProvider>
      </QueryClientProvider>,
    ),
  };
}

let salesSpy: ReturnType<typeof vi.spyOn>;
let marginSpy: ReturnType<typeof vi.spyOn>;
let expensesSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date('2026-10-30T10:00:00.000Z'));
  resetEffectivePrincipal();
  salesSpy = vi
    .spyOn(CloudShiftService.prototype, 'getInsightsSalesRange')
    .mockResolvedValue(SAMPLE_SALES);
  marginSpy = vi
    .spyOn(CloudShiftService.prototype, 'getInsightsMarginRange')
    .mockResolvedValue(SAMPLE_MARGIN);
  expensesSpy = vi
    .spyOn(CloudShiftService.prototype, 'getInsightsExpensesRange')
    .mockResolvedValue(SAMPLE_EXPENSES);
  vi.spyOn(CloudProductService.prototype, 'listProducts').mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetEffectivePrincipal();
});

describe('MarginBlock & ExpensesBlock (#834)', () => {
  it('renders Margin and queries /reports/insights/margin for Owner', async () => {
    renderWithClient(<InsightsPage selectedStation={STATION} userRole="Owner" />);

    const marginSection = await screen.findByTestId('insights-margin-section');
    await waitFor(() => {
      expect(within(marginSection).getByTestId('insights-margin-kpis')).toBeTruthy();
    });

    expect(marginSpy).toHaveBeenCalledWith('st-1', {
      from: '2026-10-01',
      to: '2026-10-30',
      compareFrom: '2026-09-01',
      compareTo: '2026-09-30',
    });

    const kpis = within(marginSection).getByTestId('insights-margin-kpis');
    expect(kpis.textContent).toContain('Gross margin');
    expect(kpis.textContent).toContain('₹2,04,000');
    expect(kpis.textContent).toContain('+13.3%');
    expect(kpis.textContent).toContain('4.8%');
    expect(kpis.textContent).toContain('+0.3 pp');
    expect(kpis.textContent).toContain('₹42,50,000');
    expect(kpis.textContent).toContain('₹40,46,000');

    expect(within(marginSection).getByText('Petrol')).toBeTruthy();
    expect(within(marginSection).getByText('Engine Oil 1L')).toBeTruthy();
    expect(within(marginSection).getByText('Lubricants')).toBeTruthy();
    expect(within(marginSection).getByRole('img', { name: 'Gross margin over time' })).toBeTruthy();
  });

  it('hides Margin and fires ZERO requests to getInsightsMarginRange for Manager and Accountant', async () => {
    for (const role of ['Manager', 'Accountant'] as const) {
      cleanup();
      marginSpy.mockClear();
      expensesSpy.mockClear();
      salesSpy.mockClear();

      renderWithClient(<InsightsPage selectedStation={STATION} userRole={role} />);

      await screen.findByTestId('insights-expenses-kpis');
      expect(screen.queryByTestId('insights-margin-section')).toBeNull();
      expect(marginSpy).not.toHaveBeenCalled();
      expect(expensesSpy).toHaveBeenCalled();
    }
  });

  it('renders null and fires ZERO requests when MarginBlock is mounted directly for non-Owner roles', () => {
    for (const role of ['Manager', 'Accountant', 'Staff', 'Attendant'] as const) {
      cleanup();
      marginSpy.mockClear();

      renderWithClient(
        <div data-testid="margin-host">
          <MarginBlock
            stationId="st-1"
            filter={{ from: '2026-10-01', to: '2026-10-30' }}
            userRole={role}
          />
        </div>,
      );

      expect(screen.getByTestId('margin-host').firstChild).toBeNull();
      expect(marginSpy).not.toHaveBeenCalled();
    }
  });

  it('marks draft days in MarginBlock when includeDrafts returns draft days', async () => {
    marginSpy.mockResolvedValue({
      ...SAMPLE_MARGIN,
      draftDays: 1,
      trend: [
        ...SAMPLE_MARGIN.trend,
        {
          date: '2026-10-30',
          revenue: 100000,
          cogs: 95000,
          grossMargin: 5000,
          marginPct: 5.0,
          closed: false,
          draft: true,
        },
      ],
    });

    renderWithClient(
      <MarginBlock
        stationId="st-1"
        filter={{ from: '2026-10-01', to: '2026-10-30', includeDrafts: true }}
        userRole="Owner"
      />,
    );

    const notice = await screen.findByTestId('margin-draft-notice');
    expect(notice.textContent).toContain('Includes 1 open (draft) business day');
  });

  it('renders Expenses KPI strip, ratio, charts, category table and Entry Date note', async () => {
    renderWithClient(<InsightsPage selectedStation={STATION} userRole="Accountant" />);

    const expensesSection = await screen.findByTestId('insights-expenses-section');
    const kpis = await within(expensesSection).findByTestId('insights-expenses-kpis');

    expect(kpis.textContent).toContain('Total expenses');
    expect(kpis.textContent).toContain('₹85,000');
    expect(kpis.textContent).toContain('+11.8%');
    expect(kpis.textContent).toContain('Expense ratio');
    expect(kpis.textContent).toContain('2.0%');
    expect(kpis.textContent).toContain('+0.1 pp');
    expect(kpis.textContent).toContain('Closed-day sales basis');
    expect(kpis.textContent).toContain('₹42,50,000');

    const anchorNote = within(expensesSection).getByTestId('expenses-anchor-note');
    expect(anchorNote.textContent).toContain('Entry Date');
    expect(anchorNote.textContent).toContain('Business Date');

    expect(within(expensesSection).getByRole('img', { name: 'Expenses over time' })).toBeTruthy();
    expect(
      within(expensesSection).getByRole('radio', { name: 'By category', checked: true }),
    ).toBeTruthy();
    expect(
      within(expensesSection).getByRole('radio', { name: 'Total vs comparison', checked: false }),
    ).toBeTruthy();
    fireEvent.click(within(expensesSection).getByRole('radio', { name: 'Total vs comparison' }));
    expect(
      within(expensesSection).getByRole('radio', { name: 'Total vs comparison', checked: true }),
    ).toBeTruthy();
    expect(within(expensesSection).getByRole('img', { name: 'Expenses by category' })).toBeTruthy();
    expect(within(expensesSection).getByText('Generator Diesel')).toBeTruthy();
    expect(within(expensesSection).getByText('Direct')).toBeTruthy();
    expect(within(expensesSection).getByText('Staff Tea & Snacks')).toBeTruthy();
    expect(within(expensesSection).getByText('Indirect')).toBeTruthy();
    expect(within(expensesSection).getByText('61.2%')).toBeTruthy();
  });

  it('shows draft-day notice and relabels sales basis when ExpensesBlock includes draft days', async () => {
    expensesSpy.mockResolvedValue({
      ...SAMPLE_EXPENSES,
      closedDays: 2,
      draftDays: 1,
    });

    renderWithClient(
      <ExpensesBlock
        stationId="st-1"
        filter={{ from: '2026-10-01', to: '2026-10-30', includeDrafts: true }}
      />,
    );

    const notice = await screen.findByTestId('expenses-draft-notice');
    expect(notice.textContent).toContain('Sales basis includes 1 open (draft) business day');
    const kpis = screen.getByTestId('insights-expenses-kpis');
    expect(kpis.textContent).toContain('Sales basis (incl. open days)');
    expect(kpis.textContent).toContain('2 closed · 1 draft');
  });

  it('propagates toolbar range, comparison mode and includeDrafts to Margin and Expenses', async () => {
    renderWithClient(<InsightsPage selectedStation={STATION} userRole="Owner" />);

    await screen.findByTestId('insights-margin-kpis');
    await screen.findByTestId('insights-expenses-kpis');

    // Switch range preset to "This week" (2026-10-30 is Fri -> Mon 2026-10-26..Fri 2026-10-30)
    fireEvent.change(screen.getByLabelText('Date range preset'), {
      target: { value: 'this_week' },
    });
    await waitFor(() => {
      expect(marginSpy).toHaveBeenLastCalledWith('st-1', {
        from: '2026-10-26',
        to: '2026-10-30',
        compareFrom: '2026-10-21',
        compareTo: '2026-10-25',
      });
      expect(expensesSpy).toHaveBeenLastCalledWith('st-1', {
        from: '2026-10-26',
        to: '2026-10-30',
        compareFrom: '2026-10-21',
        compareTo: '2026-10-25',
      });
    });

    // Switch comparison mode to "Last year"
    fireEvent.click(screen.getByRole('radio', { name: 'Last year' }));
    await waitFor(() => {
      expect(marginSpy).toHaveBeenLastCalledWith('st-1', {
        from: '2026-10-26',
        to: '2026-10-30',
        compareFrom: '2025-10-26',
        compareTo: '2025-10-30',
      });
      expect(expensesSpy).toHaveBeenLastCalledWith('st-1', {
        from: '2026-10-26',
        to: '2026-10-30',
        compareFrom: '2025-10-26',
        compareTo: '2025-10-30',
      });
    });

    // Toggle include open days
    fireEvent.click(screen.getByRole('switch', { name: 'Include open days' }));
    await waitFor(() => {
      expect(marginSpy).toHaveBeenLastCalledWith(
        'st-1',
        expect.objectContaining({ includeDrafts: true }),
      );
      expect(expensesSpy).toHaveBeenLastCalledWith(
        'st-1',
        expect.objectContaining({ includeDrafts: true }),
      );
    });
  });

  it('handles independent error + Retry for Margin while Expenses stays loaded', async () => {
    marginSpy.mockRejectedValueOnce(new Error('Margin endpoint down'));
    marginSpy.mockResolvedValueOnce(SAMPLE_MARGIN);

    renderWithClient(<InsightsPage selectedStation={STATION} userRole="Owner" />);

    const marginSection = await screen.findByTestId('insights-margin-section');
    await waitFor(() => {
      expect(within(marginSection).getByText(/Couldn't load margin/)).toBeTruthy();
    });

    // Expenses still loaded fine
    const expensesSection = screen.getByTestId('insights-expenses-section');
    await within(expensesSection).findByTestId('insights-expenses-kpis');
    expect(within(expensesSection).getByText('Generator Diesel')).toBeTruthy();

    fireEvent.click(within(marginSection).getByRole('button', { name: 'Retry' }));
    await within(marginSection).findByTestId('insights-margin-kpis');
    expect(marginSpy).toHaveBeenCalledTimes(2);
  });

  it('handles independent error + Retry for Expenses while Margin stays loaded', async () => {
    expensesSpy.mockRejectedValueOnce(new Error('Expenses endpoint down'));
    expensesSpy.mockResolvedValueOnce(SAMPLE_EXPENSES);

    renderWithClient(<InsightsPage selectedStation={STATION} userRole="Owner" />);

    const expensesSection = await screen.findByTestId('insights-expenses-section');
    await waitFor(() => {
      expect(within(expensesSection).getByText(/Couldn't load expenses/)).toBeTruthy();
    });

    // Margin still loaded fine
    const marginSection = screen.getByTestId('insights-margin-section');
    await within(marginSection).findByTestId('insights-margin-kpis');
    expect(within(marginSection).getByText('Petrol')).toBeTruthy();

    fireEvent.click(within(expensesSection).getByRole('button', { name: 'Retry' }));
    await within(expensesSection).findByTestId('insights-expenses-kpis');
    expect(expensesSpy).toHaveBeenCalledTimes(2);
  });

  it('shows empty state for ExpensesBlock when there are no expenses', async () => {
    expensesSpy.mockResolvedValue({
      ...SAMPLE_EXPENSES,
      totalExpenses: 0,
      previousTotalExpenses: 0,
      changePct: null,
      expenseRatio: 0,
      previousExpenseRatio: 0,
      expenseRatioDelta: 0,
      trend: [],
      previousTrend: [],
      byCategory: [],
    });

    renderWithClient(
      <ExpensesBlock stationId="st-1" filter={{ from: '2026-10-01', to: '2026-10-30' }} />,
    );

    expect(await screen.findByText('No expenses in this range')).toBeTruthy();
  });
});
