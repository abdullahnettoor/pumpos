/**
 * @vitest-environment jsdom
 */
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import type { TankVariationReport } from '@pump/shared';
import { TooltipProvider } from '../primitives/Tooltip.js';
import { TankVariationPanel } from './TankVariationPanel.js';

const mockUseTankVariationReport = vi.fn();
const mockUseTanks = vi.fn();
const mockExportCsv = vi.fn().mockResolvedValue(undefined);
const mockGeneratePdf = vi.fn().mockResolvedValue(undefined);

vi.mock('../../query/hooks.js', () => ({
  useTankVariationReport: (...args: any[]) => mockUseTankVariationReport(...args),
  useTanks: (...args: any[]) => mockUseTanks(...args),
}));

vi.mock('../../services/exportCsv.js', () => ({
  exportCsv: (...args: any[]) => mockExportCsv(...args),
}));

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

vi.mock(
  '../../services/reports/tankVariationPdf.js',
  async (importOriginal: () => Promise<Record<string, unknown>>) => {
    const actual = await importOriginal();
    return {
      ...actual,
      generateTankVariationPdf: (...args: any[]) => mockGeneratePdf(...args),
    };
  },
);

vi.mock('../../utils/runTask.js', () => ({
  useRunTask: () => (p: Promise<unknown>) => p,
}));

const STATION = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Highway Fuel Station',
  settings: { timezone: 'Asia/Kolkata', business_day_starts_at: '06:00' },
};

const SAMPLE_REPORT: TankVariationReport = {
  stationId: STATION.id,
  from: '2026-10-01',
  to: '2026-10-02',
  generatedAt: '2026-10-02T12:00:00.000Z',
  filters: { tankId: null, productId: null },
  previewDates: ['2026-10-02'],
  uniformTolerancePct: 0.5,
  totals: {
    opening: 10000,
    receipts: 5000,
    sales: 4000,
    bookClosing: 11000,
    dipClosing: 10960,
    netVariancePct: -1,
    abnormalNetL: -40,
  },
  kpis: {
    totalExcessL: 0,
    totalLossL: -40,
    netVarianceL: -40,
    netVarianceValue: -3700,
    abnormalDays: 1,
  },
  tanks: [
    {
      tankId: 't1',
      tankName: 'T1',
      productId: 'p1',
      productName: 'Motor Spirit',
      productCode: 'MS',
      capacity: 20000,
      unit: 'L',
      tolerancePct: 0.5,
      costPrice: 92.5,
      opening: 10000,
      receipts: 5000,
      loads: 1,
      sales: 4000,
      adjusted: 0,
      bookClosing: 11000,
      dipClosing: 10960,
      gainL: 0,
      lossL: -40,
      netL: -40,
      netValue: -3700,
      variancePct: -1,
      daysWithDip: 1,
      daysOver: 1,
    },
  ],
  days: [
    {
      date: '2026-10-01',
      isPreview: false,
      tankId: 't1',
      tankName: 'T1',
      productId: 'p1',
      productName: 'Motor Spirit',
      productCode: 'MS',
      unit: 'L',
      tolerancePct: 0.5,
      openingBook: 10000,
      receipts: 5000,
      sales: 4000,
      adjusted: 0,
      bookClosing: 11000,
      dipClosing: 10960,
      varianceL: -40,
      variancePct: -1,
      overLimit: true,
      remark: 'Loss',
      reason: 'Leakage',
      note: null,
    },
    {
      date: '2026-10-02',
      isPreview: true,
      tankId: 't1',
      tankName: 'T1',
      productId: 'p1',
      productName: 'Motor Spirit',
      productCode: 'MS',
      unit: 'L',
      tolerancePct: 0.5,
      openingBook: 10960,
      receipts: 0,
      sales: 1000,
      adjusted: 0,
      bookClosing: 9960,
      dipClosing: null,
      varianceL: null,
      variancePct: null,
      overLimit: false,
      remark: null,
      reason: null,
      note: null,
    },
  ],
  abnormalRows: [
    {
      date: '2026-10-01',
      isPreview: false,
      tankId: 't1',
      tankName: 'T1',
      productId: 'p1',
      productName: 'Motor Spirit',
      productCode: 'MS',
      unit: 'L',
      tolerancePct: 0.5,
      openingBook: 10000,
      receipts: 5000,
      sales: 4000,
      adjusted: 0,
      bookClosing: 11000,
      dipClosing: 10960,
      varianceL: -40,
      variancePct: -1,
      overLimit: true,
      remark: 'Loss',
      reason: 'Leakage',
      note: null,
    },
  ],
  availableFilters: {
    tanks: [
      { id: 't1', name: 'T1', productId: 'p1', productName: 'Motor Spirit', productCode: 'MS' },
    ],
    fuels: [{ id: 'p1', name: 'Motor Spirit', code: 'MS' }],
  },
};

describe('TankVariationPanel', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-02T12:00:00.000Z'));
    vi.clearAllMocks();
    mockUseTanks.mockReturnValue({ data: [] });
    mockUseTankVariationReport.mockReturnValue({
      data: SAMPLE_REPORT,
      isLoading: false,
      isError: false,
    });
  });

  it('renders KPIs, per-tank summary, variation chart, abnormal days, and daily register', async () => {
    vi.useRealTimers();
    render(
      <TooltipProvider>
        <TankVariationPanel selectedStation={STATION} />
      </TooltipProvider>,
    );
    expect(screen.getByText('Per-tank summary')).toBeTruthy();
    expect(screen.getByText('Net variance at cost')).toBeTruthy();
    expect(screen.getByText('Daily stock variation — T1 (MS)')).toBeTruthy();
    expect(await screen.findByLabelText('Daily stock variation chart for T1')).toBeTruthy();
    expect(screen.getByText('Abnormal days over tolerance')).toBeTruthy();
    expect(screen.getByText('Daily register')).toBeTruthy();
    expect(screen.getAllByText('Leakage')).toHaveLength(2);
    expect(screen.getByText(/Includes open Business Day/)).toBeTruthy();
  });

  it('syncs filter changes with route navigation and exports CSV/PDF', () => {
    const Wrapper = () => {
      const [route, setRoute] = useState('/reports/tank-variation?from=2026-10-01&to=2026-10-02');
      return (
        <TankVariationPanel
          selectedStation={STATION}
          route={route}
          onRouteChange={(next) => setRoute(next)}
        />
      );
    };

    render(
      <TooltipProvider>
        <Wrapper />
      </TooltipProvider>,
    );
    const tankSelect = screen.getByLabelText('Filter by tank');
    fireEvent.change(tankSelect, { target: { value: 't1' } });
    expect(mockUseTankVariationReport).toHaveBeenLastCalledWith(
      expect.objectContaining({ tankId: 't1' }),
      expect.anything(),
    );

    const exportBtn = screen.getByRole('button', { name: /Export/i });
    fireEvent.click(exportBtn);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Excel (CSV)' }));
    expect(mockExportCsv).toHaveBeenCalledTimes(1);
  });
});
