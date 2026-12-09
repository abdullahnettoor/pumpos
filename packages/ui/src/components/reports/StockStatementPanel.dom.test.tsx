// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi, beforeEach } from 'vite-plus/test';
import { cleanup, screen, fireEvent } from '@testing-library/react';
import { renderWithProviders } from '../../test/renderWithProviders.js';
import type { StockStatementReport } from '@pump/shared';
import { StockStatementPanel } from './StockStatementPanel.js';

const mockUseStockStatementReport = vi.fn();
const mockUseProducts = vi.fn();

vi.mock('../../query/hooks.js', () => ({
  useStockStatementReport: (...args: unknown[]) => mockUseStockStatementReport(...args),
  useProducts: (...args: unknown[]) => mockUseProducts(...args),
}));

const SAMPLE_REPORT: StockStatementReport = {
  stationId: 'st-1',
  from: '2026-10-01',
  to: '2026-10-03',
  generatedAt: '2026-10-04T10:00:00Z',
  filters: { category: null, productId: null, lowStockOnly: false },
  previewDates: ['2026-10-03'],
  kpis: {
    totalStockValue: 678450,
    fuelStockValue: 676950,
    productStockValue: 1500,
    lossOverToleranceCount: 1,
    belowReorderCount: 1,
  },
  lines: [
    {
      productId: 'p-ms',
      product: 'Motor Spirit (MS)',
      code: 'MS',
      category: 'Fuel',
      type: 'Fuel',
      unit: 'L',
      opening: 5000,
      inQty: 2000,
      outQty: 3000,
      adjustedQty: 0,
      expectedClosing: 4000,
      closing: 3975,
      adjust: -25,
      tolerancePct: 0.5,
      remark: 'Loss',
      reason: 'Leakage',
      rate: 90,
      stockValue: 357750,
      reorderLevel: null,
      isLow: false,
    },
    {
      productId: 'p-oil',
      product: '2T Engine Oil 1L',
      code: 'OIL-2T',
      category: 'Engine oil',
      type: 'Product',
      unit: 'Nos',
      opening: 12,
      inQty: 0,
      outQty: 6,
      adjustedQty: 0,
      expectedClosing: 6,
      closing: 6,
      adjust: 0,
      tolerancePct: 0.5,
      remark: 'OK',
      reason: null,
      rate: 250,
      stockValue: 1500,
      reorderLevel: 10,
      isLow: true,
    },
  ],
  categoryBreakdown: [
    {
      category: 'Fuel',
      itemCount: 1,
      closingQty: 3975,
      unit: 'L',
      stockValue: 357750,
      sharePct: 99.6,
      belowReorderCount: 0,
    },
    {
      category: 'Engine oil',
      itemCount: 1,
      closingQty: 6,
      unit: 'Nos',
      stockValue: 1500,
      sharePct: 0.4,
      belowReorderCount: 1,
    },
  ],
  belowReorder: [
    {
      productId: 'p-oil',
      product: '2T Engine Oil 1L',
      category: 'Engine oil',
      unit: 'Nos',
      closing: 6,
      reorderLevel: 10,
      belowBy: 4,
      daysLeft: 3,
    },
  ],
  variationGraph: {
    productId: 'p-ms',
    label: 'Motor Spirit (MS)',
    unit: 'L',
    tolerancePct: 0.5,
    points: [
      { date: '2026-10-01', variance: -3, abnormal: false },
      { date: '2026-10-02', variance: -18, abnormal: true },
      { date: '2026-10-03', variance: -4, abnormal: false },
    ],
  },
  availableFilters: {
    categories: ['Fuel', 'Engine oil'],
    products: [
      { id: 'p-ms', name: 'Motor Spirit (MS)', category: 'Fuel', type: 'Fuel' },
      { id: 'p-oil', name: '2T Engine Oil 1L', category: 'Engine oil', type: 'Product' },
    ],
  },
};

describe('StockStatementPanel', () => {
  beforeEach(() => {
    mockUseProducts.mockReturnValue({ data: [] });
    mockUseStockStatementReport.mockReturnValue({
      data: SAMPLE_REPORT,
      isLoading: false,
      error: null,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('renders KPIs, statement rows, variation chart, category breakdown, and below-reorder table', () => {
    renderWithProviders(
      <StockStatementPanel
        selectedStation={{
          id: 'st-1',
          name: 'Highway Station',
          settings: { timezone: 'Asia/Kolkata', business_day_starts_at: '06:00' },
        }}
      />,
    );

    expect(screen.getAllByText('Total stock value').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Loss over tolerance')).toBeTruthy();
    expect(screen.getAllByText('Items below reorder').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Motor Spirit (MS)').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('2T Engine Oil 1L').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Leakage')).toBeTruthy();
    expect(screen.getByText('Daily stock variation — Motor Spirit (MS)')).toBeTruthy();
    expect(screen.getByText('Stock value by category')).toBeTruthy();
  });

  it('updates route when category, product, or low stock filter changes', () => {
    const onRouteChange = vi.fn();
    renderWithProviders(
      <StockStatementPanel
        selectedStation={{ id: 'st-1', name: 'Highway Station' }}
        route="/reports/stock-statement?from=2026-10-01&to=2026-10-03"
        onRouteChange={onRouteChange}
      />,
    );

    fireEvent.change(screen.getByLabelText('Filter by category'), { target: { value: 'Fuel' } });
    expect(onRouteChange).toHaveBeenCalledWith(
      '/reports/stock-statement?from=2026-10-01&to=2026-10-03&category=Fuel',
    );

    fireEvent.click(screen.getByLabelText('Low stock only'));
    expect(onRouteChange).toHaveBeenCalledWith(
      '/reports/stock-statement?from=2026-10-01&to=2026-10-03&lowStockOnly=true',
    );
  });
});
