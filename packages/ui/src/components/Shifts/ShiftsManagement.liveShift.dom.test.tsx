// @vitest-environment jsdom
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  createTestQueryClient,
  muteExpectedConsoleErrors,
  renderWithProviders,
} from '../../test/renderWithProviders.js';
import { __resetNavIntentForTests } from '../../nav-intent/store.js';
import { closeQuickEntry, useQuickEntry } from '../../quick-entry/store.js';

/**
 * The Shifts page on the Page Frame (#533): Live shift layout B, the header
 * actions shared by every tab, and the idle state. The figures themselves are
 * pinned in liveShiftModel.test.ts; these pin what each role sees.
 */
const stationDay = vi.hoisted(() => ({ current: '2026-10-14' }));
vi.mock('../../hooks/useStationBusinessDate.js', () => ({
  useStationBusinessDate: () => stationDay.current,
}));

const openShift = vi.fn();
const getShiftStatus = vi.fn();
const closeShift = vi.fn();
const cancelShift = vi.fn();
vi.mock('../../services/cloud.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const Base = actual.CloudShiftService as new () => object;
  return {
    ...actual,
    CloudShiftService: class extends Base {
      openShift = (...a: unknown[]) => openShift(...a);
      getShiftStatus = (...a: unknown[]) => getShiftStatus(...a);
      closeShift = (...a: unknown[]) => closeShift(...a);
      cancelShift = (...a: unknown[]) => cancelShift(...a);
    },
  };
});

const { ShiftsManagement } = await import('./ShiftsManagement.js');
const { queryKeys } = await import('../../query/hooks.js');
const { patchShiftStatusWithHandover } = await import('../../query/handoverMutation.js');

const STATION = {
  id: 'st-1',
  name: 'Kozhikode NH-66',
  settings: { timezone: 'Asia/Kolkata', business_day_starts_at: '06:00' },
} as never;

const reading = (id: string, duId: string, opening: number, closing: number) => ({
  nozzleId: id,
  nozzleName: id.toUpperCase(),
  duId,
  duCode: duId.toUpperCase(),
  productId: 'p-ms',
  productName: 'Petrol',
  unit: 'L',
  openingReading: String(opening),
  closingReading: String(closing),
  unitPrice: '100.00',
});

const activeShift = {
  id: 'sh-1',
  businessDayId: 'bd-1',
  businessDate: '2026-10-14',
  templateName: 'Evening',
  openedAt: '2026-10-14T08:30:00.000Z',
  openedByName: 'Anita',
  scheduledStartTime: '14:00',
  scheduledEndTime: '22:00',
  nozzleReadings: [reading('n1', 'du1', 100, 150), reading('n2', 'du2', 200, 200)],
  staffAssignments: [
    { userId: 'u1', userName: 'Ravi', duId: 'du1', duCode: 'DU1', openingFloat: '1000' },
    { userId: 'u2', userName: 'Suresh', duId: 'du2', duCode: 'DU2', openingFloat: '1000' },
  ],
  handovers: [
    {
      id: 'h1',
      userId: 'u1',
      duId: 'du1',
      cashHandedOver: '4000.00',
      cardHandedOver: '1120.00',
      upiHandedOver: '0',
      creditHandedOver: '0',
      varianceAmount: '120.00',
      cashDrops: '0',
      createdAt: '2026-10-14T14:00:00.000Z',
    },
  ],
  terminalLinks: [],
  merchandiseHandovers: [],
  merchandiseSales: [],
  reconciliation: { openingFloat: 2000, cashSales: 3000, handoverCashDrops: 0, drawers: [] },
};

const seed = (shift: unknown, lastShiftId = 'sh-0', overrides: Record<string, unknown> = {}) => {
  const client = createTestQueryClient();
  client.setQueryData(queryKeys.shiftStatus('st-1', false), {
    activeShifts: shift ? [shift] : [],
    lastShift: shift
      ? null
      : {
          id: lastShiftId,
          templateName: 'Morning',
          businessDate: '2026-10-14',
          shiftSequence: 1,
          closedAt: '2026-10-14T08:32:00.000Z',
          closedByName: 'Anita',
        },
    lastShiftSummary: { shiftId: 'sh-0', snapshotData: { cashVariance: 0 } },
    templates: [
      { id: 't1', name: 'Morning', startTime: '06:00', endTime: '14:00' },
      { id: 't2', name: 'Evening', startTime: '14:00', endTime: '22:00' },
    ],
    nozzles: [],
    staff: [{ id: 'u1', fullName: 'Ravi' }],
    dispensers: [{ id: 'du1', code: 'DU1' }],
    terminals: [],
    ...overrides,
  });
  client.setQueryData(queryKeys.shiftTransactions('sh-1'), {});
  client.setQueryData(queryKeys.inventoryStatus('st-1'), []);
  client.setQueryData(queryKeys.dssrPreview('st-1', '2026-10-14'), null);
  client.setQueryData(queryKeys.businessDayStatus('st-1', '2026-10-14'), {
    requestedState: 'OPEN',
    openBusinessDays: [{ id: 'bd-1', businessDate: '2026-10-14' }],
  });
  client.setQueryData(queryKeys.merchandiseHandovers('sh-1'), []);
  client.setQueryData(queryKeys.merchandiseSales('sh-1'), []);
  return client;
};

