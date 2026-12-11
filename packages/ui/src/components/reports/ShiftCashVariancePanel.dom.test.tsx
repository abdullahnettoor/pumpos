// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import type { ShiftCashVarianceReport } from '@pump/shared';
import { renderWithProviders } from '../../test/renderWithProviders.js';

const report: ShiftCashVarianceReport = {
  stationId: 'st-1',
  from: '2026-04-01',
  to: '2026-04-02',
  generatedAt: '2026-04-03T10:00:00.000Z',
  filters: { varianceOnly: false },
  summary: {
    shiftCount: 1,
    drawerCount: 1,
    attendantVariance: -400,
    officeVariance: -50,
    netVariance: -450,
    shiftsWithVariance: 1,
    largestShort: {
      amount: -400,
      attendantName: 'Ravi',
      shiftLabel: '20260401-1',
      date: '2026-04-01',
    },
  },
  shifts: [
    {
      shiftId: 'sh-1',
      date: '2026-04-01',
      shiftLabel: '20260401-1',
      shiftTemplateName: 'Morning',
      shiftSequence: 1,
      closedAt: '2026-04-01T14:00:00.000Z',
      twoLevel: true,
      drawers: [
        {
          attendantId: 'att-1',
          attendantName: 'Ravi',
          duId: 'du-1',
          duName: 'DU 1',
          openingFloat: 1000,
          cashSales: 10000,
          cashDrops: 2000,
          expected: 9000,
          declared: 8600,
          variance: -400,
          remark: 'Short at Handover',
        },
      ],
      unnamedCloseDrops: 0,
      officeExpected: 8600,
      officeCounted: 8550,
      officeVariance: -50,
      officeRemark: 'Office count variance',
      attendantVariance: -400,
      denominations: {
        shiftId: 'sh-1',
        shiftLabel: '20260401-1',
        date: '2026-04-01',
        counted: 8550,
        lines: [
          { denomination: 500, label: '₹500', count: 17, value: 8500 },
          { denomination: 50, label: '₹50', count: 1, value: 50 },
        ],
      },
    },
  ],
  days: [
    {
      date: '2026-04-01',
      shifts: 1,
      openingFloat: 1000,
      cashSales: 10000,
      cashDrops: 2000,
      expected: 9000,
      declared: 8600,
      attendantVariance: -400,
      officeVariance: -50,
      totalVariance: -450,
    },
  ],
  denominations: {
    shiftId: 'sh-1',
    shiftLabel: '20260401-1',
    date: '2026-04-01',
    counted: 8550,
    lines: [
      { denomination: 500, label: '₹500', count: 17, value: 8500 },
      { denomination: 50, label: '₹50', count: 1, value: 50 },
    ],
  },
};

const useShiftCashVarianceReportMock = vi.fn((_filters: unknown) => ({
  data: report as ShiftCashVarianceReport | undefined,
  isPending: false,
  isError: false,
  error: null as unknown,
  refetch: vi.fn(),
}));

vi.mock('../../query/hooks.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../query/hooks.js')>()),
  useShiftCashVarianceReport: (filters: unknown) => useShiftCashVarianceReportMock(filters),
}));

import { ShiftCashVariancePanel } from './ShiftCashVariancePanel.js';

describe('ShiftCashVariancePanel', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-03T10:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    useShiftCashVarianceReportMock.mockReset();
    useShiftCashVarianceReportMock.mockReturnValue({
      data: report,
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it('renders KPIs, drawer and office rows, day summary, and denomination count', () => {
    renderWithProviders(
      <ShiftCashVariancePanel
        selectedStation={{ id: 'st-1', name: 'Highway Station', settings: {} }}
      />,
    );

    expect(screen.getByText('Attendant variance (net)')).toBeTruthy();
    expect(screen.getByText('Office variance (net)')).toBeTruthy();
    expect(screen.getByText('1 of 1')).toBeTruthy();
    expect(screen.getByText('Ravi · DU 1')).toBeTruthy();
    expect(screen.getByText('Office count')).toBeTruthy();
    expect(screen.getByText('₹500')).toBeTruthy();
    expect(screen.getByText('₹50')).toBeTruthy();
  });

  it('renders error state instead of zero KPIs when query fails', () => {
    useShiftCashVarianceReportMock.mockReturnValue({
      data: undefined,
      isPending: false,
      isError: true,
      error: new Error('Network failure'),
      refetch: vi.fn(),
    });

    renderWithProviders(
      <ShiftCashVariancePanel
        selectedStation={{ id: 'st-1', name: 'Highway Station', settings: {} }}
      />,
    );

    expect(screen.queryByText('0 of 0')).toBeNull();
    expect(screen.getAllByText(/Couldn't load|Network failure/i).length).toBeGreaterThan(0);
  });

  it('forwards varianceOnly and attendantId filters to the report query', () => {
    renderWithProviders(
      <ShiftCashVariancePanel
        selectedStation={{ id: 'st-1', name: 'Highway Station', settings: {} }}
      />,
    );

    fireEvent.click(screen.getByLabelText('Variance only'));
    expect(useShiftCashVarianceReportMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ varianceOnly: true }),
    );

    fireEvent.change(screen.getByLabelText('Attendant'), { target: { value: 'att-1' } });
    expect(useShiftCashVarianceReportMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ attendantId: 'att-1', varianceOnly: true }),
    );
  });
});
