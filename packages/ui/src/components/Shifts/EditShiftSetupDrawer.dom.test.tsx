// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  createTestQueryClient,
  muteExpectedConsoleErrors,
  renderWithProviders,
} from '../../test/renderWithProviders.js';

const updateShiftSetup = vi.fn();
vi.mock('../../services/cloud.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const Base = actual.CloudShiftService as new () => object;
  return {
    ...actual,
    CloudShiftService: class extends Base {
      updateShiftSetup = (...a: unknown[]) => updateShiftSetup(...a);
    },
  };
});

const { EditShiftSetupDrawer } = await import('./EditShiftSetupDrawer.js');

const DISPENSERS = [
  { id: 'du-1', code: 'DU-1', name: 'Pump One' },
  { id: 'du-2', code: 'DU-2', name: 'Pump Two' },
];
const STAFF = [
  { id: 'u-1', fullName: 'Abu Huraira', role: 'Attendant' },
  { id: 'u-2', fullName: 'Ravi K', role: 'Attendant' },
];
const TERMINALS = [
  { id: 't-1', label: 'POS A', supportsCard: true, supportsUpi: true },
  { id: 't-2', label: 'POS B', supportsCard: true, supportsUpi: false },
];

const defaultShift = (over: Record<string, unknown> = {}) => ({
  id: 'shift-1',
  templateName: 'Morning',
  isZeroState: false,
  staffAssignments: [
    {
      duId: 'du-1',
      duCode: 'DU-1',
      userId: 'u-1',
      userName: 'Abu Huraira',
      openingFloat: '2000',
      activity: {
        handoverExists: true,
        creditOmcSalesCount: 4,
        merchandiseSalesCount: 0,
        totalCount: 5,
      },
    },
    {
      duId: 'du-2',
      duCode: 'DU-2',
      userId: 'u-2',
      userName: 'Ravi K',
      openingFloat: '1000',
      activity: {
        handoverExists: false,
        creditOmcSalesCount: 0,
        merchandiseSalesCount: 0,
        totalCount: 0,
      },
    },
  ],
  terminalLinks: [
    { terminalId: 't-1', duId: 'du-1', label: 'POS A' },
    { terminalId: 't-2', duId: 'du-2', label: 'POS B' },
  ],
  handovers: [
    {
      duId: 'du-1',
      terminalEntries: [{ terminalId: 't-1', duId: 'du-1', cardAmount: '1250.00', upiAmount: '0' }],
    },
  ],
  ...over,
});

const mount = (
  shift: ReturnType<typeof defaultShift>,
  busyResources?: React.ComponentProps<typeof EditShiftSetupDrawer>['busyResources'],
) => {
  const client = createTestQueryClient();
  const onClose = vi.fn();
  return {
    onClose,
    ...renderWithProviders(
      <EditShiftSetupDrawer
        isOpen
        onClose={onClose}
        stationId="st-1"
        shift={shift}
        dispensers={DISPENSERS}
        staff={STAFF}
        terminals={TERMINALS}
        busyResources={busyResources}
      />,
      { queryClient: client },
    ),
  };
};

let restoreConsole: () => void;
beforeEach(() => {
  updateShiftSetup.mockReset().mockResolvedValue({
    shiftId: 'shift-1',
    isZeroState: false,
    reason: 'Fixed typo',
    staffAssignments: [
      { duId: 'du-1', userId: 'u-1', openingFloat: 2000 },
      { duId: 'du-2', userId: 'u-2', openingFloat: 1000 },
    ],
    terminalLinks: [
      { terminalId: 't-1', duId: 'du-1' },
      { terminalId: 't-2', duId: 'du-2' },
    ],
    recalculatedHandovers: [],
    reattributedCounts: { handovers: 0, sales: 0, customerTransactions: 0 },
    updatedOpeningReadings: [],
  });
  restoreConsole = muteExpectedConsoleErrors([/not wrapped in act/, /Warning:/]);
});
afterEach(() => {
  cleanup();
  restoreConsole();
});