const mount = (
  role: 'Owner' | 'Manager' | 'Staff' | 'Accountant',
  shift: unknown = activeShift,
) => {
  const client = seed(shift);
  return renderWithProviders(
    <ShiftsManagement
      selectedStation={STATION}
      userRole={role}
      userName="Anita"
      onNavigate={vi.fn()}
    />,
    { queryClient: client },
  );
};

let restoreConsole: () => void;
beforeEach(() => {
  openShift.mockReset();
  getShiftStatus.mockReset();
  closeShift.mockReset();
  cancelShift.mockReset();
  sessionStorage.clear();
  stationDay.current = '2026-10-14';
  // 17:30 IST on the shift's day: before its 22:00 scheduled end.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-14T12:00:00.000Z'));
  __resetNavIntentForTests();
  closeQuickEntry();
  restoreConsole = muteExpectedConsoleErrors([/not wrapped in act/, /Warning:/]);
});
afterEach(() => {
  cleanup();
  restoreConsole();
  vi.useRealTimers();
});

describe('Shifts page frame (#533)', () => {
  it('titles the page Shifts with Live shift · Business days · History', () => {
    mount('Manager');
    expect(screen.getByRole('heading', { name: 'Shifts' })).toBeDefined();
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(tabs.join(' ')).toMatch(/Live shift.*Business days.*History/);
  });

  it('offers Record and Close shift as the one primary while a shift is open', () => {
    mount('Manager');
    expect(screen.getByRole('button', { name: /^Record$/ })).toBeDefined();
    expect(screen.getByRole('button', { name: /Close shift/ })).toBeDefined();
  });

  it('keeps the Product sale hotkey (M) on the Live shift tab', () => {
    mount('Manager');
    fireEvent.keyDown(window, { key: 'm' });
    // The quick-entry store is global: read it through a probe.
    const Probe = () => <span data-testid="qe">{useQuickEntry().type ?? ''}</span>;
    renderWithProviders(<Probe />);
    expect(screen.getByTestId('qe').textContent).toBe('merchandise-sale');
  });

  it('hides Live shift and Close shift from an Accountant, as before', () => {
    mount('Accountant');
    expect(screen.queryByRole('tab', { name: /Live shift/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Close shift/ })).toBeNull();
  });
});

describe('Live shift, layout B', () => {
  it('shows the shift bar: Live, the scheduled end and the handover count', () => {
    mount('Manager');
    const bar = screen.getByTestId('live-shift-bar');
    expect(within(bar).getByText('Live')).toBeDefined();
    expect(bar.textContent).toMatch(/Scheduled end\s*10:00 pm/);
    expect(bar.textContent).toMatch(/Handovers\s*1 of 2/);
  });

  it('shows Staff the drawer variance tile and each drawer’s variance (owner decision)', () => {
    mount('Staff');
    const tile = screen.getByText('Drawer variance').closest('[data-alert]') as HTMLElement;
    expect(tile.getAttribute('data-alert')).toBe('warning');
    expect(tile.textContent).toContain('+₹120.00');
    const table = screen.getByRole('table', { name: 'Nozzle readings' });
    expect(within(table).getByText('+₹120.00')).toBeDefined();
  });

  it('says in the Sales hint what the fuel figure leaves out, in the total row’s words', () => {
    mount('Manager');
    const sales = screen.getByText('Sales').closest('[title]')!;
    expect(sales.textContent).toContain('Excl. DU2, not handed over · Fuel');
  });

  it('groups the readings by drawer, each with its handover button', () => {
    mount('Manager');
    const table = screen.getByRole('table', { name: 'Nozzle readings' });
    expect(within(table).getByText('DU1 · Ravi')).toBeDefined();
    expect(within(table).getByRole('button', { name: 'View handover' })).toBeDefined();
    expect(within(table).getByRole('button', { name: 'Record handover' })).toBeDefined();
    expect(within(table).getByText('Total excl. DU2, not handed over')).toBeDefined();
  });

  it('lists every attendant under Product sales, in GLOSSARY words', () => {
    mount('Manager');
    const section = screen.getByRole('region', { name: 'Product sales' });
    expect(within(section).getByText('Ravi')).toBeDefined();
    expect(within(section).getByText('Suresh')).toBeDefined();
    expect(section.textContent).not.toMatch(/merchandise/i);
  });

  it('lists the Before close checklist', () => {
    mount('Manager');
    const list = screen.getByRole('list', { name: 'Before close' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    expect(list.textContent).toContain('1 of 2 recorded');
  });
});

describe('Live shift with no shift open', () => {
  it('says no shift is open and offers Open shift, which shows the form', () => {
    mount('Manager', null);
    expect(screen.getByText('No shift open')).toBeDefined();
    expect(
      screen.getByText(/Morning \(20261014-1\) closed 14 Oct 2026, 02:02 pm by Anita, balanced/),
    ).toBeDefined();
    expect(screen.getByRole('button', { name: /View last shift summary/ })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /Open shift/ }));
    expect(screen.getByText('Shift details')).toBeDefined();
    // The form's own submit is the primary now; the header has none.
    expect(screen.queryByRole('button', { name: /^Open shift$/ })).toBeNull();
  });
});

