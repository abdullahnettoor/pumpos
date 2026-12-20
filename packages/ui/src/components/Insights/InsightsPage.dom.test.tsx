// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { InsightsSales, Station } from '@pump/shared';

const hooks = vi.hoisted(() => ({
  useInsightsSalesRange: vi.fn(),
  useInsightsMarginRange: vi.fn(),
  useInsightsExpensesRange: vi.fn(),
  useInsightsAttendantVarianceRange: vi.fn(),
  useInsightsStockLossRange: vi.fn(),
  useInsightsCreditHealthRange: vi.fn(),
  useProducts: vi.fn(),
}));
vi.mock('../../query/hooks.js', () => hooks);

import { InsightsPage } from './InsightsPage.js';
import { resolveInsightsReferenceDate } from './insightsUtils.js';
import { ToastProvider } from '../primitives/ToastProvider.js';
import { TooltipProvider } from '../primitives/Tooltip.js';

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

const SAMPLE_PRODUCTS = [
  { id: 'p-ms', name: 'Petrol', productCode: 'MS', isActive: true },
  { id: 'p-hsd', name: 'Diesel', productCode: 'HSD', isActive: true },
  { id: 'p-oil', name: 'Engine Oil 1L', productCode: 'EO1L', isActive: true },
];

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
  trend: [
    { date: '2026-10-01', sales: 140000, volume: 1400, closed: true },
    { date: '2026-10-02', sales: 165000, volume: 1620, closed: true },
  ],
  previousTrend: [
    { date: '2026-09-01', sales: 130000, volume: 1320, closed: true },
    { date: '2026-09-02', sales: 155000, volume: 1500, closed: true },
  ],
  productMix: [
    { productCode: 'MS', litres: 24000, share: 57.1 },
    { productCode: 'HSD', litres: 18000, share: 42.9 },
  ],
  otherUnitFuels: [{ productCode: 'CNG', quantity: 1200, unit: 'kg' }],
  otherProducts: {
    total: 50000,
    previousTotal: 40000,
    changePct: 25.0,
    top: { name: 'Engine Oil 1L', quantity: 100, revenue: 50000 },
  },
  shiftTemplates: [],
  productBreakdown: [
    {
      productId: 'p-ms',
      productCode: 'MS',
      name: 'Petrol',
      category: 'FUEL',
      unit: 'L',
      revenue: 2400000,
      previousRevenue: 2250000,
      revenueShare: 56.5,
      revenueChangePct: 6.7,
      quantity: 24000,
      previousQuantity: 22500,
      quantityChangePct: 6.7,
    },
    {
      productId: 'p-hsd',
      productCode: 'HSD',
      name: 'Diesel',
      category: 'FUEL',
      unit: 'L',
      revenue: 1800000,
      previousRevenue: 1710000,
      revenueShare: 42.4,
      revenueChangePct: 5.3,
      quantity: 18000,
      previousQuantity: 17500,
      quantityChangePct: 2.9,
    },
    {
      productId: 'p-oil',
      productCode: 'EO1L',
      name: 'Engine Oil 1L',
      category: 'LUBRICANT',
      unit: 'Nos',
      revenue: 50000,
      previousRevenue: 40000,
      revenueShare: 1.1,
      revenueChangePct: 25.0,
      quantity: 100,
      previousQuantity: 80,
      quantityChangePct: 25.0,
    },
  ],
  categoryBreakdown: [
    {
      category: 'FUEL',
      revenue: 4200000,
      previousRevenue: 3960000,
      share: 98.8,
      changePct: 6.1,
      quantity: 42000,
      previousQuantity: 40000,
    },
    {
      category: 'LUBRICANT',
      revenue: 50000,
      previousRevenue: 40000,
      share: 1.2,
      changePct: 25.0,
      quantity: 100,
      previousQuantity: 80,
    },
  ],
  dayOfWeek: [
    {
      weekday: 1,
      label: 'Mon',
      avgSales: 145000,
      avgVolume: 1400,
      previousAvgSales: 138000,
      previousAvgVolume: 1350,
      days: 4,
      previousDays: 4,
      changePct: 5.1,
    },
    {
      weekday: 2,
      label: 'Tue',
      avgSales: 148000,
      avgVolume: 1420,
      previousAvgSales: 140000,
      previousAvgVolume: 1360,
      days: 4,
      previousDays: 4,
      changePct: 5.7,
    },
    {
      weekday: 3,
      label: 'Wed',
      avgSales: 150000,
      avgVolume: 1440,
      previousAvgSales: 142000,
      previousAvgVolume: 1380,
      days: 4,
      previousDays: 4,
      changePct: 5.6,
    },
    {
      weekday: 4,
      label: 'Thu',
      avgSales: 152000,
      avgVolume: 1460,
      previousAvgSales: 144000,
      previousAvgVolume: 1400,
      days: 4,
      previousDays: 4,
      changePct: 5.6,
    },
    {
      weekday: 5,
      label: 'Fri',
      avgSales: 162000,
      avgVolume: 1550,
      previousAvgSales: 150000,
      previousAvgVolume: 1450,
      days: 4,
      previousDays: 5,
      changePct: 8.0,
    },
    {
      weekday: 6,
      label: 'Sat',
      avgSales: 170000,
      avgVolume: 1620,
      previousAvgSales: 160000,
      previousAvgVolume: 1540,
      days: 4,
      previousDays: 5,
      changePct: 6.3,
    },
    {
      weekday: 0,
      label: 'Sun',
      avgSales: 138000,
      avgVolume: 1320,
      previousAvgSales: 132000,
      previousAvgVolume: 1280,
      days: 4,
      previousDays: 4,
      changePct: 4.5,
    },
  ],
};

