// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import {
  createTestQueryClient,
  muteExpectedConsoleErrors,
  renderWithProviders,
} from '../../test/renderWithProviders.js';

const cancelShift = vi.fn();
vi.mock('../../services/cloud.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const Base = actual.CloudShiftService as new () => object;
  return {
    ...actual,
    CloudShiftService: class extends Base {
      cancelShift = (...a: unknown[]) => cancelShift(...a);
    },
  };
});

const { CancelShiftDrawer } = await import('./CancelShiftDrawer.js');

const SNAPSHOT = {
  shiftTemplateId: 'tpl-2',
  businessDate: '2026-10-14',
  staffAssignments: [{ duId: 'du-1', userId: 'u-1', openingFloat: 2000 }],
  terminalLinks: [{ terminalId: 't-1', duId: 'du-1' }],
};

let restoreConsole: () => void;
beforeEach(() => {
  cancelShift.mockReset().mockResolvedValue({
    shift: {
      id: 'shift-1',
      status: 'CANCELLED',
      cancelledAt: '2026-10-14T10:00:00Z',
      cancelledBy: 'u-mgr',
      cancelReason: 'Wrong template',
    },
    setupSnapshot: SNAPSHOT,
  });
  restoreConsole = muteExpectedConsoleErrors([/not wrapped in act/, /Warning:/]);
});
afterEach(() => {
  cleanup();
  restoreConsole();
});

describe('CancelShiftDrawer', () => {
  it('requires a mandatory reason before calling cancelShift', () => {
    const onCancelled = vi.fn();
    renderWithProviders(
      <CancelShiftDrawer
        isOpen
        onClose={vi.fn()}
        stationId="st-1"
        shiftId="shift-1"
        templateName="Morning"
        onCancelled={onCancelled}
        onReopenWithSnapshot={vi.fn()}
      />,
      { queryClient: createTestQueryClient() },
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cancel shift' }));
    expect(screen.getByText('A reason is required to cancel a shift.')).toBeDefined();
    expect(cancelShift).not.toHaveBeenCalled();
  });

  it('cancels the shift and invokes onCancelled', async () => {
    const onCancelled = vi.fn();
    const onClose = vi.fn();
    renderWithProviders(
      <CancelShiftDrawer
        isOpen
        onClose={onClose}
        stationId="st-1"
        shiftId="shift-1"
        templateName="Morning"
        onCancelled={onCancelled}
        onReopenWithSnapshot={vi.fn()}
      />,
      { queryClient: createTestQueryClient() },
    );

    fireEvent.change(screen.getByLabelText(/Reason/i), { target: { value: 'Opened by mistake' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel shift' }));

    await waitFor(() => expect(cancelShift).toHaveBeenCalledTimes(1));
    expect(cancelShift.mock.calls[0][0]).toBe('shift-1');
    expect(cancelShift.mock.calls[0][1]).toEqual({ reason: 'Opened by mistake' });
    await waitFor(() => expect(onCancelled).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('cancels and returns setupSnapshot to onReopenWithSnapshot for Cancel & Re-open', async () => {
    const onReopenWithSnapshot = vi.fn();
    const onCancelled = vi.fn();
    renderWithProviders(
      <CancelShiftDrawer
        isOpen
        onClose={vi.fn()}
        stationId="st-1"
        shiftId="shift-1"
        templateName="Morning"
        onCancelled={onCancelled}
        onReopenWithSnapshot={onReopenWithSnapshot}
      />,
      { queryClient: createTestQueryClient() },
    );

    fireEvent.change(screen.getByLabelText(/Reason/i), { target: { value: 'Wrong template' } });
    fireEvent.click(screen.getByRole('button', { name: /Cancel & Re-open/i }));

    await waitFor(() => expect(onReopenWithSnapshot).toHaveBeenCalledWith(SNAPSHOT));
    expect(onCancelled).not.toHaveBeenCalled();
  });

  it('surfaces API errors clearly inside the drawer', async () => {
    cancelShift.mockRejectedValueOnce(new Error('Cannot cancel shift with recorded activity'));
    renderWithProviders(
      <CancelShiftDrawer
        isOpen
        onClose={vi.fn()}
        stationId="st-1"
        shiftId="shift-1"
        templateName="Morning"
        onCancelled={vi.fn()}
        onReopenWithSnapshot={vi.fn()}
      />,
      { queryClient: createTestQueryClient() },
    );

    fireEvent.change(screen.getByLabelText(/Reason/i), { target: { value: 'Wrong template' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel shift' }));

    await waitFor(() =>
      expect(screen.getByText('Cannot cancel shift with recorded activity')).toBeDefined(),
    );
  });
});