describe('concurrent Shifts', () => {
  const first = { ...activeShift, shiftSequence: 1, duCodes: ['DU1'] };
  const second = {
    ...activeShift,
    id: 'sh-2',
    shiftSequence: 2,
    duCodes: ['DU2'],
    nozzleReadings: [reading('n2', 'du2', 200, 200)],
    staffAssignments: [activeShift.staffAssignments[1]],
    handovers: [],
  };
  const owner = { shiftId: first.id, shiftLabel: '20261014-1' };
  const dispensers = [
    { id: 'du1', code: 'DU1' },
    { id: 'du2', code: 'DU2' },
  ];
  const renderPage = (overrides: Record<string, unknown>) =>
    renderWithProviders(
      <ShiftsManagement
        selectedStation={STATION}
        userRole="Manager"
        userName="Anita"
        onNavigate={vi.fn()}
      />,
      { queryClient: seed(first, 'sh-0', overrides) },
    );

  it('keeps the existing live view when one Shift is using every dispenser', () => {
    renderPage({
      activeShifts: [first],
      dispensers: dispensers.slice(0, 1),
      busyResources: { duIds: { du1: owner }, attendantIds: { u1: owner }, terminalIds: {} },
    });
    expect(screen.getByTestId('live-shift-bar')).toBeDefined();
    expect(screen.getByRole('tab', { name: /Live shift/ })).toBeDefined();
    expect(screen.queryByRole('button', { name: /Open shift ·/ })).toBeNull();
  });

  it('switches the live board and close route via the top shift tabs', () => {
    const morning = { ...first, templateName: 'Morning' };
    renderPage({
      activeShifts: [morning, second],
      dispensers,
      busyResources: {
        duIds: { du1: owner, du2: { shiftId: second.id, shiftLabel: '20261014-2' } },
        attendantIds: {},
        terminalIds: {},
      },
    });
    expect(screen.getByRole('button', { name: 'Close Morning' })).toBeDefined();
    const tablist = within(screen.getByRole('tablist', { name: 'Shift views' }));
    const next = tablist.getByRole('tab', { name: /Evening.*DU2/ });
    expect(next.textContent).toContain('Evening · 20261014-2');
    fireEvent.click(next);
    expect(next.getAttribute('aria-selected')).toBe('true');
    const readings = within(screen.getByRole('table', { name: 'Nozzle readings' }));
    expect(readings.getByText('DU2 · Suresh')).toBeDefined();
    expect(readings.queryByText('DU1 · Ravi')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close Evening' }));
    expect(screen.queryByText('This shift is not open')).toBeNull();
  });

  it.each([1, 2])('offers a target Shift for drops at close with %i open Shift(s)', (count) => {
    const changeRoute = vi.fn();
    function ClosePage() {
      const [route, setRoute] = useState(`/shifts/${first.id}/close?step=cash`);
      return (
        <ShiftsManagement
          selectedStation={STATION}
          userRole="Manager"
          userName="Anita"
          onNavigate={vi.fn()}
          route={route}
          onRouteChange={(next, options) => {
            changeRoute(next, options);
            setRoute(next);
          }}
        />
      );
    }
    renderWithProviders(<ClosePage />, {
      queryClient: seed(first, 'sh-0', { activeShifts: [first, second].slice(0, count) }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add drop' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Drop from drawer' }), {
      target: { value: '' },
    });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Drop amount' }), {
      target: { value: '150' },
    });

    if (count === 1) {
      expect(screen.queryByRole('combobox', { name: 'Target shift' })).toBeNull();
    } else {
      const selector = screen.getByRole('combobox', { name: 'Target shift' });
      expect(selector).toHaveProperty('value', first.id);
      const countedCash = screen.getByLabelText('Counted office cash (float + deposited)');
      expect(countedCash).toHaveProperty('value', '');
      expect(selector).toHaveProperty('disabled', false);
      fireEvent.change(countedCash, { target: { value: '-1' } });
      expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty('disabled', true);
      expect(selector).toHaveProperty('disabled', false);
      fireEvent.change(selector, { target: { value: second.id } });
      expect(changeRoute).toHaveBeenCalledWith(`/shifts/${second.id}/close?step=cash`, {
        replace: true,
      });
      expect(screen.queryByRole('spinbutton', { name: 'Drop amount' })).toBeNull();
      fireEvent.change(screen.getByRole('combobox', { name: 'Target shift' }), {
        target: { value: first.id },
      });
    }
    expect(screen.getByRole('spinbutton', { name: 'Drop amount' })).toHaveProperty('value', '150');
  });

  it('opens the form with only idle DUs running and excludes busy resources from the request', async () => {
    openShift.mockResolvedValueOnce({ shift: { id: 'sh-2' } });
    getShiftStatus.mockReturnValue(new Promise(() => {}));
    renderPage({
      activeShifts: [first],
      dispensers,
      staff: [
        { id: 'u1', fullName: 'Ravi' },
        { id: 'u2', fullName: 'Suresh' },
      ],
      terminals: [
        { id: 'pos1', label: 'Shared POS' },
        { id: 'pos2', label: 'Idle POS' },
      ],
      busyResources: {
        duIds: { du1: owner },
        attendantIds: { u1: owner },
        terminalIds: { pos1: owner },
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open shift · DU2 idle' }));
    const busyStrip = within(
      screen.getByRole('region', { name: 'Already running in another shift' }),
    );
    expect(busyStrip.getByText('DU1')).toBeDefined();
    expect(busyStrip.getByText(/Evening \(20261014-1\)/)).toBeDefined();
    const attendant = screen.getByLabelText('Attendant');
    expect(
      (
        within(attendant).getByRole('option', {
          name: 'Ravi — In Shift 20261014-1',
        }) as HTMLOptionElement
      ).disabled,
    ).toBe(true);
    // Busy POS terminals are omitted from the dropdown and summarized in Shift-wide POS.
    expect(screen.queryByRole('option', { name: /Shared POS/ })).toBeNull();
    expect(screen.getByText('1 POS · Shift 20261014-1')).toBeTruthy();
    expect(
      (screen.getByRole('switch', { name: 'Running this shift' }) as HTMLInputElement).checked,
    ).toBe(true);
    // Idle shift-wide POS terminals default to off until explicitly selected.
    const pos2Pill = screen.getByRole('button', { name: /Idle POS/ });
    expect(pos2Pill.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(pos2Pill);
    expect(pos2Pill.getAttribute('aria-pressed')).toBe('true');

    fireEvent.change(attendant, { target: { value: 'u2' } });
    fireEvent.click(screen.getByRole('button', { name: /Start shift operations/ }));
    await waitFor(() =>
      expect(openShift).toHaveBeenCalledWith(
        expect.objectContaining({
          staffAssignments: [{ duId: 'du2', userId: 'u2', openingFloat: 0 }],
          terminalLinks: [{ terminalId: 'pos2', duId: null }],
        }),
        expect.anything(),
      ),
    );
  });
});

function assignIdleDispenser() {
  fireEvent.change(screen.getByLabelText('Attendant'), { target: { value: 'u1' } });
}

describe('opening a shift (#533 review)', () => {
  it('sends an Idempotency-Key, and a retry after a lost answer reuses it', async () => {
    openShift
      .mockRejectedValueOnce(Object.assign(new Error('Network down'), { status: undefined }))
      .mockResolvedValueOnce({ shift: { id: 'sh-new' } });
    getShiftStatus.mockResolvedValue({ activeShifts: [], templates: [] });
    mount('Manager', null);
    fireEvent.click(screen.getByRole('button', { name: /Open shift/ }));
    assignIdleDispenser();
    const start = () => screen.getByRole('button', { name: /Start shift operations/ });
    await waitFor(() => expect((start() as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(start());
    await waitFor(() => expect(openShift).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((start() as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(start());
    await waitFor(() => expect(openShift).toHaveBeenCalledTimes(2));
    const [first, second] = openShift.mock.calls;
    expect(first[0]).toMatchObject({ stationId: 'st-1', businessDate: '2026-10-14' });
    expect(first[1].idempotencyKey).toEqual(expect.any(String));
    expect(second[1].idempotencyKey).toBe(first[1].idempotencyKey);
  });

  it('keeps the key for the form’s lifetime, so an edited retry is refused, not opened twice', async () => {
    openShift
      .mockRejectedValueOnce(Object.assign(new Error('Network down'), { status: undefined }))
      .mockResolvedValueOnce({ shift: { id: 'sh-new' } });
    getShiftStatus.mockResolvedValue({ activeShifts: [], templates: [] });
    mount('Manager', null);
    fireEvent.click(screen.getByRole('button', { name: /Open shift/ }));
    assignIdleDispenser();
    const start = () => screen.getByRole('button', { name: /Start shift operations/ });
    await waitFor(() => expect((start() as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(start());
    await waitFor(() => expect(openShift).toHaveBeenCalledTimes(1));

    // The answer was lost; the operator changes the template and tries again.
    fireEvent.change(screen.getByDisplayValue(/Morning · Scheduled/), { target: { value: 't2' } });
    await waitFor(() => expect((start() as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(start());
    await waitFor(() => expect(openShift).toHaveBeenCalledTimes(2));

    const [first, second] = openShift.mock.calls;
    expect(first[0].shiftTemplateId).toBe('t1');
    expect(second[0].shiftTemplateId).toBe('t2');
    expect(second[1].idempotencyKey).toBe(first[1].idempotencyKey);
  });

  it('reports the open at once and refreshes in the background', async () => {
    openShift.mockResolvedValueOnce({ shift: { id: 'sh-new' } });
    // The refresh never answers: the screen must not wait on it.
    getShiftStatus.mockReturnValue(new Promise(() => {}));
    mount('Manager', null);
    fireEvent.click(screen.getByRole('button', { name: /Open shift/ }));
    assignIdleDispenser();
    const start = () => screen.getByRole('button', { name: /Start shift operations/ });
    await waitFor(() => expect((start() as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(start());
    // Explicit waits, not a race with the toast's own timer (#606 review 2).
    await waitFor(() => expect(openShift).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Shift opened.', {}, { timeout: 3000 })).toBeDefined();
    expect(await screen.findByLabelText('Loading the new shift')).toBeDefined();
    expect(screen.queryByText('Shift details')).toBeNull();
  });

  it("shows the server's no-rate refusal beside Open shift, and keeps the form (#630)", async () => {
    const message = 'Diesel has no rate in effect. Set a rate before opening.';
    openShift.mockRejectedValueOnce(
      Object.assign(new Error(message), {
        code: 'VALIDATION_ERROR',
        status: 400,
        details: { productIds: ['p-hsd'] },
      }),
    );
    mount('Manager', null);
    fireEvent.click(screen.getByRole('button', { name: /Open shift/ }));
    assignIdleDispenser();
    const start = () => screen.getByRole('button', { name: /Start shift operations/ });
    await waitFor(() => expect((start() as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(start());
    await waitFor(() => expect(openShift).toHaveBeenCalledTimes(1));
    const alert = await screen.findByTestId('open-shift-rate-block');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toBe(message);
    // Said once, where the operator is looking: not also as a toast.
    expect(screen.queryByText('Shift not opened')).toBeNull();
    expect(screen.getByText('Shift details')).toBeDefined();
  });

  it('follows the new Business Day at Day Start while the page stays open', async () => {
    openShift.mockResolvedValueOnce({ shift: { id: 'sh-new' } });
    getShiftStatus.mockReturnValue(new Promise(() => {}));
    const client = seed(null);
    client.setQueryData(queryKeys.businessDayStatus('st-1', '2026-10-15'), {
      requestedState: 'NOT_CREATED',
      openBusinessDays: [{ id: 'bd-1', businessDate: '2026-10-14' }],
    });
    // A new element each time: the real hook re-renders the page at Day Start.
    const page = () => (
      <ShiftsManagement
        selectedStation={STATION}
        userRole="Manager"
        userName="Anita"
        onNavigate={vi.fn()}
      />
    );
    const view = renderWithProviders(page(), { queryClient: client });
    fireEvent.click(screen.getByRole('button', { name: /Open shift/ }));
    assignIdleDispenser();

    // Day Start passes: the station's current Business Day moves on.
    stationDay.current = '2026-10-15';
    view.rerender(page());

    const start = () => screen.getByRole('button', { name: /Start shift operations/ });
    await waitFor(() => expect((start() as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(start());
    await waitFor(() => expect(openShift).toHaveBeenCalledTimes(1));
    expect(openShift.mock.calls[0][0]).toMatchObject({ businessDate: '2026-10-15' });
  });
});

describe('the last shift summary link', () => {
  it('sits in the live shift bar when a closed shift exists', () => {
    mount('Manager');
    const bar = screen.getByTestId('live-shift-bar');
    fireEvent.click(within(bar).getByRole('button', { name: /Last shift summary/ }));
    // The summary is a page of its own (#535): its back link leads to History.
    expect(screen.getByRole('link', { name: 'Back to History' })).toBeDefined();
    expect(screen.queryByRole('tab', { name: /History/ })).toBeNull();
  });
});

/** The page under a shell that keeps its route, as the desktop and console shells do. */
function Host(props: {
  initial: string;
  role?: 'Owner' | 'Manager' | 'Staff' | 'Accountant';
  onRoute: (path: string, options?: { replace?: boolean }) => void;
}) {
  const [route, setRoute] = useState(props.initial);
  return (
    <ShiftsManagement
      selectedStation={STATION}
      userRole={props.role ?? 'Manager'}
      userName="Anita"
      onNavigate={vi.fn()}
      route={route}
      onRouteChange={(next, options) => {
        const path = typeof next === 'function' ? next(route) : next;
        props.onRoute(path, options);
        setRoute(path);
      }}
    />
  );
}

const allHandedOver = {
  ...activeShift,
  handovers: [
    ...activeShift.handovers,
    {
      id: 'h2',
      userId: 'u2',
      duId: 'du2',
      cashHandedOver: '1000.00',
      cardHandedOver: '0',
      upiHandedOver: '0',
      creditHandedOver: '0',
      varianceAmount: '0',
      cashDrops: '0',
      createdAt: '2026-10-14T14:10:00.000Z',
    },
  ],
};

const host = (
  initial: string,
  opts: {
    role?: 'Owner' | 'Manager' | 'Staff' | 'Accountant';
    shift?: unknown;
    lastShiftId?: string;
    client?: ReturnType<typeof seed>;
  } = {},
) => {
  const onRoute = vi.fn();
  const view = renderWithProviders(<Host initial={initial} role={opts.role} onRoute={onRoute} />, {
    queryClient: opts.client ?? seed('shift' in opts ? opts.shift : activeShift, opts.lastShiftId),
  });
  return { ...view, onRoute };
};

describe('Close shift page (#534)', () => {
  it('Close shift opens the page at /shifts/<id>/close', () => {
    const { onRoute } = host('/shifts');
    fireEvent.click(screen.getByRole('button', { name: /^Close shift$/ }));
    expect(onRoute).toHaveBeenCalledWith('/shifts/sh-1/close', undefined);
    expect(screen.getByRole('heading', { name: 'Close Evening' })).toBeDefined();
  });

  it('keeps the step in the address, rewriting the entry as it moves', () => {
    const { onRoute } = host('/shifts/sh-1/close?step=cash');
    expect(screen.getByLabelText('Counted office cash (float + deposited)')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(onRoute).toHaveBeenLastCalledWith('/shifts/sh-1/close?step=confirm', { replace: true });
    expect(screen.getByRole('region', { name: 'Shift summary' })).toBeDefined();
  });

  it('keeps the draft across a reload, and offers Continue close at its step', () => {
    const first = host('/shifts/sh-1/close?step=cash');
    fireEvent.change(screen.getByLabelText('Counted office cash (float + deposited)'), {
      target: { value: '4800' },
    });
    first.unmount();

    host('/shifts/sh-1/close?step=cash');
    expect(
      (screen.getByLabelText('Counted office cash (float + deposited)') as HTMLInputElement).value,
    ).toBe('4800');
    cleanup();

    const { onRoute } = host('/shifts');
    fireEvent.click(screen.getByRole('button', { name: /Continue close/ }));
    expect(onRoute).toHaveBeenCalledWith('/shifts/sh-1/close?step=cash', undefined);
  });

  it('opens a missing handover in the Handover drawer on top of the step', async () => {
    host('/shifts/sh-1/close?step=handovers');
    fireEvent.click(screen.getByRole('button', { name: /Record DU2 · Suresh handover/ }));
    expect(await screen.findByText('Handover · DU2 · Suresh')).toBeDefined();
    // The page and its step are still there underneath.
    expect(screen.getByRole('heading', { name: 'Close Evening' })).toBeDefined();
    expect(screen.getByRole('region', { name: 'Drawers' })).toBeDefined();
  });

  it("counts a two-DU attendant's product cash in their first DU only (#419)", async () => {
    const attributed = { merchandiseCash: 800, merchandiseCard: 0, merchandiseUpi: 0 };
    const shift = {
      ...activeShift,
      nozzleReadings: [...activeShift.nozzleReadings, reading('n3', 'du3', 300, 300)],
      staffAssignments: [
        activeShift.staffAssignments[0],
        // Listed DU3 first: the owner is picked by code, not by order.
        { userId: 'u2', userName: 'Suresh', duId: 'du3', duCode: 'DU3', attributed },
        { ...activeShift.staffAssignments[1], attributed },
      ],
    };
    host('/shifts/sh-1/close?step=handovers', { shift });
    const rowValue = (label: string) =>
      [...document.querySelectorAll('dt')].find((d) => d.textContent?.startsWith(label))
        ?.nextElementSibling?.textContent;

    fireEvent.click(screen.getByRole('button', { name: /Record DU3 · Suresh handover/ }));
    await screen.findByText('Handover · DU3 · Suresh');
    expect(rowValue('Product sales')).toBe('counted in DU2');
    cleanup();

    host('/shifts/sh-1/close?step=handovers', { shift });
    fireEvent.click(screen.getByRole('button', { name: /Record DU2 · Suresh handover/ }));
    await screen.findByText('Handover · DU2 · Suresh');
    expect(rowValue('Product sales (cash)')).toBe('+₹800.00');
  });

  it('closes with an Idempotency-Key, reused on a retry after a lost answer, then shows the outcome', async () => {
    closeShift
      .mockRejectedValueOnce(Object.assign(new Error('Network down'), { status: undefined }))
      .mockResolvedValueOnce({
        shift: { id: 'sh-1', closedAt: '2026-10-14T16:30:00.000Z' },
        snapshot: { expectedDrawerCash: 3000, closingCash: 0, cashVariance: -3000 },
      });
    getShiftStatus.mockResolvedValue({
      activeShifts: [],
      lastShift: { id: 'sh-1', templateName: 'Evening', businessDate: '2026-10-14' },
      templates: [],
    });
    const { onRoute } = host('/shifts/sh-1/close?step=confirm', { shift: allHandedOver });
    fireEvent.click(screen.getByLabelText(/I confirm these readings are correct/));
    const close = () => screen.getByRole('button', { name: /^Close shift$/ }) as HTMLButtonElement;
    fireEvent.click(close());
    await waitFor(() => expect(closeShift).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(close().disabled).toBe(false));
    fireEvent.click(close());
    await waitFor(() => expect(closeShift).toHaveBeenCalledTimes(2));

    const [first, second] = closeShift.mock.calls;
    expect(first[0]).toBe('sh-1');
    expect(first[2].idempotencyKey).toEqual(expect.any(String));
    expect(second[2].idempotencyKey).toBe(first[2].idempotencyKey);
    expect(await screen.findByRole('heading', { name: 'Evening closed' })).toBeDefined();
    expect(onRoute).toHaveBeenCalledWith('/shifts/sh-1/close?step=done', { replace: true });
    expect(screen.getByRole('button', { name: /Open next shift/ })).toBeDefined();
    expect(screen.getByRole('button', { name: /View shift summary/ })).toBeDefined();
    // The office cash is the close response's snapshot.
    const office = screen.getByRole('region', { name: 'Office cash' });
    expect(within(office).getByText('₹3,000.00')).toBeDefined();
  });

  it('keeps the closed state across a reload made before the status refreshes (#534 review)', async () => {
    closeShift.mockResolvedValueOnce({
      shift: { id: 'sh-1', closedAt: '2026-10-14T12:05:00.000Z' },
    });
    // The refresh never answers: the cached status still says sh-1 is open.
    getShiftStatus.mockReturnValue(new Promise(() => {}));
    const client = seed(allHandedOver);
    vi.setSystemTime(new Date('2026-10-14T12:05:00.000Z'));
    const first = host('/shifts/sh-1/close?step=confirm', { client });
    fireEvent.click(screen.getByLabelText(/I confirm these readings are correct/));
    fireEvent.click(screen.getByRole('button', { name: /^Close shift$/ }));
    expect(await screen.findByRole('heading', { name: 'Evening closed' })).toBeDefined();
    first.unmount();

    // Reload at the outcome's address, the cached (pre-close) status unchanged.
    host('/shifts/sh-1/close?step=done', { client });
    expect(screen.getByRole('heading', { name: 'Evening closed' })).toBeDefined();
    expect(sessionStorage.getItem('pumpos:closed-shift:st-1:sh-1')).not.toBeNull();
  });

  it('drops a draft once the shift is closed elsewhere, and starts clean on a reopen', () => {
    sessionStorage.setItem(
      'pumpos:close-draft:st-1:sh-1',
      JSON.stringify({
        step: 'cash',
        closingCash: 4800,
        closeDrops: [],
        recordDip: false,
        dipReadings: {},
        dipReasons: {},
        cashBreakdown: {},
      }),
    );
    // Closed in another tab: the status names no open shift.
    host('/shifts/sh-1/close?step=cash', { shift: null });
    expect(screen.getByText('This shift is not open')).toBeDefined();
    expect(sessionStorage.getItem('pumpos:close-draft:st-1:sh-1')).toBeNull();
    cleanup();

    // Reopened: the page starts from an empty count.
    host('/shifts/sh-1/close?step=cash');
    expect(
      (screen.getByLabelText('Counted office cash (float + deposited)') as HTMLInputElement).value,
    ).toBe('');
  });

  it('never shows a stored outcome for a shift that is open again', () => {
    sessionStorage.setItem(
      'pumpos:closed-shift:st-1:sh-1',
      JSON.stringify({
        expectedCash: 3000,
        closingCash: 3000,
        variance: 0,
        lastClosedShiftId: 'sh-1',
        nextTemplateId: 't1',
        businessDate: '2026-10-14',
        currentBusinessDate: '2026-10-14',
        openedAt: '2026-10-14T08:30:00.000Z',
        closedAt: '2026-10-14T16:30:00.000Z',
        shiftName: 'Evening',
        tankDips: [],
        closeStatus: 'closed',
      }),
    );
    // The status says sh-1 is open (reopened since).
    host('/shifts/sh-1/close?step=done');
    expect(screen.queryByRole('heading', { name: 'Evening closed' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Close Evening' })).toBeDefined();
    expect(sessionStorage.getItem('pumpos:closed-shift:st-1:sh-1')).toBeNull();
  });

  it('shows a stored outcome the status confirms, and discards one that does not match', () => {
    const outcome = {
      expectedCash: 3000,
      closingCash: 3000,
      variance: 0,
      lastClosedShiftId: 'sh-1',
      nextTemplateId: 't1',
      businessDate: '2026-10-14',
      currentBusinessDate: '2026-10-14',
      openedAt: '2026-10-14T08:30:00.000Z',
      closedAt: '2026-10-14T16:30:00.000Z',
      shiftName: 'Evening',
      tankDips: [],
      closeStatus: 'closed',
    };
    sessionStorage.setItem('pumpos:closed-shift:st-1:sh-1', JSON.stringify(outcome));
    host('/shifts/sh-1/close?step=done', { shift: null, lastShiftId: 'sh-1' });
    expect(screen.getByRole('heading', { name: 'Evening closed' })).toBeDefined();
    cleanup();

    // Only the id survived: not an outcome, so nothing renders from it.
    sessionStorage.setItem(
      'pumpos:closed-shift:st-1:sh-1',
      JSON.stringify({ lastClosedShiftId: 'sh-1' }),
    );
    host('/shifts/sh-1/close?step=done', { shift: null, lastShiftId: 'sh-1' });
    expect(screen.queryByRole('heading', { name: 'Evening closed' })).toBeNull();
    expect(screen.getByText('This shift is not open')).toBeDefined();
  });

  it('holds Next on Cash count until a negative count is fixed, and never stores it', async () => {
    host('/shifts/sh-1/close?step=cash');
    const count = screen.getByLabelText('Counted office cash (float + deposited)');
    const next = () => screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement;
    fireEvent.change(count, { target: { value: '-50' } });
    expect(await screen.findByText('Enter an amount of zero or more.')).toBeDefined();
    expect(next().disabled).toBe(true);
    expect(sessionStorage.getItem('pumpos:close-draft:st-1:sh-1') ?? '').not.toContain('-50');
    fireEvent.change(count, { target: { value: '50' } });
    await waitFor(() => expect(next().disabled).toBe(false));
  });

  it('tells an Accountant at the address that their role cannot close', () => {
    host('/shifts/sh-1/close', { role: 'Accountant' });
    expect(screen.getByText('Your role cannot close shifts')).toBeDefined();
  });

  it('says a shift that is not open is not open', () => {
    host('/shifts/sh-9/close');
    expect(screen.getByText('This shift is not open')).toBeDefined();
  });
});

describe('the live board after a handover whose refresh failed (#606 review 2)', () => {
  it('keeps the board and says inline that the drawer totals are unconfirmed, with Retry', async () => {
    const restore = muteExpectedConsoleErrors([/offline/]);
    try {
      const client = seed(activeShift);
      renderWithProviders(
        <ShiftsManagement
          selectedStation={STATION}
          userRole="Manager"
          userName="Anita"
          onNavigate={vi.fn()}
        />,
        { queryClient: client },
      );
      // Suresh's handover is accepted: the board takes it from the answer.
      patchShiftStatusWithHandover(client, 'st-1', {
        expenses: [],
        drawerExpenseTotal: 0,
        ownUseTotal: 0,
        handover: {
          id: 'h2',
          shiftId: 'sh-1',
          attendantId: 'u2',
          duId: 'du2',
          cashHandedOver: '1000.00',
          cardHandedOver: '0',
          upiHandedOver: '0',
          creditHandedOver: '0',
          testingVolume: '0',
          expectedSales: '0',
          openingFloat: '1000',
          cashDrops: '0',
          expectedCash: '1000.00',
          varianceAmount: '0.00',
          createdAt: '2026-10-14T15:00:00.000Z',
        },
        terminalEntries: [],
        nozzleReadings: [],
        expectedFuelSales: 0,
        merchandiseCash: 0,
        expectedSales: 0,
        expectedTotal: 0,
        creditSales: 0,
        omcCardSales: 0,
        declaredTotal: 0,
        openingFloat: 1000,
        cashDrops: 0,
        expectedCash: 1000,
        varianceAmount: 0,
        replaced: false,
      });
      // …and its refresh fails.
      getShiftStatus.mockRejectedValue(new Error('offline'));
      await client
        .refetchQueries({ queryKey: queryKeys.shiftStatus('st-1', false) })
        .catch(() => undefined);

      const note = await screen.findByTestId('unconfirmed-totals');
      expect(note.textContent).toContain("Couldn't confirm the drawer totals");
      // The board is still there: its nozzle table and Takings, figures held.
      expect(screen.getByRole('region', { name: 'Nozzle readings' })).toBeDefined();
      expect(screen.queryByText(/Couldn't load shift status/)).toBeNull();
      const takings = screen.getByText('Cash sales').closest('dl') as HTMLElement;
      expect(within(takings).getAllByText('Saving…')).toHaveLength(2);

      // Retry: the server answers, the totals are confirmed.
      getShiftStatus.mockResolvedValue(client.getQueryData(queryKeys.shiftStatus('st-1', false)));
      fireEvent.click(within(note).getByRole('button', { name: 'Retry' }));
      await waitFor(() => expect(screen.queryByTestId('unconfirmed-totals')).toBeNull());
      expect(within(takings).queryByText('Saving…')).toBeNull();
    } finally {
      restore();
    }
  });
});

describe('Editable open shift setup & cancel empty shift (#841)', () => {
  const zeroStateShift = {
    ...activeShift,
    isZeroState: true,
    handovers: [],
    nozzleReadings: [reading('n1', 'du1', 100, 100)],
    staffAssignments: [
      {
        userId: 'u1',
        userName: 'Ravi',
        duId: 'du1',
        duCode: 'DU1',
        openingFloat: '2000',
        activity: {
          handoverExists: false,
          creditOmcSalesCount: 0,
          merchandiseSalesCount: 0,
          totalCount: 0,
        },
      },
    ],
    reconciliation: { openingFloat: 2000, cashSales: 0, handoverCashDrops: 0, drawers: [] },
  };

  it('shows Edit setup and More (Cancel shift) to Staff when shift is in zero state', () => {
    mount('Staff', zeroStateShift);
    expect(screen.getByRole('button', { name: 'Edit setup' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'More shift actions' })).toBeDefined();
  });

  it('hides Edit setup and More (Cancel shift) from Staff once shift has activity', () => {
    mount('Staff', { ...activeShift, isZeroState: false });
    expect(screen.queryByRole('button', { name: 'Edit setup' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More shift actions' })).toBeNull();
  });

  it('shows Edit setup but hides Cancel shift for Manager once shift has activity', () => {
    mount('Manager', { ...activeShift, isZeroState: false });
    expect(screen.getByRole('button', { name: 'Edit setup' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'More shift actions' })).toBeNull();
  });
});
