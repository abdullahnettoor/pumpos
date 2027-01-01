// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vite-plus/test';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/**
 * The Attendant app is the whole product for a pump attendant: their handover
 * and nothing else. These pin its three states (no shift, form, recorded) and
 * that no other screen or navigation is reachable from it.
 *
 * The screen and the handover form read everything through `@pump/ui` hooks, so
 * that package is the mock seam.
 */
const mutateAsync = vi.fn();
const refetch = vi.fn(() => Promise.resolve());
const assignment: {
  data: unknown;
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  refetch: () => Promise<unknown>;
} = { data: null, isLoading: false, isFetching: false, isError: false, refetch };
const merchHandovers: { data: unknown[] } = { data: [] };
const accessRefetch = vi.fn(() => Promise.resolve());
const access: { data: unknown; isError: boolean; isFetching: boolean; refetch: () => unknown } = {
  data: undefined,
  isError: false,
  isFetching: false,
  refetch: accessRefetch,
};
const upcomingPlans: {
  data: unknown[];
  isLoading: boolean;
  isError: boolean;
  refetch: () => Promise<unknown>;
} = {
  data: [],
  isLoading: false,
  isError: false,
  refetch: vi.fn(() => Promise.resolve()),
};
const withHandover = (enabled: boolean) => ({
  plan: 'PRO',
  capabilities: {
    'handover.attendant_phone': { enabled, title: 'Attendant phone handover' },
  },
});

vi.mock('@pump/ui', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useMyAssignment: () => assignment,
    useAccess: () => access,
    useStations: () => ({
      data: [
        { id: 'station-0', name: 'Wrong Station' },
        { id: 'station-1', name: 'Highway Fuels' },
      ],
    }),
    useProducts: () => ({ data: [] }),
    useCustomers: () => ({ data: [] }),
    useAllVehicles: () => ({ data: [] }),
    useInventoryItems: () => ({ data: [] }),
    useMerchandiseHandovers: () => merchHandovers,
    useRecordHandoverMutation: () => ({ mutateAsync, isPending: false }),
    CloudTransactionService: class {
      recordMerchandiseHandover = vi.fn();
      recordCollection = vi.fn();
      voidCreditSale = vi.fn();
      voidOmcCardSale = vi.fn();
    },
    runTask: (p: Promise<unknown>) => p.catch(() => {}),
  };
});

vi.mock('../components/CashCountSheet.js', () => ({ CashCountSheet: () => null }));
vi.mock('./home/useMyUpcomingPlans.js', () => ({
  useMyUpcomingPlans: () => upcomingPlans,
}));

const { AttendantScreen } = await import('./AttendantScreen.js');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

const NOZZLE = '33333333-3333-4333-8333-333333333333';

const resultFor = (payload: any, over: Record<string, unknown> = {}) => ({
  handover: {
    id: 'handover-1',
    shiftId: payload.shiftId,
    attendantId: payload.userId,
    duId: payload.duId,
    cashHandedOver: String(payload.cashHandedOver ?? 0),
    cardHandedOver: String(payload.cardHandedOver ?? 0),
    upiHandedOver: String(payload.upiHandedOver ?? 0),
    creditHandedOver: '0',
    testingVolume: '0',
    expectedSales: '5000',
    openingFloat: '2000',
    cashDrops: String(payload.cashDrops ?? 0),
    expectedCash: '5000',
    varianceAmount: '0',
    createdAt: '2026-03-01T12:00:00.000Z',
  },
  terminalEntries: [],
  nozzleReadings: (payload.nozzleReadings ?? []).map((r: any, i: number) => ({
    id: `hr-${i}`,
    nozzleId: r.nozzleId,
    openingReading: 1000,
    closingReading: Number(r.closingReading ?? 0),
    grossVolume: Number(r.closingReading ?? 0) - 1000,
    testingVolume: Number(r.testingVolume ?? 0),
    netVolume: Number(r.closingReading ?? 0) - 1000,
    unitPrice: 100,
    expectedSales: 0,
  })),
  expectedFuelSales: 5000,
  merchandiseCash: 0,
  expectedSales: 5000,
  expectedTotal: 5000,
  creditSales: 0,
  omcCardSales: 0,
  declaredTotal: Number(payload.cashHandedOver ?? 0),
  openingFloat: 2000,
  cashDrops: Number(payload.cashDrops ?? 0),
  expectedCash: 5000,
  varianceAmount: 0,
  replaced: false,
  ...over,
});