const ok = (data: unknown) => ({
  data,
  isPending: false,
  isError: false,
  fetchStatus: 'idle' as const,
  error: null,
  refetch: vi.fn(),
});

const mount = (role: 'Owner' | 'Manager' | 'Accountant' | 'Staff' = 'Owner') =>
  render(
    <ToastProvider>
      <TooltipProvider>
        <InsightsPage selectedStation={STATION} userRole={role} />
      </TooltipProvider>
    </ToastProvider>,
  );

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-30T10:00:00.000Z'));
  hooks.useInsightsSalesRange.mockReturnValue(ok(SAMPLE_SALES));
  hooks.useInsightsMarginRange.mockReturnValue(ok(undefined));
  hooks.useInsightsExpensesRange.mockReturnValue(ok(undefined));
  hooks.useInsightsAttendantVarianceRange.mockReturnValue(ok([]));
  hooks.useInsightsStockLossRange.mockReturnValue(ok([]));
  hooks.useInsightsCreditHealthRange.mockReturnValue(
    ok({
      range: { from: '2026-10-01', to: '2026-10-30' },
      previousRange: { from: '2026-09-01', to: '2026-09-30' },
      creditGiven: 0,
      collected: 0,
      previousCollected: 0,
      collectedChangePct: null,
      receivablesChange: 0,
      creditShareOfSales: null,
      closedDays: 0,
      draftDays: 0,
      previousCreditGiven: 0,
      creditGivenChangePct: null,
      trend: [],
      agingOverTime: [],
    }),
  );
  hooks.useProducts.mockReturnValue(ok(SAMPLE_PRODUCTS));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('resolveInsightsReferenceDate', () => {
  it('rolls back before station Day Start instead of slicing UTC wall clock', () => {
    // 2026-10-30 00:00 UTC is 05:30 IST — before 06:00 Day Start -> 2026-10-29.
    const ref = resolveInsightsReferenceDate(STATION, new Date('2026-10-30T00:00:00.000Z'));
    expect(ref).toBe('2026-10-29');
  });
});

