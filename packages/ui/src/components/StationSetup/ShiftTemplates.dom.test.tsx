// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ShiftTemplate } from '@pump/shared';
import { renderWithProviders } from '../../test/renderWithProviders.js';

/**
 * The three-shift pre-fill (#591) plus edit / deactivate and 12-hour AM/PM
 * entry/display (#884).
 */
const createTemplates = vi.fn();
const createTemplate = vi.fn();
const updateTemplate = vi.fn();
const invalidateOperational = vi.fn(() => Promise.resolve());
let currentTemplates: ShiftTemplate[] = [];

vi.mock('../../services/cloud.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  CloudShiftTemplateService: class {
    createTemplates = (...a: unknown[]) => createTemplates(...a);
    createTemplate = (...a: unknown[]) => createTemplate(...a);
    updateTemplate = (...a: unknown[]) => updateTemplate(...a);
  },
}));

vi.mock('../../query/hooks.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useShiftTemplates: () => ({ data: currentTemplates, isPending: false }),
  useInvalidateOperational: () => invalidateOperational,
}));

const { ShiftTemplates } = await import('./ShiftTemplates.js');

const MORNING: ShiftTemplate = {
  id: 'tpl-1',
  organizationId: 'org-1',
  name: 'Morning Shift',
  startTime: '06:00',
  endTime: '14:00',
  isActive: true,
};

const NIGHT: ShiftTemplate = {
  id: 'tpl-2',
  organizationId: 'org-1',
  name: 'Night Shift',
  startTime: '22:00',
  endTime: '06:00',
  isActive: false,
};

const prefill = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Pre-fill default shifts' }));

describe('ShiftTemplates — pre-filling the default shifts', () => {
  beforeEach(() => {
    currentTemplates = [];
  });

  afterEach(() => {
    cleanup();
    createTemplates.mockReset();
    createTemplate.mockReset();
    updateTemplate.mockReset();
    invalidateOperational.mockReset().mockResolvedValue(undefined);
  });

  it('creates all three shifts in one keyed request', async () => {
    createTemplates.mockResolvedValue([]);
    renderWithProviders(<ShiftTemplates />);
    prefill();

    await waitFor(() => expect(createTemplates).toHaveBeenCalledTimes(1));
    expect(createTemplates).toHaveBeenCalledWith(
      [
        { name: 'Morning Shift', startTime: '06:00', endTime: '14:00', isActive: true },
        { name: 'Evening Shift', startTime: '14:00', endTime: '22:00', isActive: true },
        { name: 'Night Shift', startTime: '22:00', endTime: '06:00', isActive: true },
      ],
      { idempotencyKey: expect.any(String) },
    );
    expect(createTemplate).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByText('Default shifts created.')).toBeDefined());
    // Shift open reads templates through shift status, an operational query.
    expect(invalidateOperational).toHaveBeenCalledTimes(1);
  });

  it('retries a dropped pre-fill under the same key', async () => {
    createTemplates.mockRejectedValueOnce(new Error('Network down')).mockResolvedValueOnce([]);
    renderWithProviders(<ShiftTemplates />);
    prefill();
    await waitFor(() => expect(screen.getByText(/Network down/i)).toBeDefined());
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: 'Pre-fill default shifts' }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    prefill();

    await waitFor(() => expect(createTemplates).toHaveBeenCalledTimes(2));
    const keyOf = (n: number) =>
      (createTemplates.mock.calls[n][1] as { idempotencyKey: string }).idempotencyKey;
    expect(keyOf(1)).toBe(keyOf(0));
  });
});

