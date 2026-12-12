// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { screen, within } from '@testing-library/react';
import type { ProfitLossLine, ProfitLossStatementReport } from '@pump/shared';
import { renderWithProviders } from '../../test/renderWithProviders.js';

const mockUseProfitLossReport = vi.fn();

vi.mock('../../query/hooks.js', () => ({
  useProfitLossReport: (...args: unknown[]) => mockUseProfitLossReport(...args),
}));

const { ProfitLossReportView } = await import('./ProfitLossReportView.js');

const mk = (
  id: string,
  label: string,
  now: number,
  prev: number,
  detail?: string,
): ProfitLossLine => {
  const change = Math.round((now - prev) * 100) / 100;
  const changePct = prev !== 0 ? Math.round((change / Math.abs(prev)) * 10000) / 100 : null;
  return detail
    ? { id, label, detail, now, prev, change, changePct }
    : {
        id,
        label,
        now,
        prev,
        change,
        changePct,
      };
};

const SAMPLE: ProfitLossStatementReport = {
  stationId: '22222222-2222-4222-8222-222222222222',
  stationName: 'Sree Lakshmi Fuels',
  from: '2026-10-01',
  to: '2026-10-31',
  previousFrom: '2026-09-01',
  previousTo: '2026-09-30',
  periods: { now: 'Oct 2026', prev: 'Sep 2026' },
  filters: {
    period: '1–31 Oct 2026',
    compare: '1–30 Sep 2026',
    station: 'Sree Lakshmi Fuels',
  },
  hasPreview: true,
  previewDates: ['2026-10-31'],
  revenue: {
    fuel: [mk('rev:ms', 'Petrol (MS)', 100000, 80000, '1,000 L')],
    products: [mk('rev:oil', 'Engine Oil 1L', 10000, 5000, '20 Nos')],
  },
  costOfSales: {
    fuel: [mk('cogs:ms', 'Petrol (MS)', 96000, 76800)],
    products: [mk('cogs:oil', 'Engine Oil 1L', 8000, 4000)],
  },
  otherIncome: [mk('inc:rent', 'Shop Rent', 15000, 12000)],
  directExpenses: [mk('dir:power', 'Generator Diesel', 2000, 1500)],
  indirectExpenses: [mk('ind:salary', 'Staff Salary', 5000, 5000)],
  totals: {
    fuelRev: mk('t:fr', 'Fuel sales', 100000, 80000),
    prodRev: mk('t:pr', 'Product sales', 10000, 5000),
    revenue: mk('t:r', 'Total revenue', 110000, 85000),
    fuelCost: mk('t:fc', 'Fuel cost of sales', 96000, 76800),
    prodCost: mk('t:pc', 'Product cost of sales', 8000, 4000),
    cost: mk('t:c', 'Total cost of sales', 104000, 80800),
    gross: mk('t:g', 'Gross profit', 6000, 4200),
    income: mk('t:i', 'Total other income', 15000, 12000),
    direct: mk('t:d', 'Direct expenses', 2000, 1500),
    indirect: mk('t:in', 'Indirect expenses', 5000, 5000),
    expenses: mk('t:e', 'Total expenses', 7000, 6500),
    net: mk('t:n', 'Net profit', 14000, 9700),
    grossMargin: { label: 'Gross margin %', nowPct: 5.45, prevPct: 4.94, ptsChange: 0.51 },
    netMargin: {
      label: 'Net profit % (of revenue)',
      nowPct: 12.73,
      prevPct: 11.41,
      ptsChange: 1.32,
    },
  },
  generatedAt: '2026-10-31T18:00:00.000Z',
};

const STATION = { id: SAMPLE.stationId, name: SAMPLE.stationName, settings: {} };

describe('ProfitLossReportView (R16)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-31T10:00:00.000Z'));
    mockUseProfitLossReport.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders KPIs, preview chip, Trading table, and Gross-to-Net table with exact values', () => {
    mockUseProfitLossReport.mockReturnValue({
      data: SAMPLE,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderWithProviders(<ProfitLossReportView selectedStation={STATION} />);

    expect(screen.getByText('Preview · includes open Business Day(s) 2026-10-31')).toBeTruthy();
    expect(screen.getByText('vs Sep 2026')).toBeTruthy();
    expect(screen.getAllByText('+44.3%')).toHaveLength(2);
    expect(screen.getAllByText('12.73%')).toHaveLength(2);

    const trading = screen.getByRole('table', {
      name: 'Trading — revenue, cost of sales, gross profit',
    });
    expect(within(trading).getByText('1,000 L')).toBeTruthy();
    expect(within(trading).getByText('Total revenue')).toBeTruthy();
    expect(within(trading).getByText('Total cost of sales')).toBeTruthy();
    expect(within(trading).getByText('Gross margin %')).toBeTruthy();
    expect(within(trading).getByText('+0.51 pts')).toBeTruthy();

    const pnl = screen.getByRole('table', { name: 'Gross profit to net profit' });
    expect(within(pnl).getByText('Shop Rent')).toBeTruthy();
    expect(within(pnl).getByText('Generator Diesel')).toBeTruthy();
    expect(within(pnl).getByText('Staff Salary')).toBeTruthy();
    expect(within(pnl).getByText('Total expenses')).toBeTruthy();
    expect(within(pnl).getByText('Net profit % (of revenue)')).toBeTruthy();
    expect(within(pnl).getByText('+1.32 pts')).toBeTruthy();
  });

  it('shows empty state when there is no activity in either period', () => {
    mockUseProfitLossReport.mockReturnValue({
      data: {
        ...SAMPLE,
        hasPreview: false,
        previewDates: [],
        revenue: { fuel: [], products: [] },
        costOfSales: { fuel: [], products: [] },
        otherIncome: [],
        directExpenses: [],
        indirectExpenses: [],
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderWithProviders(<ProfitLossReportView selectedStation={STATION} />);
    expect(screen.getByText('No Profit & Loss figures yet')).toBeTruthy();
  });
});
