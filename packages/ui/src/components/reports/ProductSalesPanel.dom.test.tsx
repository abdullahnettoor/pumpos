/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import React, { useState } from 'react';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { ProductSalesQuery, ProductSalesReport } from '@pump/shared';
import { renderWithProviders } from '../../test/renderWithProviders.js';

const apiState = vi.hoisted(() => ({
  calls: [] as ProductSalesQuery[],
  report: null as ProductSalesReport | null,
  error: null as Error | null,
}));

const pdfMock = vi.hoisted(() => ({
  calls: [] as unknown[][],
}));

const csvMock = vi.hoisted(() => ({
  calls: [] as unknown[][],
}));

vi.mock('../../services/cloud.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../services/cloud.js')>();
  class CloudShiftService extends mod.CloudShiftService {
    async getProductSalesReport(filters: ProductSalesQuery): Promise<ProductSalesReport> {
      apiState.calls.push(filters);
      if (apiState.error) throw apiState.error;
      return apiState.report!;
    }
  }
  return { ...mod, CloudShiftService };
});

vi.mock('../../services/reports/productSalesPdf.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../services/reports/productSalesPdf.js')>();
  return {
    ...mod,
    generateProductSalesPdf: async (...args: unknown[]) => {
      pdfMock.calls.push(args);
    },
  };
});

vi.mock('../../services/exportCsv.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../services/exportCsv.js')>();
  return {
    ...mod,
    exportCsv: async (...args: unknown[]) => {
      csvMock.calls.push(args);
    },
  };
});

// Radix's menu popup loops forever in jsdom, so render ExportMenu items inline.
vi.mock('../../pump-ds/menu/Menu.js', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
  return {
    Menu: Pass,
    MenuTrigger: Pass,
    MenuContent: ({ children }: { children?: React.ReactNode }) => (
      <div role="menu">{children}</div>
    ),
    MenuItem: ({ children, onSelect }: { children?: React.ReactNode; onSelect?: () => void }) => (
      <div role="menuitem" tabIndex={-1} onClick={() => onSelect?.()}>
        {children}
      </div>
    ),
  };
});

const { ProductSalesPanel } = await import('./ProductSalesPanel.js');

const REPORT: ProductSalesReport = {
  stationId: 'st-1',
  from: '2026-10-01',
  to: '2026-10-31',
  generatedAt: '2026-10-31T10:00:00.000Z',
  filters: {
    category: null,
    productId: null,
    shiftId: null,
    nozzleId: null,
    attendantId: null,
  },
  previewDates: ['2026-10-31'],
  kpis: {
    totalSales: 26600,
    fuelVolume: 250,
    fuelUnit: 'L',
    productSales: 1600,
    gstTotal: 244.07,
    vatTotal: 4850,
  },
  lines: [
    {
      productId: 'p-ms',
      product: 'Petrol (MS)',
      code: 'MS',
      category: 'Fuel',
      type: 'Fuel',
      unit: 'L',
      qty: 200,
      avgRate: 102.5,
      minRate: 100,
      maxRate: 105,
      taxable: 16400,
      cgst: 0,
      sgst: 0,
      igst: 0,
      cess: 0,
      vat: 4100,
      total: 20500,
    },
    {
      productId: 'p-hsd',
      product: 'Diesel (HSD)',
      code: 'HSD',
      category: 'Fuel',
      type: 'Fuel',
      unit: 'L',
      qty: 50,
      avgRate: 90,
      minRate: 90,
      maxRate: 90,
      taxable: 3750,
      cgst: 0,
      sgst: 0,
      igst: 0,
      cess: 0,
      vat: 750,
      total: 4500,
    },
    {
      productId: 'p-oil',
      product: 'Servo 4T 1L',
      code: 'SV4T',
      category: 'Engine oil',
      type: 'Product',
      unit: 'Nos',
      qty: 4,
      avgRate: 400,
      minRate: 400,
      maxRate: 400,
      taxable: 1355.93,
      cgst: 122.04,
      sgst: 122.03,
      igst: 0,
      cess: 0,
      vat: 0,
      total: 1600,
    },
  ],
  fuelDetail: [
    {
      date: '2026-10-01',
      shiftId: 's-1',
      shiftLabel: '20261001-1',
      shiftTemplateName: 'Morning',
      nozzleId: 'n-1',
      nozzle: 'N1',
      du: 'DU-1',
      productId: 'p-ms',
      product: 'Petrol (MS)',
      attendantId: 'a-1',
      attendant: 'Ravi',
      opening: 1000,
      closing: 1120,
      testing: 20,
      netL: 100,
      unit: 'L',
      rate: 100,
      value: 10000,
    },
  ],
  fuelColumns: [{ productId: 'p-ms', name: 'Petrol (MS)', code: 'MS', unit: 'L' }],
  daily: [
    {
      date: '2026-10-01',
      isPreview: false,
      fuelL: 150,
      ratesByProduct: { 'p-ms': 100 },
      fuelValue: 14500,
      productValue: 1200,
      total: 15700,
    },
    {
      date: '2026-10-31',
      isPreview: true,
      fuelL: 100,
      ratesByProduct: { 'p-ms': 105 },
      fuelValue: 10500,
      productValue: 400,
      total: 10900,
    },
  ],
  previous: {
    from: '2026-08-31',
    to: '2026-09-30',
    label: '31 Aug – 30 Sep 2026',
    total: 20000,
    fuelL: 200,
    productValue: 1000,
  },
  availableFilters: {
    categories: ['Fuel', 'Engine oil'],
    products: [
      { id: 'p-ms', name: 'Petrol (MS)', category: 'Fuel', type: 'Fuel' },
      { id: 'p-oil', name: 'Servo 4T 1L', category: 'Engine oil', type: 'Product' },
    ],
    shifts: [
      { id: 's-1', label: '20261001-1', templateName: 'Morning', businessDate: '2026-10-01' },
    ],
    nozzles: [{ id: 'n-1', name: 'N1', duName: 'DU-1', productId: 'p-ms' }],
    attendants: [{ id: 'a-1', name: 'Ravi' }],
  },
};

