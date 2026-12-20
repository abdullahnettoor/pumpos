// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type {
  InsightsAttendantVariance,
  InsightsCreditHealth,
  InsightsSales,
  InsightsStockLoss,
  Station,
} from '@pump/shared';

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

import { publishEffective, resetEffectivePrincipal } from '../../access/effectivePrincipal.js';
import { InsightsPage } from './InsightsPage.js';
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
  productMix: [{ productCode: 'MS', litres: 24000, share: 57.1 }],
  otherUnitFuels: [],
  otherProducts: { total: 0, previousTotal: 0, changePct: null, top: null },
  shiftTemplates: [
    {
      templateId: 'tpl-morn',
      name: 'Morning',
      shifts: 28,
      avgSales: 82500,
      avgVolume: 810,
      avgCashVariance: -120.5,
    },
    {
      templateId: 'tpl-eve',
      name: 'Evening',
      shifts: 28,
      avgSales: 69200,
      avgVolume: 690,
      avgCashVariance: 0,
    },
  ],
  productBreakdown: [],
  categoryBreakdown: [],
  dayOfWeek: [],
};

const SAMPLE_ATTENDANTS: InsightsAttendantVariance[] = [
  {
    attendantId: 'att-1',
    name: 'Ravi Kumar',
    shifts: 18,
    shortShifts: 3,
    overShifts: 1,
    netVariance: -450,
  },
  {
    attendantId: 'att-2',
    name: 'Suresh Nair',
    shifts: 14,
    shortShifts: 0,
    overShifts: 2,
    netVariance: 85,
  },
];

const SAMPLE_STOCK_LOSS: InsightsStockLoss[] = [
  {
    tankId: 'tank-1',
    tankName: 'Tank 1 (MS)',
    productCode: 'MS',
    varianceLitres: -45.5,
    soldLitres: 24000,
    pctOfSold: -0.19,
    dips: 28,
    valueAtCost: -4322.5,
    tolerancePct: 0.5,
    withinTolerance: true,
  },
  {
    tankId: 'tank-2',
    tankName: 'Tank 2 (HSD)',
    productCode: 'HSD',
    varianceLitres: -180.25,
    soldLitres: 18000,
    pctOfSold: -1.0,
    dips: 28,
    valueAtCost: null,
    tolerancePct: 0.5,
    withinTolerance: false,
  },
];

const SAMPLE_CREDIT: InsightsCreditHealth = {
  range: { from: '2026-10-01', to: '2026-10-30' },
  previousRange: { from: '2026-09-01', to: '2026-09-30' },
  creditGiven: 620000,
  collected: 540000,
  previousCollected: 500000,
  collectedChangePct: 8.0,
  receivablesChange: 80000,
  creditShareOfSales: 14.6,
  closedDays: 28,
  draftDays: 0,
  previousCreditGiven: 580000,
  creditGivenChangePct: 6.9,
  trend: [
    { date: '2026-10-01', creditGiven: 22000, collected: 18000 },
    { date: '2026-10-02', creditGiven: 19500, collected: 25000 },
  ],
  agingOverTime: [
    {
      asOf: '2026-10-15',
      total: 420000,
      bucket0To30: 250000,
      bucket31To60: 100000,
      bucket61To90: 45000,
      bucket90Plus: 25000,
    },
    {
      asOf: '2026-10-30',
      total: 500000,
      bucket0To30: 310000,
      bucket31To60: 110000,
      bucket61To90: 50000,
      bucket90Plus: 30000,
    },
  ],
};

const ok = <T,>(data: T) => ({
  data,
  isPending: false,
  isError: false,
  fetchStatus: 'idle' as const,
  error: null,
  refetch: vi.fn(),
});

const failed = (error: Error, refetch = vi.fn()) => ({
  data: undefined,
  isPending: false,
  isError: true,
  fetchStatus: 'idle' as const,
  error,
  refetch,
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
  resetEffectivePrincipal();
  hooks.useInsightsSalesRange.mockReturnValue(ok(SAMPLE_SALES));
  hooks.useInsightsMarginRange.mockReturnValue(ok(undefined));
  hooks.useInsightsExpensesRange.mockReturnValue(ok(undefined));
  hooks.useInsightsAttendantVarianceRange.mockReturnValue(ok(SAMPLE_ATTENDANTS));
  hooks.useInsightsStockLossRange.mockReturnValue(ok(SAMPLE_STOCK_LOSS));
  hooks.useInsightsCreditHealthRange.mockReturnValue(ok(SAMPLE_CREDIT));
  hooks.useProducts.mockReturnValue(ok([]));
});

