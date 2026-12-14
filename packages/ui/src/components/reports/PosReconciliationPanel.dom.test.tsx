// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import type { PosReconciliationReport } from '@pump/shared';
import { renderWithProviders } from '../../test/renderWithProviders.js';

const report: PosReconciliationReport = {
  stationId: 'st-1',
  from: '2026-04-01',
  to: '2026-04-02',
  settledTo: '2026-04-02',
  generatedAt: '2026-04-03T10:00:00.000Z',
  filters: { settledTo: '2026-04-02' },
  summary: {
    cardUpiSales: 7000,
    settledToBank: 4955,
    bankCharges: 45,
    unsettled: 2000,
    totalRecorded: 17000,
    totalDeclared: 17000,
    totalSettled: 4955,
    totalCharges: 45,
    totalUnsettled: 2000,
  },
  dayTotals: {
    '2026-04-01': 7000,
  },
  modeTotals: [
    {
      mode: 'Cash',
      settlesInto: 'Cash in Hand (Shift close)',
      recorded: 10000,
      declared: 10000,
      settled: null,
      charges: null,
      difference: 0,
    },
    {
      mode: 'Card',
      settlesInto: 'Merchant Clearing → Bank',
      recorded: 5000,
      declared: 5000,
      settled: 4955,
      charges: 45,
      difference: 0,
    },
    {
      mode: 'UPI',
      settlesInto: 'Merchant Clearing → Bank',
      recorded: 2000,
      declared: 2000,
      settled: 0,
      charges: 0,
      difference: 2000,
    },
    {
      mode: 'Credit',
      settlesInto: 'Customer ledger',
      recorded: 0,
      declared: null,
      settled: null,
      charges: null,
      difference: null,
    },
    {
      mode: 'OMC card',
      settlesInto: 'OMC Wallet (CMS)',
      recorded: 0,
      declared: null,
      settled: null,
      charges: null,
      difference: null,
    },
  ],
  lines: [
    {
      date: '2026-04-01',
      mode: 'Card',
      terminalId: 't-1',
      terminal: 'HDFC POS 1 · B-101',
      remark: 'Settled 2026-04-02',
      recorded: 5000,
      declared: 5000,
      settled: 4955,
      charges: 45,
      difference: 0,
    },
    {
      date: '2026-04-01',
      mode: 'UPI',
      terminalId: 't-2',
      terminal: 'Paytm QR · QR-201',
      remark: 'Awaiting settlement',
      status: 'pending',
      recorded: 2000,
      declared: 2000,
      settled: 0,
      charges: 0,
      difference: 2000,
    },
  ],
  terminals: [
    { id: 't-1', label: 'HDFC POS 1' },
    { id: 't-2', label: 'Paytm QR' },
  ],
};

const usePosReconciliationReportMock = vi.fn((_filters: unknown) => ({
  data: report as PosReconciliationReport | undefined,
  isPending: false,
  isError: false,
  error: null as unknown,
  refetch: vi.fn(),
}));

vi.mock('../../query/hooks.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../query/hooks.js')>()),
  usePosReconciliationReport: (filters: unknown) => usePosReconciliationReportMock(filters),
}));

import { PosReconciliationPanel } from './PosReconciliationPanel.js';

describe('PosReconciliationPanel', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-03T10:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    usePosReconciliationReportMock.mockReset();
    usePosReconciliationReportMock.mockReturnValue({
      data: report,
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it('renders KPIs, mode totals, and terminal detail lines with exact figures', () => {
    renderWithProviders(
      <PosReconciliationPanel
        selectedStation={{ id: 'st-1', name: 'Highway Station', settings: {} }}
      />,
    );

    expect(screen.getByText('₹7,000.00')).toBeTruthy();
    expect(screen.getAllByText('₹4,955.00').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('₹45.00').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('₹2,000.00').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('HDFC POS 1 · B-101')).toBeTruthy();
    expect(screen.getByText('Paytm QR · QR-201')).toBeTruthy();
    expect(screen.getByText('Awaiting settlement')).toBeTruthy();
  });

  it('renders error state instead of zero KPIs when query fails', () => {
    usePosReconciliationReportMock.mockReturnValue({
      data: undefined,
      isPending: false,
      isError: true,
      error: new Error('Network failure'),
      refetch: vi.fn(),
    });

    renderWithProviders(
      <PosReconciliationPanel
        selectedStation={{ id: 'st-1', name: 'Highway Station', settings: {} }}
      />,
    );

    expect(screen.queryByText('Card + UPI sales')).toBeNull();
    expect(
      screen.getAllByText(/Couldn't load POS reconciliation summary/i).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('forwards settledTo, mode, and terminalId filters to the report query', () => {
    renderWithProviders(
      <PosReconciliationPanel
        selectedStation={{ id: 'st-1', name: 'Highway Station', settings: {} }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Settlements up to: / }));
    fireEvent.click(screen.getByRole('button', { name: 'Sun 5 Apr 2026' }));
    expect(usePosReconciliationReportMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ settledTo: '2026-04-05' }),
    );

    fireEvent.change(screen.getByLabelText('Mode'), { target: { value: 'UPI' } });
    expect(usePosReconciliationReportMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ settledTo: '2026-04-05', mode: 'UPI' }),
    );

    fireEvent.change(screen.getByLabelText('Terminal'), { target: { value: 't-2' } });
    expect(usePosReconciliationReportMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ settledTo: '2026-04-05', mode: 'UPI', terminalId: 't-2' }),
    );
  });
});