const STATION = { id: 'st-1', name: 'Apex Fuel', settings: { timezone: 'Asia/Kolkata' } };

describe('ProductSalesPanel', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-15T10:00:00Z'));
    apiState.calls = [];
    apiState.report = REPORT;
    apiState.error = null;
    pdfMock.calls = [];
    csvMock.calls = [];
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('renders KPIs, summary subtotals, fuel detail, daily rates, and preview note', async () => {
    renderWithProviders(<ProductSalesPanel selectedStation={STATION} />);

    const summaryTable = await screen.findByRole('table', { name: 'Product-wise summary' });
    expect(summaryTable.textContent).toContain('Fuel total');
    expect(summaryTable.textContent).toContain('Engine oil subtotal');
    expect(summaryTable.textContent).toContain('Product total');
    expect(summaryTable.textContent).toContain('Grand total');
    expect(summaryTable.textContent).toContain('₹26,600.00');
    expect(summaryTable.textContent).toContain('100.00–105.00');
    const kpiTile = (label: string) =>
      screen.getByText(label).closest('.kpi-value, div')?.parentElement;
    expect(kpiTile('Total sales')?.textContent).toContain('₹26,600.00');
    expect(kpiTile('Fuel volume')?.textContent).toContain('250.00 L');
    expect(kpiTile('Product sales')?.textContent).toContain('₹1,600.00');
    expect(
      screen.getByText(/Includes open Business Day\(s\) as a preview: 31 Oct 2026/),
    ).toBeTruthy();
    expect(screen.queryByRole('img', { name: 'Daily fuel and product sales trend' })).toBeNull();

    expect(screen.getByText('20261001-1')).toBeTruthy();
    expect(screen.getByText('Preview')).toBeTruthy();
  });

  it('syncs filter changes to URL and re-queries with selected filter values', async () => {
    const onRouteChange = vi.fn();
    function Harness() {
      const [route, setRoute] = useState('/reports/product-sales?from=2026-10-01&to=2026-10-31');
      return (
        <ProductSalesPanel
          selectedStation={STATION}
          route={route}
          onRouteChange={(next, opts) => {
            const resolved = typeof next === 'function' ? next(route) : next;
            onRouteChange(resolved, opts);
            setRoute(resolved);
          }}
        />
      );
    }
    renderWithProviders(<Harness />);

    await screen.findByRole('table', { name: 'Product-wise summary' });
    fireEvent.change(screen.getByLabelText('Filter by category'), { target: { value: 'Fuel' } });

    expect(onRouteChange).toHaveBeenCalledWith(
      '/reports/product-sales?from=2026-10-01&to=2026-10-31&category=Fuel',
      { replace: true },
    );
    await waitFor(() => {
      expect(apiState.calls.some((c) => c.category === 'Fuel')).toBe(true);
    });
  });

  it('exports CSV and PDF from the Export menu', async () => {
    renderWithProviders(<ProductSalesPanel selectedStation={STATION} />);
    await screen.findByRole('table', { name: 'Product-wise summary' });

    fireEvent.click(screen.getByRole('menuitem', { name: 'Excel (CSV)' }));
    await waitFor(() => expect(csvMock.calls).toHaveLength(1));
    expect(csvMock.calls[0][1]).toEqual(REPORT.lines);
    expect(csvMock.calls[0][2]).toBe('Product_Wise_Sales_2026-10-01_2026-10-31');

    fireEvent.click(screen.getByRole('menuitem', { name: 'PDF' }));
    await waitFor(() => expect(pdfMock.calls).toHaveLength(1));
    expect(pdfMock.calls[0][3]).toBe('save');

    fireEvent.click(screen.getByRole('menuitem', { name: 'Print' }));
    await waitFor(() => expect(pdfMock.calls).toHaveLength(2));
    expect(pdfMock.calls[1][3]).toBe('print');
  });

  it('renders a single error block with Retry instead of stacked errors when the query fails', async () => {
    apiState.error = new Error('network down');
    renderWithProviders(<ProductSalesPanel selectedStation={STATION} />);

    expect(await screen.findByText(/Couldn't load product-wise sales/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
    expect(screen.queryByText('No sales found')).toBeNull();
  });

  it('hides comparison deltas when previous is null (shift filter) and avoids L fallback for mixed units', async () => {
    apiState.report = {
      ...REPORT,
      previous: null,
      kpis: { ...REPORT.kpis, fuelUnit: null },
      daily: REPORT.daily.map((d) => ({ ...d, fuelL: null })),
    };
    renderWithProviders(<ProductSalesPanel selectedStation={STATION} />);

    await screen.findByRole('table', { name: 'Product-wise summary' });
    expect(screen.getByText('Mixed units')).toBeTruthy();
    expect(screen.queryByText(/vs 31 Aug/)).toBeNull();
  });

  it('renders empty state when the period has no sales', async () => {
    apiState.report = {
      ...REPORT,
      previewDates: [],
      kpis: {
        totalSales: 0,
        fuelVolume: 0,
        fuelUnit: 'L',
        productSales: 0,
        gstTotal: 0,
        vatTotal: 0,
      },
      lines: [],
      fuelDetail: [],
      fuelColumns: [],
      daily: [],
    };
    renderWithProviders(<ProductSalesPanel selectedStation={STATION} />);

    expect(await screen.findByText('No sales found')).toBeTruthy();
  });
});