describe('InsightsPage (#832)', () => {
  it('drives query parameters from preset, comparison mode, custom pickers and includeDrafts', () => {
    mount('Owner');

    // Initial: last_30_days ending 2026-10-30 vs previous_period
    expect(hooks.useInsightsSalesRange).toHaveBeenCalledWith(
      'st-1',
      {
        from: '2026-10-01',
        to: '2026-10-30',
        compareFrom: '2026-09-01',
        compareTo: '2026-09-30',
      },
      { enabled: true },
    );

    // Switch range preset to "This week" (2026-10-30 is Friday -> Mon 2026-10-26..Fri 2026-10-30)
    fireEvent.change(screen.getByLabelText('Date range preset'), {
      target: { value: 'this_week' },
    });
    expect(hooks.useInsightsSalesRange).toHaveBeenLastCalledWith(
      'st-1',
      {
        from: '2026-10-26',
        to: '2026-10-30',
        compareFrom: '2026-10-21',
        compareTo: '2026-10-25',
      },
      { enabled: true },
    );

    // Switch comparison mode to "Last year"
    fireEvent.click(screen.getByRole('radio', { name: 'Last year' }));
    expect(hooks.useInsightsSalesRange).toHaveBeenLastCalledWith(
      'st-1',
      {
        from: '2026-10-26',
        to: '2026-10-30',
        compareFrom: '2025-10-26',
        compareTo: '2025-10-30',
      },
      { enabled: true },
    );

    // Custom range shows DatePickerButton pair
    fireEvent.change(screen.getByLabelText('Date range preset'), { target: { value: 'custom' } });
    expect(screen.getByTestId('custom-range-pickers')).toBeTruthy();

    // Custom comparison shows DatePickerButton pair
    fireEvent.click(screen.getByRole('radio', { name: 'Custom' }));
    expect(screen.getByTestId('custom-compare-pickers')).toBeTruthy();

    // Toggle include open days
    fireEvent.click(screen.getByRole('switch', { name: 'Include open days' }));
    expect(hooks.useInsightsSalesRange).toHaveBeenLastCalledWith(
      'st-1',
      expect.objectContaining({ includeDrafts: true }),
      { enabled: true },
    );
  });

  it('shows signed ₹ and litre differences alongside % change on Sales KPI tiles', () => {
    mount('Owner');

    const kpis = screen.getByTestId('insights-sales-kpis');
    expect(kpis.textContent).toContain('+6.3%');
    expect(kpis.textContent).toContain('+₹2,50,000 vs comparison');
    expect(kpis.textContent).toContain('+5.0%');
    expect(kpis.textContent).toContain('+2,000 L vs comparison');
  });

  it('filters trend and day-of-week queries by product or category while keeping shift-template variance station-wide', () => {
    mount('Owner');

    // Click product row "Diesel" in the mix table
    const salesSection = screen.getByTestId('insights-sales-section');
    hooks.useInsightsSalesRange.mockClear();
    fireEvent.click(within(salesSection).getByText('Diesel'));

    // SalesVolumeBlock (call 1) and DayOfWeekBlock (call 2) carry productId;
    // shiftTemplateQuery (call 3) uses rangeOnlyFilter without productId/category.
    expect(hooks.useInsightsSalesRange).toHaveBeenNthCalledWith(
      1,
      'st-1',
      expect.objectContaining({ productId: 'p-hsd' }),
      { enabled: true },
    );
    expect(hooks.useInsightsSalesRange).toHaveBeenNthCalledWith(
      2,
      'st-1',
      expect.objectContaining({ productId: 'p-hsd' }),
      { enabled: true },
    );
    const shiftTemplateCallArgs = hooks.useInsightsSalesRange.mock.calls[2][1];
    expect(shiftTemplateCallArgs).not.toHaveProperty('productId');
    expect(shiftTemplateCallArgs).not.toHaveProperty('category');
    expect(screen.getByTestId('insights-active-filter-chip').textContent).toContain('Diesel');

    // Clear via chip remove button
    fireEvent.click(screen.getByRole('button', { name: 'Clear product or category filter' }));
    expect(screen.queryByTestId('insights-active-filter-chip')).toBeNull();

    // Switch mix table to By category and click Lubricants
    fireEvent.click(screen.getByRole('radio', { name: 'By category' }));
    hooks.useInsightsSalesRange.mockClear();
    fireEvent.click(within(salesSection).getByRole('row', { name: /Lubricants/i }));
    expect(hooks.useInsightsSalesRange).toHaveBeenNthCalledWith(
      1,
      'st-1',
      expect.objectContaining({ category: 'LUBRICANT' }),
      { enabled: true },
    );
    expect(hooks.useInsightsSalesRange.mock.calls[2][1]).not.toHaveProperty('category');
    expect(screen.getByTestId('insights-active-filter-chip').textContent).toContain('Lubricants');
  });

  it('isolates errors per block with independent Retry', () => {
    const refetchSales = vi.fn();
    let call = 0;
    hooks.useInsightsSalesRange.mockImplementation(() => {
      call += 1;
      // 1 = SalesVolumeBlock, 2 = DayOfWeekBlock, 3 = shiftTemplateQuery
      if (call % 3 === 1) {
        return {
          data: undefined,
          isPending: false,
          isError: true,
          fetchStatus: 'idle',
          error: new Error('Sales endpoint down'),
          refetch: refetchSales,
        };
      }
      return ok(SAMPLE_SALES);
    });

    mount('Owner');

    const salesSection = screen.getByTestId('insights-sales-section');
    expect(within(salesSection).getByText(/Couldn't load sales and volume/)).toBeTruthy();

    const dowSection = screen.getByTestId('insights-dow-section');
    expect(within(dowSection).getByText('Mon')).toBeTruthy();

    fireEvent.click(within(salesSection).getByRole('button', { name: 'Retry' }));
    expect(refetchSales).toHaveBeenCalledTimes(1);
  });

  it('shows draft-day badge and notice when includeDrafts returns draft days', () => {
    hooks.useInsightsSalesRange.mockReturnValue(
      ok({
        ...SAMPLE_SALES,
        draftDays: 1,
        trend: [
          ...SAMPLE_SALES.trend,
          { date: '2026-10-30', sales: 85000, volume: 820, closed: false, draft: true },
        ],
      }),
    );

    mount('Owner');

    fireEvent.click(screen.getByRole('switch', { name: 'Include open days' }));

    expect(screen.getByTestId('insights-draft-badge').textContent).toContain(
      '1 draft day included',
    );
    expect(screen.getByTestId('sales-draft-notice').textContent).toContain(
      'Includes 1 open (draft) business day',
    );
  });

  it('denies Staff role and fires no queries', () => {
    mount('Staff');

    expect(screen.getByText("You don't have access to Insights")).toBeTruthy();
    expect(hooks.useInsightsSalesRange).toHaveBeenCalledWith('st-1', expect.anything(), {
      enabled: false,
    });
    expect(hooks.useProducts).toHaveBeenCalledWith({ enabled: false });
  });
});