const makeDu = (
  id: string,
  name: string,
  nozzleId: string,
  over: Record<string, unknown> = {},
) => ({
  duId: id,
  duName: name,
  duCode: null,
  openingFloat: 1000,
  nozzles: [
    {
      nozzleId,
      nozzleName: `${name}-N`,
      productId: 'prod-1',
      productName: 'Petrol',
      unit: 'L',
      unitPrice: 100,
      openingReading: 1000,
    },
  ],
  terminals: [],
  creditSales: [],
  omcSales: [],
  ...over,
});

const makeAssignment = (
  over: { du?: Record<string, unknown>; extraDus?: unknown[] } & Record<string, unknown> = {},
) => {
  const { du, extraDus = [], ...rest } = over;
  return {
    userId: 'att-1',
    station: { id: 'station-1', name: 'Highway Fuels' },
    shift: {
      id: 'shift-1',
      templateName: 'Shift 2',
      stationId: 'station-1',
      openedAt: new Date(Date.now() - 192 * 60_000).toISOString(),
    },
    stationHasConfiguredTerminals: false,
    dispenserUnits: [
      {
        duId: 'du-1',
        duName: 'DU2',
        duCode: null,
        openingFloat: 2000,
        nozzles: [
          {
            nozzleId: NOZZLE,
            nozzleName: 'N1',
            productId: 'prod-1',
            productName: 'Petrol',
            unit: 'L',
            unitPrice: 100,
            openingReading: 1000,
          },
        ],
        terminals: [],
        creditSales: [],
        omcSales: [],
        ...du,
      },
      ...extraDus,
    ],
    ...rest,
  };
};

const RECORDED_NOZZLE = {
  nozzleId: NOZZLE,
  nozzleName: 'N1',
  productId: 'prod-1',
  productName: 'Petrol',
  unit: 'L',
  unitPrice: 100,
  openingReading: 1000,
  closingReading: 1100,
  testingVolume: 0,
  netVolume: 100,
};
const RECORDED_HANDOVER = {
  cashHandedOver: '12254',
  cardHandedOver: '0',
  upiHandedOver: '0',
  creditHandedOver: '0',
  expectedSales: '10000',
  openingFloat: '2000',
  cashDrops: '20000',
  expectedCash: '12254',
  varianceAmount: '-125',
  createdAt: '2026-10-09T16:34:00.000Z',
};

const renderScreen = (onSignOut = vi.fn()) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <AttendantScreen userName="Sajid P" onSignOut={onSignOut} />
    </QueryClientProvider>,
  );
  return { onSignOut };
};

