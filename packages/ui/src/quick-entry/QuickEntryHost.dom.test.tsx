// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { queryKeys } from '../query/hooks.js';
import { CloudShiftService, CloudTransactionService } from '../services/cloud.js';
import { createTestQueryClient, renderWithProviders } from '../test/renderWithProviders.js';
import { QuickEntryHost } from './QuickEntryHost.js';
import { closeQuickEntry, openQuickEntry } from './store.js';

const station = { id: 'station-1' };
const shifts = [1, 2].map((n) => ({
  id: `shift-${n}`,
  shiftSequence: n,
  businessDate: '2026-10-09',
  templateName: 'Day',
  duCodes: [`DU${n}`],
}));

afterEach(() => {
  cleanup();
  closeQuickEntry();
  vi.restoreAllMocks();
});

describe('Quick entry Product sale', () => {
  it('shows a shift status error and retries the query from the drawer', async () => {
    const qc = createTestQueryClient();
    qc.setQueryData(queryKeys.products(), []);
    qc.setQueryData(queryKeys.customers(true), []);
    qc.setQueryData(queryKeys.users(), []);
    vi.spyOn(CloudTransactionService.prototype, 'getInventoryItems').mockResolvedValue([]);
    const getStatus = vi
      .spyOn(CloudShiftService.prototype, 'getShiftStatus')
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce({ activeShifts: [] });

    openQuickEntry('merchandise-sale');
    renderWithProviders(<QuickEntryHost selectedStation={station} />, { queryClient: qc });

    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load shift status");
    expect(screen.queryByText(/a shift must be open/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText(/a shift must be open/i)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(getStatus).toHaveBeenCalledTimes(2);
  });

  it.each([1, 2])('records on the chosen Shift with %i open Shift(s)', async (count) => {
    const qc = createTestQueryClient();
    qc.setQueryData(queryKeys.shiftStatus(station.id, true), {
      activeShifts: shifts.slice(0, count),
      busyResources: { attendantIds: { 'seller-1': { shiftId: 'shift-1' } } },
    });
    qc.setQueryData(queryKeys.products(), [
      { id: 'oil', name: 'Engine oil', productType: 'LUBRICANT', sellingPrice: '200', unit: 'PCS' },
    ]);
    qc.setQueryData(queryKeys.customers(true), []);
    qc.setQueryData(queryKeys.users(), [
      { id: 'seller-1', fullName: 'Ravi', role: 'Attendant' },
      { id: 'counter', fullName: 'Meera', role: 'Staff' },
    ]);
    vi.spyOn(CloudTransactionService.prototype, 'getInventoryItems').mockResolvedValue([]);
    const write = vi
      .spyOn(CloudTransactionService.prototype, 'recordSale')
      .mockRejectedValue(new Error('Recorded request'));

    openQuickEntry('merchandise-sale');
    renderWithProviders(<QuickEntryHost selectedStation={station} />, { queryClient: qc });
    const qty = await screen.findByPlaceholderText('Qty (PCS)');
    fireEvent.change(qty, { target: { value: '2' } });
    if (count === 2) {
      expect(screen.getByRole('option', { name: '20261009-2 · Day · DU2' })).toBeTruthy();
      fireEvent.change(screen.getByRole('combobox', { name: 'Target shift' }), {
        target: { value: 'shift-2' },
      });
      expect(screen.queryByRole('option', { name: 'Ravi' })).toBeNull();
      expect(screen.getByRole('combobox', { name: 'Sold by' })).toHaveProperty('value', 'counter');
    } else {
      expect(screen.queryByRole('combobox', { name: 'Target shift' })).toBeNull();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Record Sale' }));
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        expect.objectContaining({
          shiftId: `shift-${count}`,
          attendantId: count === 2 ? 'counter' : 'seller-1',
          lines: [expect.objectContaining({ quantity: 2 })],
        }),
        expect.anything(),
      ),
    );
  });
});