describe('ShiftTemplates — 12h display, edit, and deactivate (#884)', () => {
  beforeEach(() => {
    currentTemplates = [MORNING, NIGHT];
  });

  afterEach(() => {
    cleanup();
    createTemplate.mockReset();
    updateTemplate.mockReset();
    invalidateOperational.mockReset().mockResolvedValue(undefined);
  });

  it('shows operating hours in 12-hour AM/PM format', () => {
    renderWithProviders(<ShiftTemplates />);
    expect(screen.getByText('06:00 AM – 02:00 PM')).toBeDefined();
    expect(screen.getByText('10:00 PM – 06:00 AM')).toBeDefined();
  });

  it('opens an edit drawer pre-filled with 12h times and saves updates with an idempotency key', async () => {
    updateTemplate.mockResolvedValue({
      ...MORNING,
      name: 'Extended Morning',
      endTime: '18:00',
    });
    renderWithProviders(<ShiftTemplates />);

    fireEvent.click(screen.getByText('Morning Shift'));

    const drawerTitle = await screen.findByText('Edit shift template');
    const drawer = drawerTitle.closest('.drawer-container') as HTMLElement;
    const nameInput = within(drawer).getByLabelText(/Shift name/) as HTMLInputElement;
    expect(nameInput.value).toBe('Morning Shift');
    expect((within(drawer).getByLabelText('Start time hour') as HTMLSelectElement).value).toBe(
      '06',
    );
    expect((within(drawer).getByLabelText('End time hour') as HTMLSelectElement).value).toBe('02');

    fireEvent.change(nameInput, { target: { value: 'Extended Morning' } });
    fireEvent.change(within(drawer).getByLabelText('End time hour'), { target: { value: '06' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(updateTemplate).toHaveBeenCalledTimes(1));
    expect(updateTemplate).toHaveBeenCalledWith(
      'tpl-1',
      { name: 'Extended Morning', startTime: '06:00', endTime: '18:00', isActive: true },
      { idempotencyKey: expect.any(String) },
    );
    await waitFor(() => expect(screen.getByText('Shift template updated.')).toBeDefined());
    expect(invalidateOperational).toHaveBeenCalledTimes(1);
  });

  it('deactivates a template by saving isActive: false', async () => {
    updateTemplate.mockResolvedValue({ ...MORNING, isActive: false });
    renderWithProviders(<ShiftTemplates />);

    fireEvent.click(screen.getByText('Morning Shift'));
    const drawerTitle = await screen.findByText('Edit shift template');
    const drawer = drawerTitle.closest('.drawer-container') as HTMLElement;
    const activeSwitch = within(drawer).getByRole('switch', { name: /Active/ });
    expect((activeSwitch as HTMLInputElement).checked).toBe(true);

    fireEvent.click(activeSwitch);
    expect((activeSwitch as HTMLInputElement).checked).toBe(false);
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(updateTemplate).toHaveBeenCalledTimes(1));
    expect(updateTemplate).toHaveBeenCalledWith(
      'tpl-1',
      { name: 'Morning Shift', startTime: '06:00', endTime: '14:00', isActive: false },
      { idempotencyKey: expect.any(String) },
    );
    await waitFor(() => expect(screen.getByText('Shift template deactivated.')).toBeDefined());
    expect(invalidateOperational).toHaveBeenCalledTimes(1);
  });

  it('retries a failed edit under the same idempotency key', async () => {
    updateTemplate
      .mockRejectedValueOnce(new Error('Temporary outage'))
      .mockResolvedValueOnce(MORNING);
    renderWithProviders(<ShiftTemplates />);

    fireEvent.click(screen.getByText('Morning Shift'));
    const drawerTitle = await screen.findByText('Edit shift template');
    const drawer = drawerTitle.closest('.drawer-container') as HTMLElement;
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(screen.getByText(/Temporary outage/i)).toBeDefined());

    fireEvent.click(within(drawer).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateTemplate).toHaveBeenCalledTimes(2));
    const keyOf = (n: number) =>
      (updateTemplate.mock.calls[n][2] as { idempotencyKey: string }).idempotencyKey;
    expect(keyOf(1)).toBe(keyOf(0));
  });

  it('uses TimeInput in the Add drawer and sends canonical HH:MM', async () => {
    createTemplate.mockResolvedValue({ ...MORNING, id: 'tpl-3' });
    renderWithProviders(<ShiftTemplates createRequest={Date.now()} onCreateHandled={() => {}} />);

    const drawerTitle = await screen.findByText('Add shift template');
    const drawer = drawerTitle.closest('.drawer-container') as HTMLElement;
    fireEvent.change(within(drawer).getByLabelText(/Shift name/), {
      target: { value: 'Night Owl' },
    });
    const startGroup = within(drawer).getByRole('group', { name: 'Start time' });
    fireEvent.change(within(startGroup).getByLabelText('Start time hour'), {
      target: { value: '12' },
    });
    fireEvent.click(within(startGroup).getByRole('radio', { name: 'AM' }));
    fireEvent.click(within(drawer).getByRole('button', { name: 'Create shift' }));

    await waitFor(() => expect(createTemplate).toHaveBeenCalledTimes(1));
    expect(createTemplate).toHaveBeenCalledWith(
      { name: 'Night Owl', startTime: '00:00', endTime: '06:00', isActive: true },
      { idempotencyKey: expect.any(String) },
    );
    expect(invalidateOperational).toHaveBeenCalledTimes(1);
  });

  it('does not open the edit drawer when canManage is false', () => {
    renderWithProviders(<ShiftTemplates canManage={false} />);
    fireEvent.click(screen.getByText('Morning Shift'));
    expect(screen.queryByText('Edit shift template')).toBeNull();
  });

  it('shows updated toast (not deactivated) when editing an already-inactive template', async () => {
    updateTemplate.mockResolvedValue({ ...NIGHT, name: 'Late Night Shift' });
    renderWithProviders(<ShiftTemplates />);

    fireEvent.click(screen.getByText('Night Shift'));
    const drawerTitle = await screen.findByText('Edit shift template');
    const drawer = drawerTitle.closest('.drawer-container') as HTMLElement;
    fireEvent.change(within(drawer).getByLabelText(/Shift name/), {
      target: { value: 'Late Night Shift' },
    });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(updateTemplate).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText('Shift template updated.')).toBeDefined());
    expect(screen.queryByText('Shift template deactivated.')).toBeNull();
  });

  it('shows inline validation error when shift name is blank', async () => {
    renderWithProviders(<ShiftTemplates />);

    fireEvent.click(screen.getByText('Morning Shift'));
    const drawerTitle = await screen.findByText('Edit shift template');
    const drawer = drawerTitle.closest('.drawer-container') as HTMLElement;
    fireEvent.change(within(drawer).getByLabelText(/Shift name/), { target: { value: '   ' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save changes' }));

    expect(await within(drawer).findByText('Shift name is required')).toBeDefined();
    expect(updateTemplate).not.toHaveBeenCalled();
  });
});