afterEach(() => {
  cleanup();
  resetEffectivePrincipal();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('InsightsPage Variance & Loss block (#833)', () => {
  it('hides attendant variance and disables its query when caller lacks reports.attendant', () => {
    publishEffective('Manager', ['pages.reports', 'reports.view']);
    mount('Manager');

    expect(screen.queryByTestId('insights-attendant-variance-section')).toBeNull();
    expect(screen.queryByText('Ravi Kumar')).toBeNull();
    expect(hooks.useInsightsAttendantVarianceRange).toHaveBeenCalledWith(
      'st-1',
      expect.anything(),
      {
        enabled: false,
      },
    );
    // Other Variance & Loss sub-blocks still render for Manager.
    expect(screen.getByTestId('insights-shift-template-variance-section')).toBeTruthy();
    expect(screen.getByTestId('insights-stock-loss-section')).toBeTruthy();
  });

  it('renders attendant variance with shifts, short/over counts, and signed net variance when permitted', () => {
    mount('Owner');

    expect(hooks.useInsightsAttendantVarianceRange).toHaveBeenCalledWith(
      'st-1',
      {
        from: '2026-10-01',
        to: '2026-10-30',
      },
      { enabled: true },
    );
    const section = screen.getByTestId('insights-attendant-variance-section');
    expect(within(section).getByText('Ravi Kumar')).toBeTruthy();
    expect(within(section).getByText('Suresh Nair')).toBeTruthy();
    expect(within(section).getByText('−₹450.00')).toBeTruthy();
    expect(within(section).getByText('+₹85.00')).toBeTruthy();
  });

  it('renders shift template variance table with avg sales, volume and signed cash variance', () => {
    mount('Owner');

    const section = screen.getByTestId('insights-shift-template-variance-section');
    expect(within(section).getByText('Morning')).toBeTruthy();
    expect(within(section).getByText('Evening')).toBeTruthy();
    expect(within(section).getByText('−₹120.50')).toBeTruthy();
    expect(within(section).getByText('Balanced')).toBeTruthy();
  });

  it('renders stock loss by tank chart and table including null cost fallback and tolerance chips', () => {
    mount('Owner');

    const section = screen.getByTestId('insights-stock-loss-section');
    expect(within(section).getByText('Tank 1 (MS)')).toBeTruthy();
    expect(within(section).getByText('Tank 2 (HSD)')).toBeTruthy();
    expect(within(section).getByText('−45.50 L')).toBeTruthy();
    expect(within(section).getByText('−180.25 L')).toBeTruthy();
    expect(within(section).getByText('Within tolerance')).toBeTruthy();
    expect(within(section).getByText('Outside tolerance')).toBeTruthy();
    // Non-null cost renders formatted signed rupees; null (redacted) renders em dash.
    expect(within(section).getByText('−₹4,322.50')).toBeTruthy();
    const tank2Row = within(section).getByText('Tank 2 (HSD)').closest('tr')!;
    expect(within(tank2Row).getByText('—')).toBeTruthy();
    // Bar chart via TrendChart is rendered.
    expect(within(section).getByLabelText('Stock variance by tank')).toBeTruthy();
  });

  it('isolates stock loss errors with independent Retry without blocking sibling blocks', () => {
    const refetchStockLoss = vi.fn();
    hooks.useInsightsStockLossRange.mockReturnValue(
      failed(new Error('Stock loss down'), refetchStockLoss),
    );

    mount('Owner');

    const stockSection = screen.getByTestId('insights-stock-loss-section');
    expect(within(stockSection).getByText(/Couldn't load stock loss by tank/)).toBeTruthy();
    expect(
      within(screen.getByTestId('insights-shift-template-variance-section')).getByText('Morning'),
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('insights-attendant-variance-section')).getByText('Ravi Kumar'),
    ).toBeTruthy();

    fireEvent.click(within(stockSection).getByRole('button', { name: 'Retry' }));
    expect(refetchStockLoss).toHaveBeenCalledTimes(1);
  });

  it('isolates attendant variance errors with independent Retry', () => {
    const refetchAttendant = vi.fn();
    hooks.useInsightsAttendantVarianceRange.mockReturnValue(
      failed(new Error('Attendant endpoint down'), refetchAttendant),
    );

    mount('Owner');

    const attendantSection = screen.getByTestId('insights-attendant-variance-section');
    expect(within(attendantSection).getByText(/Couldn't load attendant variance/)).toBeTruthy();
    expect(
      within(screen.getByTestId('insights-stock-loss-section')).getByText('Tank 1 (MS)'),
    ).toBeTruthy();

    fireEvent.click(within(attendantSection).getByRole('button', { name: 'Retry' }));
    expect(refetchAttendant).toHaveBeenCalledTimes(1);
  });

  it('isolates shift template variance errors with independent Retry', () => {
    const refetchShiftTemplates = vi.fn();
    let call = 0;
    hooks.useInsightsSalesRange.mockImplementation(() => {
      call += 1;
      // Call 1 = SalesVolumeBlock, call 2 = DayOfWeekBlock, call 3 = shiftTemplateQuery
      if (call % 3 === 0) {
        return failed(new Error('Shift template query failed'), refetchShiftTemplates);
      }
      return ok(SAMPLE_SALES);
    });

    mount('Owner');

    const shiftSection = screen.getByTestId('insights-shift-template-variance-section');
    expect(within(shiftSection).getByText(/Couldn't load shift template variance/)).toBeTruthy();
    expect(
      within(screen.getByTestId('insights-attendant-variance-section')).getByText('Ravi Kumar'),
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('insights-stock-loss-section')).getByText('Tank 1 (MS)'),
    ).toBeTruthy();

    fireEvent.click(within(shiftSection).getByRole('button', { name: 'Retry' }));
    expect(refetchShiftTemplates).toHaveBeenCalledTimes(1);
  });

  it('renders empty states cleanly when queries succeed with no rows', () => {
    hooks.useInsightsSalesRange.mockReturnValue(ok({ ...SAMPLE_SALES, shiftTemplates: [] }));
    hooks.useInsightsAttendantVarianceRange.mockReturnValue(ok([]));
    hooks.useInsightsStockLossRange.mockReturnValue(ok([]));
    hooks.useInsightsCreditHealthRange.mockReturnValue(
      ok({
        ...SAMPLE_CREDIT,
        closedDays: 0,
        creditGiven: 0,
        collected: 0,
        agingOverTime: [],
        trend: [],
      }),
    );

    mount('Owner');

    expect(
      within(screen.getByTestId('insights-shift-template-variance-section')).getByText(
        'No closed shifts in this range',
      ),
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('insights-attendant-variance-section')).getByText(
        'No attendant handovers in this range',
      ),
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('insights-stock-loss-section')).getByText(
        'No active tanks in this range',
      ),
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('insights-credit-section')).getByText(
        'No credit activity in this range',
      ),
    ).toBeTruthy();
  });
});

describe('InsightsPage Credit & Receivables block (#833)', () => {
  it('renders KPI strip, credit given vs collected chart, and receivable aging over time chart & table', () => {
    mount('Owner');

    const section = screen.getByTestId('insights-credit-section');
    expect(within(section).getByText('Credit given')).toBeTruthy();
    expect(within(section).getByText('Collected')).toBeTruthy();
    expect(within(section).getByText('Net difference')).toBeTruthy();
    expect(within(section).getByText('Credit share of sales')).toBeTruthy();
    expect(within(section).getByText('₹6,20,000')).toBeTruthy();
    expect(within(section).getByText('₹5,40,000')).toBeTruthy();
    expect(within(section).getByText('+₹80,000')).toBeTruthy();
    expect(within(section).getByText('14.6%')).toBeTruthy();
    expect(within(section).getByText(/not book movement/i)).toBeTruthy();

    // Comparison deltas
    expect(within(section).getByText('+6.9%')).toBeTruthy();
    expect(within(section).getByText('+8.0%')).toBeTruthy();

    // Charts
    expect(within(section).getByLabelText('Credit given vs collected trend')).toBeTruthy();
    expect(within(section).getByLabelText('Receivable aging over time')).toBeTruthy();

    // Aging breakdown table columns & values
    expect(within(section).getByRole('columnheader', { name: '0–30 days' })).toBeTruthy();
    expect(within(section).getByRole('columnheader', { name: '31–60 days' })).toBeTruthy();
    expect(within(section).getByRole('columnheader', { name: '61–90 days' })).toBeTruthy();
    expect(within(section).getByRole('columnheader', { name: '90+ days' })).toBeTruthy();
    expect(within(section).getByText('15 Oct 2026')).toBeTruthy();
    expect(within(section).getByText('30 Oct 2026')).toBeTruthy();
  });

  it('propagates toolbar range, comparison period, and includeDrafts to Variance, Stock Loss, and Credit queries', () => {
    mount('Owner');

    fireEvent.change(screen.getByLabelText('Date range preset'), {
      target: { value: 'this_week' },
    });
    expect(hooks.useInsightsAttendantVarianceRange).toHaveBeenLastCalledWith(
      'st-1',
      { from: '2026-10-26', to: '2026-10-30' },
      { enabled: true },
    );
    expect(hooks.useInsightsStockLossRange).toHaveBeenLastCalledWith(
      'st-1',
      { from: '2026-10-26', to: '2026-10-30' },
      { enabled: true },
    );
    expect(hooks.useInsightsCreditHealthRange).toHaveBeenLastCalledWith(
      'st-1',
      {
        from: '2026-10-26',
        to: '2026-10-30',
        compareFrom: '2026-10-21',
        compareTo: '2026-10-25',
      },
      { enabled: true },
    );

    fireEvent.click(screen.getByRole('radio', { name: 'Last year' }));
    expect(hooks.useInsightsCreditHealthRange).toHaveBeenLastCalledWith(
      'st-1',
      {
        from: '2026-10-26',
        to: '2026-10-30',
        compareFrom: '2025-10-26',
        compareTo: '2025-10-30',
      },
      { enabled: true },
    );

    fireEvent.click(screen.getByRole('switch', { name: 'Include open days' }));
    expect(hooks.useInsightsAttendantVarianceRange).toHaveBeenLastCalledWith(
      'st-1',
      { from: '2026-10-26', to: '2026-10-30', includeDrafts: true },
      { enabled: true },
    );
    expect(hooks.useInsightsStockLossRange).toHaveBeenLastCalledWith(
      'st-1',
      { from: '2026-10-26', to: '2026-10-30', includeDrafts: true },
      { enabled: true },
    );
    expect(hooks.useInsightsCreditHealthRange).toHaveBeenLastCalledWith(
      'st-1',
      expect.objectContaining({ includeDrafts: true }),
      { enabled: true },
    );
  });

  it('isolates credit health errors with independent Retry', () => {
    const refetchCredit = vi.fn();
    hooks.useInsightsCreditHealthRange.mockReturnValue(
      failed(new Error('Credit endpoint down'), refetchCredit),
    );

    mount('Owner');

    const creditSection = screen.getByTestId('insights-credit-section');
    expect(within(creditSection).getByText(/Couldn't load credit and receivables/)).toBeTruthy();
    expect(
      within(screen.getByTestId('insights-stock-loss-section')).getByText('Tank 1 (MS)'),
    ).toBeTruthy();

    fireEvent.click(within(creditSection).getByRole('button', { name: 'Retry' }));
    expect(refetchCredit).toHaveBeenCalledTimes(1);
  });

  it('shows draft-day notices on Variance & Loss and Credit blocks when draft days are included', () => {
    hooks.useInsightsSalesRange.mockReturnValue(ok({ ...SAMPLE_SALES, draftDays: 2 }));
    hooks.useInsightsCreditHealthRange.mockReturnValue(ok({ ...SAMPLE_CREDIT, draftDays: 2 }));

    mount('Owner');

    expect(screen.getByTestId('variance-loss-draft-notice').textContent).toContain(
      'Includes 2 open (draft) business days',
    );
    expect(screen.getByTestId('credit-draft-notice').textContent).toContain(
      'Includes 2 open (draft) business days',
    );
  });

  it('disables all new queries when Staff role lacks pages.reports', () => {
    mount('Staff');

    expect(hooks.useInsightsAttendantVarianceRange).toHaveBeenCalledWith(
      'st-1',
      expect.anything(),
      {
        enabled: false,
      },
    );
    expect(hooks.useInsightsStockLossRange).toHaveBeenCalledWith('st-1', expect.anything(), {
      enabled: false,
    });
    expect(hooks.useInsightsCreditHealthRange).toHaveBeenCalledWith('st-1', expect.anything(), {
      enabled: false,
    });
  });
});