describe('EditShiftSetupDrawer', () => {
  it('disables resources owned by another open Shift and omits its POS from setup saves', async () => {
    const mine = { shiftId: 'shift-1', shiftLabel: '20260912-1' };
    const other = { shiftId: 'shift-2', shiftLabel: '20260912-2' };
    const ownSetup = defaultShift();
    mount(
      defaultShift({
        isZeroState: true,
        handovers: [],
        staffAssignments: ownSetup.staffAssignments.slice(0, 1),
        terminalLinks: ownSetup.terminalLinks.slice(0, 1),
      }),
      {
        duIds: { 'du-1': mine, 'du-2': other },
        attendantIds: { 'u-1': mine, 'u-2': other },
        terminalIds: { 't-1': mine, 't-2': other },
      },
    );

    expect(document.getElementById('setup-running-du-2')).toHaveProperty('disabled', true);
    expect(screen.getByRole('option', { name: /Ravi K.*In Shift 20260912-2/ })).toHaveProperty(
      'disabled',
      true,
    );
    expect(screen.getByRole('option', { name: /Abu Huraira/ })).toHaveProperty('disabled', false);
    expect(screen.queryByRole('option', { name: /POS B/ })).toBeNull();
    const shared = screen.getByRole('group', { name: 'Shift-wide POS' });
    expect(within(shared).queryByRole('button', { name: /POS B/ })).toBeNull();
    expect(within(shared).getByText('1 POS · Shift 20260912-2')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Save setup' }));
    await waitFor(() => expect(updateShiftSetup).toHaveBeenCalledTimes(1));
    expect(updateShiftSetup.mock.calls[0][1].terminalLinks).toEqual([
      { terminalId: 't-1', duId: 'du-1' },
    ]);
  });

  it('does not claim an opted-out shared terminal when saving an unrelated edit', async () => {
    const [linked] = defaultShift().terminalLinks;
    mount(defaultShift({ isZeroState: true, handovers: [], terminalLinks: [linked] }));

    expect(screen.getByRole('button', { name: /POS B/ }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    fireEvent.change(document.getElementById('setup-float-du-1')!, { target: { value: '2500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save setup' }));

    await waitFor(() => expect(updateShiftSetup).toHaveBeenCalledTimes(1));
    expect(updateShiftSetup.mock.calls[0][1]).toMatchObject({
      staffAssignments: expect.arrayContaining([expect.objectContaining({ openingFloat: 2500 })]),
      terminalLinks: [{ terminalId: 't-1', duId: 'du-1' }],
    });
  });

  it.each([true, false])(
    '%s: toggles shared terminal ownership in the submitted setup',
    async (included) => {
      const [linked, shared] = defaultShift().terminalLinks;
      mount(
        defaultShift({
          isZeroState: true,
          handovers: [],
          terminalLinks: included ? [linked, { ...shared, duId: null }] : [linked],
        }),
      );

      const toggle = screen.getByRole('button', { name: /POS B/ });
      expect(toggle.getAttribute('aria-pressed')).toBe(String(included));
      fireEvent.click(toggle);
      expect(toggle.getAttribute('aria-pressed')).toBe(String(!included));
      fireEvent.click(screen.getByRole('button', { name: 'Save setup' }));

      await waitFor(() => expect(updateShiftSetup).toHaveBeenCalledTimes(1));
      const linkedPayload = { terminalId: 't-1', duId: 'du-1' };
      expect(updateShiftSetup.mock.calls[0][1].terminalLinks).toEqual(
        included ? [linkedPayload] : [linkedPayload, { terminalId: 't-2', duId: null }],
      );
    },
  );

  it('allows submitting without a reason in zero state', async () => {
    const { onClose } = mount(
      defaultShift({
        isZeroState: true,
        handovers: [],
        staffAssignments: [
          {
            duId: 'du-1',
            duCode: 'DU-1',
            userId: 'u-1',
            userName: 'Abu Huraira',
            openingFloat: '20000',
          },
          { duId: 'du-2', duCode: 'DU-2', userId: 'u-2', userName: 'Ravi K', openingFloat: '1000' },
        ],
      }),
    );

    const floatInput = document.getElementById('setup-float-du-1') as HTMLInputElement;
    fireEvent.change(floatInput, { target: { value: '2000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save setup' }));

    await waitFor(() => expect(updateShiftSetup).toHaveBeenCalledTimes(1));
    const [shiftId, payload] = updateShiftSetup.mock.calls[0];
    expect(shiftId).toBe('shift-1');
    expect(payload.reason).toBeNull();
    expect(payload.staffAssignments[0]).toMatchObject({ duId: 'du-1', openingFloat: 2000 });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('requires a reason once the shift has activity', async () => {
    mount(defaultShift({ isZeroState: false }));
    fireEvent.click(screen.getByRole('button', { name: 'Save setup' }));

    expect(
      screen.getByText('A reason is required once the shift has recorded activity.'),
    ).toBeDefined();
    expect(updateShiftSetup).not.toHaveBeenCalled();
  });

  it('requires explicit confirmation before re-attributing existing DU records', async () => {
    mount(defaultShift({ isZeroState: false }));
    const du1 = within(screen.getByRole('group', { name: /DU-1/ }));
    fireEvent.change(du1.getByLabelText(/Attendant/i), { target: { value: 'u-2' } });

    expect(
      screen.getByText(
        /1 handover and 4 credit\/OMC sales will be re-attributed from Abu Huraira to Ravi K\./,
      ),
    ).toBeDefined();

    const saveBtn = screen.getByRole('button', { name: 'Save setup' }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText(/Reason/i), {
      target: { value: 'Wrong attendant picked at open' },
    });
    fireEvent.click(
      screen.getByLabelText(/I understand and confirm re-attributing these records/i),
    );
    expect(saveBtn.disabled).toBe(false);

    fireEvent.click(saveBtn);
    await waitFor(() => expect(updateShiftSetup).toHaveBeenCalledTimes(1));
    expect(updateShiftSetup.mock.calls[0][1]).toMatchObject({
      reason: 'Wrong attendant picked at open',
      reattributeRecords: true,
    });
  });

  it('disables detaching/moving a terminal with non-zero handover entries while keeping clean terminals editable', () => {
    mount(defaultShift());

    const du1 = within(screen.getByRole('group', { name: /DU-1/ }));
    // POS A has non-zero entries -> no detach button, lock icon shown.
    expect(du1.queryByRole('button', { name: /Detach POS A/i })).toBeNull();
    expect(du1.getByLabelText(/Locked due to saved handover entries/i)).toBeDefined();

    const du2 = within(screen.getByRole('group', { name: /DU-2/ }));
    // Moving POS A to DU-2 is disabled in the Attach POS select.
    const posAOption = du2
      .getByLabelText(/Attach POS/i)
      .querySelector('option[value="t-1"]') as HTMLOptionElement;
    expect(posAOption.disabled).toBe(true);
    // POS B has no entries -> can still be detached.
    expect(du2.getByRole('button', { name: /Detach POS B/i })).toBeDefined();
  });

  it('surfaces API validation errors clearly', async () => {
    updateShiftSetup.mockRejectedValueOnce(new Error('Terminal has declared entries'));
    mount(defaultShift({ isZeroState: false }));

    fireEvent.change(screen.getByLabelText(/Reason/i), { target: { value: 'Move terminal' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save setup' }));

    await waitFor(() => expect(screen.getByText('Terminal has declared entries')).toBeDefined());
  });

  describe('per-shift DU toggle (#848)', () => {
    it('allows turning off an untouched active DU and detaches its terminal', async () => {
      mount(defaultShift({ isZeroState: false }));

      const du1Switch = document.getElementById('setup-running-du-1') as HTMLInputElement;
      const du2Switch = document.getElementById('setup-running-du-2') as HTMLInputElement;
      // DU-1 has recorded activity -> disabled.
      expect(du1Switch.disabled).toBe(true);
      // DU-2 is untouched -> enabled.
      expect(du2Switch.disabled).toBe(false);

      fireEvent.click(du2Switch);
      fireEvent.change(screen.getByLabelText(/Reason/i), {
        target: { value: 'Closing DU-2 for low traffic' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save setup' }));

      await waitFor(() => expect(updateShiftSetup).toHaveBeenCalledTimes(1));
      expect(updateShiftSetup.mock.calls[0][1]).toMatchObject({
        reason: 'Closing DU-2 for low traffic',
        staffAssignments: [{ duId: 'du-1', userId: 'u-1', openingFloat: 2000 }],
        terminalLinks: [{ terminalId: 't-1', duId: 'du-1' }],
      });
    });

    it('allows activating a previously skipped DU mid-shift and assigning an attendant', async () => {
      mount(
        defaultShift({
          isZeroState: true,
          staffAssignments: [
            {
              duId: 'du-1',
              duCode: 'DU-1',
              userId: 'u-1',
              userName: 'Abu Huraira',
              openingFloat: '2000',
              activity: {
                handoverExists: false,
                creditOmcSalesCount: 0,
                merchandiseSalesCount: 0,
                totalCount: 0,
              },
            },
          ],
          terminalLinks: [{ terminalId: 't-1', duId: 'du-1', label: 'POS A' }],
          handovers: [],
        }),
      );

      const du2Switch = document.getElementById('setup-running-du-2') as HTMLInputElement;
      expect(du2Switch.checked).toBe(false);

      fireEvent.click(du2Switch);
      const du2Select = document.getElementById('setup-attendant-du-2') as HTMLSelectElement;
      fireEvent.change(du2Select, { target: { value: 'u-2' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save setup' }));

      await waitFor(() => expect(updateShiftSetup).toHaveBeenCalledTimes(1));
      expect(updateShiftSetup.mock.calls[0][1]).toMatchObject({
        staffAssignments: [
          { duId: 'du-1', userId: 'u-1', openingFloat: 2000 },
          { duId: 'du-2', userId: 'u-2', openingFloat: 0 },
        ],
      });
    });
  });

  describe('first-shift opening readings', () => {
    it('hides the opening readings section when every nozzle has a prior closed shift or lacks the flag', () => {
      mount(
        defaultShift({
          nozzleReadings: [
            {
              id: 'nr-1',
              nozzleId: 'n-1',
              nozzleName: 'N1',
              duId: 'du-1',
              openingReading: '100.000',
              closingReading: '110.000',
              testingVolume: '0.000',
              hasPriorClosedShift: true,
            },
            {
              id: 'nr-2',
              nozzleId: 'n-2',
              nozzleName: 'N2',
              duId: 'du-2',
              openingReading: '200.000',
              closingReading: '200.000',
              testingVolume: '0.000',
            },
          ],
        }),
      );
      expect(screen.queryByRole('group', { name: 'First-shift opening readings' })).toBeNull();
    });

    it('shows editable first-shift openings, validates closing - testing, and submits only changed nozzles', async () => {
      mount(
        defaultShift({
          nozzleReadings: [
            {
              id: 'nr-3',
              nozzleId: 'n-3',
              nozzleName: 'N3',
              productCode: 'HSD',
              unit: 'L',
              duId: 'du-1',
              openingReading: '755053.000',
              closingReading: '755116.620',
              testingVolume: '10.000',
              hasPriorClosedShift: false,
            },
            {
              id: 'nr-4',
              nozzleId: 'n-4',
              nozzleName: 'N4',
              productCode: 'HSD',
              unit: 'L',
              duId: 'du-1',
              openingReading: '919290.000',
              closingReading: '919702.960',
              testingVolume: '10.000',
              hasPriorClosedShift: false,
            },
          ],
        }),
      );

      const n3 = document.getElementById('setup-opening-n-3') as HTMLInputElement;
      const n4 = document.getElementById('setup-opening-n-4') as HTMLInputElement;
      expect(n3.value).toBe('755053');
      expect(n4.value).toBe('919290');
      expect(n3.getAttribute('step')).toBe('0.001');
      expect(screen.getByText(/Saved handovers recalculate on save/i)).toBeDefined();

      // Above closing - testing blocks submit
      fireEvent.change(n3, { target: { value: '755110' } });
      expect(screen.getByText(/Leaves less than testing volume \(10\.000 L\)/i)).toBeDefined();
      expect(
        (screen.getByRole('button', { name: 'Save setup' }) as HTMLButtonElement).disabled,
      ).toBe(true);

      // Valid correction sends only the changed nozzle
      fireEvent.change(n3, { target: { value: '755053.26' } });
      fireEvent.change(document.getElementById('setup-reason-shift-1') as HTMLTextAreaElement, {
        target: { value: 'Missing decimal digits' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save setup' }));

      await waitFor(() => expect(updateShiftSetup).toHaveBeenCalledTimes(1));
      expect(updateShiftSetup.mock.calls[0][1]).toMatchObject({
        reason: 'Missing decimal digits',
        openingReadings: [{ nozzleId: 'n-3', openingReading: 755053.26 }],
      });
    });

    it('lets an untouched zero-state first-shift opening reading increase above its initial closing', async () => {
      mount(
        defaultShift({
          isZeroState: true,
          handovers: [],
          nozzleReadings: [
            {
              id: 'nr-1',
              nozzleId: 'n-1',
              nozzleName: 'N1',
              productCode: 'MS',
              unit: 'L',
              duId: 'du-1',
              openingReading: '755053.000',
              closingReading: '755053.000',
              testingVolume: '0.000',
              hasPriorClosedShift: false,
            },
          ],
        }),
      );

      const n1 = document.getElementById('setup-opening-n-1') as HTMLInputElement;
      fireEvent.change(n1, { target: { value: '755053.26' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save setup' }));

      await waitFor(() => expect(updateShiftSetup).toHaveBeenCalledTimes(1));
      expect(updateShiftSetup.mock.calls[0][1]).toMatchObject({
        openingReadings: [{ nozzleId: 'n-1', openingReading: 755053.26 }],
      });
    });
  });
});