describe('AttendantScreen', () => {
  beforeEach(() => {
    mutateAsync
      .mockReset()
      .mockImplementation(({ payload }: { payload: never }) => Promise.resolve(resultFor(payload)));
    refetch.mockClear();
    Object.assign(assignment, { data: null, isLoading: false, isFetching: false, isError: false });
    merchHandovers.data = [];
    access.data = withHandover(true);
    access.isError = false;
    accessRefetch.mockClear();
    upcomingPlans.data = [];
    upcomingPlans.isLoading = false;
    upcomingPlans.isError = false;
  });
  afterEach(cleanup);

  describe('on a plan without Attendant phone handover (#649)', () => {
    it('offers no handover form and points to the manager', () => {
      access.data = withHandover(false);
      assignment.data = makeAssignment();
      renderScreen();
      expect(screen.getByText('Your manager records your handover')).toBeDefined();
      expect(screen.queryByRole('button', { name: /save handover/i })).toBeNull();
    });

    it('shows loading, not the refusal, while the Access Document loads', () => {
      access.data = undefined;
      access.isError = false;
      assignment.data = makeAssignment();
      renderScreen();
      expect(screen.getByText('Loading your shift…')).toBeDefined();
      expect(screen.queryByText('Your manager records your handover')).toBeNull();
      expect(screen.queryByRole('button', { name: /save handover/i })).toBeNull();
    });

    it('offers retry, not the refusal, when the Access Document fails to load', () => {
      access.data = undefined;
      access.isError = true;
      assignment.data = makeAssignment();
      renderScreen();
      expect(screen.getByText("Couldn't load your shift")).toBeDefined();
      expect(screen.queryByText('Your manager records your handover')).toBeNull();
      expect(screen.queryByRole('button', { name: /save handover/i })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      expect(accessRefetch).toHaveBeenCalled();
    });

    it('keeps an already recorded handover visible, read-only', () => {
      access.data = withHandover(false);
      assignment.data = makeAssignment({
        du: { handover: RECORDED_HANDOVER, nozzles: [RECORDED_NOZZLE] },
      });
      renderScreen();
      expect(screen.getByText('Handover recorded')).toBeDefined();
      expect(screen.queryByText('Your manager records your handover')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Edit before shift closes' })).toBeNull();
    });
  });

  it('names the Station and the attendant in the header', () => {
    assignment.data = makeAssignment();
    renderScreen();
    expect(screen.getByRole('heading', { level: 1, name: 'Highway Fuels' })).toBeDefined();
    expect(screen.getByText('Sajid P · Attendant')).toBeDefined();
  });

  it('carries the PumpOS mark as decoration; the header keeps its name', () => {
    assignment.data = makeAssignment();
    renderScreen();
    const header = screen.getByRole('banner');
    const mark = header.querySelector('svg');
    expect(mark?.getAttribute('aria-hidden')).toBe('true');
    expect(mark?.getAttribute('aria-label')).toBeNull();
    // Leading edge: before the Station initials and the heading.
    expect(header.firstElementChild).toBe(mark);
    expect(within(header).getByRole('heading', { level: 1, name: 'Highway Fuels' })).toBeDefined();
  });

  it('keeps the header pinned above the form and draws its edge only while the form is scrolled', () => {
    assignment.data = makeAssignment();
    renderScreen();
    const header = screen.getByRole('banner');
    const scroller = document.querySelector('main') as HTMLElement;
    // A flex sibling above the scroller, never inside it: it cannot scroll away.
    expect(scroller.contains(header)).toBe(false);
    expect(header.className).toContain('bg-card');
    expect(header.className).toContain('border-transparent');
    scroller.scrollTop = 30;
    fireEvent.scroll(scroller);
    expect(header.className).toContain('border-line');
    expect(header.className).toContain('shadow-edge');
    scroller.scrollTop = 0;
    fireEvent.scroll(scroller);
    expect(header.className).toContain('border-transparent');
    expect(header.className).not.toContain('shadow-edge');
  });

  describe('no shift assigned', () => {
    it('explains, and Refresh re-reads the assignment', () => {
      renderScreen();
      expect(screen.getByText('No shift assigned')).toBeDefined();
      expect(screen.queryByRole('button', { name: /Save handover/i })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      expect(refetch).toHaveBeenCalledTimes(1);
    });

    it('names no arbitrary Station: a neutral label, not the first of the org', () => {
      renderScreen();
      expect(screen.getByRole('heading', { level: 1, name: 'PumpOS' })).toBeDefined();
      expect(screen.queryByText('Wrong Station')).toBeNull();
    });

    it('shows progress while loading', () => {
      assignment.isLoading = true;
      renderScreen();
      expect(screen.getByText(/Loading your shift/i)).toBeDefined();
    });

    it('says so when the assignment could not be loaded', () => {
      assignment.isError = true;
      renderScreen();
      expect(screen.getByText("Couldn't load your shift")).toBeDefined();
    });
  });

  describe('handover form', () => {
    beforeEach(() => {
      assignment.data = makeAssignment();
    });

    it('shows the DU strip: pump, Shift, nozzles and time on shift', () => {
      renderScreen();
      const strip = screen.getByRole('region', { name: 'Your dispenser unit' });
      expect(within(strip).getByText("You're on DU2")).toBeDefined();
      expect(within(strip).getByText('Shift 2 · N1')).toBeDefined();
      expect(within(strip).getByText('3h 12m')).toBeDefined();
    });

    it("names the Shift's station, not the first station in the org's list", () => {
      renderScreen();
      expect(screen.getByRole('heading', { level: 1, name: 'Highway Fuels' })).toBeDefined();
      expect(screen.queryByText('Wrong Station')).toBeNull();
    });

    it('renders the redesigned handover form with the single Save bar', () => {
      renderScreen();
      expect(screen.getByLabelText(/N1 · Petrol/)).toBeDefined();
      expect(screen.getAllByRole('button', { name: /Save handover/i })).toHaveLength(1);
    });

    it('records the handover, then shows the recorded state with their summary', async () => {
      renderScreen();
      fireEvent.change(screen.getByLabelText(/N1 · Petrol/), { target: { value: '1050' } });
      fireEvent.change(screen.getByLabelText(/^Cash \(₹\)/), { target: { value: '5000' } });
      fireEvent.click(screen.getByRole('button', { name: /Save handover/i }));

      await screen.findByText('Handover recorded');
      expect(mutateAsync).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Your summary')).toBeDefined();
      expect(screen.getByText('Fuel sold')).toBeDefined();
      expect(screen.getByText('50 L')).toBeDefined();
      expect(screen.getByText('Cash handed over')).toBeDefined();
      expect(screen.getByText('Balanced')).toBeDefined();
      expect(screen.queryByRole('button', { name: /Save handover/i })).toBeNull();
    });
  });

  describe('handover recorded', () => {
    beforeEach(() => {
      assignment.data = makeAssignment({
        du: {
          handover: RECORDED_HANDOVER,
          nozzles: [RECORDED_NOZZLE],
        },
      });
      merchHandovers.data = [
        {
          attendantId: 'att-1',
          totalAmount: '1080',
          items: [{ quantity: '2' }, { quantity: '1' }],
        },
      ];
    });

    it('shows on reload, from the Handover the assignment holds', () => {
      renderScreen();
      expect(screen.getByText('Handover recorded')).toBeDefined();
      expect(screen.getByText('100 L')).toBeDefined();
      expect(screen.getByText('3 items')).toBeDefined();
      expect(screen.getByText('−₹125')).toBeDefined();
      expect(screen.getByText('includes ₹2,000.00 float')).toBeDefined();
      expect(screen.queryByRole('button', { name: /Save handover/i })).toBeNull();
    });

    it('offers to edit until the Shift closes, bringing the form back', () => {
      renderScreen();
      fireEvent.click(screen.getByRole('button', { name: 'Edit before shift closes' }));
      expect(screen.queryByText('Handover recorded')).toBeNull();
      expect(screen.getByRole('button', { name: /Save handover/i })).toBeDefined();
      // The form is seeded from what was recorded.
      expect((screen.getByLabelText(/^Cash \(₹\)/) as HTMLInputElement).value).toBe('12254');
    });
  });

  describe('several DUs for one person (#388)', () => {
    const NOZZLE_2 = '44444444-4444-4444-8444-444444444444';
    const recordedRow = (duId: string, over: Record<string, unknown> = {}) => ({
      ...RECORDED_HANDOVER,
      duId,
      cashDrops: '0',
      varianceAmount: '0',
      openingFloat: '1000',
      ...over,
    });
    const recordedDu = (id: string, name: string, nozzleId: string, cash: string) =>
      makeDu(id, name, nozzleId, {
        handover: recordedRow(id, { cashHandedOver: cash }),
        nozzles: [
          {
            nozzleId,
            nozzleName: `${name}-N`,
            productId: 'prod-1',
            productName: 'Petrol',
            unit: 'L',
            unitPrice: 100,
            openingReading: 1000,
            closingReading: 1050,
            testingVolume: 0,
            netVolume: 50,
          },
        ],
      });
    const two = (a: Record<string, unknown>, b: Record<string, unknown>) =>
      makeAssignment({
        du: { duName: 'DU2', ...a },
        extraDus: [{ ...makeDu('du-2', 'DU3', NOZZLE_2), ...b }],
      });

    it('shows one form with a step set per DU', () => {
      assignment.data = two({}, {});
      renderScreen();
      expect(screen.getByText("You're on DU2, DU3")).toBeDefined();
      expect(screen.getByLabelText(/N1 · Petrol/)).toBeDefined();
      expect(screen.getByLabelText(/DU3-N · Petrol/)).toBeDefined();
      expect(screen.getAllByRole('button', { name: /Save handover/i })).toHaveLength(1);
    });

    it('records every DU, then summarises them together', async () => {
      assignment.data = two({}, {});
      renderScreen();
      fireEvent.change(screen.getByLabelText(/N1 · Petrol/), { target: { value: '1050' } });
      fireEvent.change(screen.getByLabelText(/DU3-N · Petrol/), { target: { value: '1020' } });
      fireEvent.change(screen.getByLabelText(/^DU2 · Cash \(₹\)/), { target: { value: '5000' } });
      fireEvent.change(screen.getByLabelText(/^DU3 · Cash \(₹\)/), { target: { value: '2000' } });
      fireEvent.click(screen.getByRole('button', { name: /Save handover/i }));

      await screen.findByText('Handover recorded');
      expect(mutateAsync).toHaveBeenCalledTimes(2);
      expect(screen.getByText('70 L')).toBeDefined();
      expect(screen.getByText(/^DU2, DU3 ·/)).toBeDefined();
      expect(screen.getByText('₹7,000.00')).toBeDefined();
    });

    it('does not report "recorded" when one DU did not save', async () => {
      assignment.data = two({}, {});
      mutateAsync
        .mockReset()
        .mockImplementationOnce(({ payload }: { payload: never }) =>
          Promise.resolve(resultFor(payload)),
        )
        .mockRejectedValueOnce(new Error('Shift is closed'));
      renderScreen();
      fireEvent.change(screen.getByLabelText(/N1 · Petrol/), { target: { value: '1050' } });
      fireEvent.change(screen.getByLabelText(/DU3-N · Petrol/), { target: { value: '1020' } });
      fireEvent.change(screen.getByLabelText(/^DU2 · Cash \(₹\)/), { target: { value: '5000' } });
      fireEvent.change(screen.getByLabelText(/^DU3 · Cash \(₹\)/), { target: { value: '2000' } });
      fireEvent.click(screen.getByRole('button', { name: /Save handover/i }));

      await screen.findByText('Shift is closed');
      expect(screen.queryByText('Handover recorded')).toBeNull();
      expect(screen.getByRole('button', { name: /Save handover/i })).toBeDefined();
    });

    it('on reload with only some DUs recorded, still shows the form for the rest', () => {
      assignment.data = makeAssignment({
        du: recordedDu('du-1', 'DU2', NOZZLE, '5000'),
        extraDus: [makeDu('du-2', 'DU3', NOZZLE_2)],
      });
      renderScreen();
      expect(screen.queryByText('Handover recorded')).toBeNull();
      expect(screen.getByLabelText(/DU3-N · Petrol/)).toBeDefined();
      expect(screen.getByRole('button', { name: /Save handover/i })).toBeDefined();
    });

    it('on reload with every DU recorded, shows one recap across them', () => {
      assignment.data = makeAssignment({
        du: recordedDu('du-1', 'DU2', NOZZLE, '5000'),
        extraDus: [recordedDu('du-2', 'DU3', NOZZLE_2, '2000')],
      });
      renderScreen();
      expect(screen.getByText('Handover recorded')).toBeDefined();
      expect(screen.getByText(/^DU2, DU3 ·/)).toBeDefined();
      expect(screen.getByText('100 L')).toBeDefined();
      expect(screen.getByText('₹7,000.00')).toBeDefined();
      expect(screen.queryByRole('button', { name: /Save handover/i })).toBeNull();
    });
  });

  describe('credit & cards recap', () => {
    it('names the terminal and counts slips and OMC card sales on reload', () => {
      assignment.data = makeAssignment({
        du: {
          handover: { ...RECORDED_HANDOVER, creditHandedOver: '300', cardHandedOver: '500' },
          terminals: [{ terminalId: 't1', label: 'T1' }],
          terminalEntries: [{ terminalId: 't1', cardAmount: '500', upiAmount: '0' }],
          creditSales: [{ id: 'c1', amount: 300, customerId: 'cu', customerName: 'Fleet' }],
          omcSales: [{ id: 'o1', amount: 200, customerId: null, customerName: null }],
        },
      });
      renderScreen();
      expect(screen.getByText('2 slips + T1')).toBeDefined();
      // credit 300 + OMC card 200 + card 500
      expect(screen.getByText('₹1,000.00')).toBeDefined();
    });
  });

  describe('account sheet', () => {
    beforeEach(() => {
      assignment.data = makeAssignment();
    });

    it('shows who they are, where, and only Sign out', () => {
      renderScreen();
      expect(screen.queryByRole('dialog')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Account' }));
      const sheet = screen.getByRole('dialog', { name: 'Account' });
      expect(within(sheet).getByText('Sajid P')).toBeDefined();
      expect(within(sheet).getByText('Attendant · Highway Fuels')).toBeDefined();
      expect(
        within(sheet)
          .getAllByRole('button')
          .map((b) => b.textContent),
      ).toEqual(['Sign out']);
      expect(within(sheet).getByText(/^PumpOS · v\d/)).toBeDefined();
    });

    it('signs out from the sheet', () => {
      const { onSignOut } = renderScreen();
      fireEvent.click(screen.getByRole('button', { name: 'Account' }));
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
      expect(onSignOut).toHaveBeenCalledTimes(1);
    });

    it('closes on Escape', async () => {
      renderScreen();
      fireEvent.click(screen.getByRole('button', { name: 'Account' }));
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
  });

  describe('no other screens', () => {
    const FORBIDDEN =
      /^(home|shifts?|reports?|money|insights?|alerts?|notifications?|more|overview|daily report|ledger|my handover)$/i;

    it.each([
      ['no shift', () => undefined],
      ['the form', () => (assignment.data = makeAssignment())],
      [
        'recorded',
        () => (assignment.data = makeAssignment({ du: { handover: RECORDED_HANDOVER } })),
      ],
    ])('has no navigation, dock or other destinations (%s)', (_name, setup) => {
      setup();
      renderScreen();
      expect(screen.queryByRole('navigation')).toBeNull();
      expect(screen.queryAllByRole('tab')).toHaveLength(0);
      expect(screen.queryAllByRole('link')).toHaveLength(0);
      for (const button of screen.getAllByRole('button')) {
        const name = button.getAttribute('aria-label') ?? button.textContent ?? '';
        expect(name.trim()).not.toMatch(FORBIDDEN);
      }
    });
  });

  describe('Your upcoming shifts card', () => {
    const samplePlan = {
      planId: 'plan-1',
      stationId: 'station-1',
      stationName: 'Highway Fuels',
      stationCode: 'HF',
      businessDate: '2026-10-10',
      shiftTemplateId: 'tpl-1',
      templateName: 'Morning 8h',
      startTime: '06:00:00',
      endTime: '14:00:00',
      dus: [{ duId: 'du-1', duCode: 'DU1', duName: 'Dispenser 1' }],
    };

    it('renders nothing when there are no upcoming plans (NoShiftState unchanged)', () => {
      upcomingPlans.data = [];
      renderScreen();
      expect(screen.getByText('No shift assigned')).toBeDefined();
      expect(screen.queryByRole('region', { name: 'Your upcoming shifts' })).toBeNull();
    });

    it('shows Your upcoming shifts below NoShiftState when plans exist', () => {
      upcomingPlans.data = [samplePlan];
      renderScreen();
      expect(screen.getByText('No shift assigned')).toBeDefined();
      const card = screen.getByRole('region', { name: 'Your upcoming shifts' });
      expect(within(card).getByText('10 Oct 2026')).toBeDefined();
      expect(within(card).getByText('Morning 8h')).toBeDefined();
      expect(within(card).getByText('06:00 AM – 02:00 PM')).toBeDefined();
      expect(within(card).getByText('DU1')).toBeDefined();
    });

    it('shows Your upcoming shifts below RecordedState when handover is recorded', () => {
      assignment.data = makeAssignment({ du: { handover: RECORDED_HANDOVER } });
      upcomingPlans.data = [samplePlan];
      renderScreen();
      expect(screen.getByText('Handover recorded')).toBeDefined();
      const card = screen.getByRole('region', { name: 'Your upcoming shifts' });
      expect(within(card).getByText('Morning 8h')).toBeDefined();
    });

    it('shows Your upcoming shifts below HandoverNotOfferedState', () => {
      access.data = withHandover(false);
      upcomingPlans.data = [samplePlan];
      renderScreen();
      const card = screen.getByRole('region', { name: 'Your upcoming shifts' });
      expect(within(card).getByText('Morning 8h')).toBeDefined();
    });

    it('fails gracefully without blocking NoShiftState when upcoming plans fail to load', () => {
      upcomingPlans.data = [];
      upcomingPlans.isError = true;
      renderScreen();
      expect(screen.getByText('No shift assigned')).toBeDefined();
      const card = screen.getByRole('region', { name: 'Your upcoming shifts' });
      expect(within(card).getByText('Could not load your upcoming shifts.')).toBeDefined();
    });
  });
});
