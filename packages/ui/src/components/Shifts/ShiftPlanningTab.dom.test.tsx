// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ShiftPlanConflictWarning } from '@pump/shared';
import {
  createTestQueryClient,
  muteExpectedConsoleErrors,
  renderWithProviders,
} from '../../test/renderWithProviders.js';
import type { ShiftPlanWithAssignments } from '../../services/cloud.js';

const stationDay = vi.hoisted(() => ({ current: '2026-10-14' }));
vi.mock('../../hooks/useStationBusinessDate.js', () => ({
  useStationBusinessDate: () => stationDay.current,
}));

const openShift = vi.fn();
const getShiftStatus = vi.fn();
const getShiftPlans = vi.fn();
const getUpNextShiftPlans = vi.fn();
const createShiftPlan = vi.fn();
const updateShiftPlan = vi.fn();
const deleteShiftPlan = vi.fn();
const copyShiftPlans = vi.fn();
const listTemplates = vi.fn();
const listDispensers = vi.fn();
const listTerminals = vi.fn();
const listUsers = vi.fn();

vi.mock('../../services/cloud.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const BaseShift = actual.CloudShiftService as new () => object;
  const BaseTemplate = actual.CloudShiftTemplateService as new () => object;
  const BaseDispenser = actual.CloudDispenserService as new () => object;
  const BaseTerminal = actual.CloudPaymentTerminalService as new () => object;
  const BaseUser = actual.CloudUserAssignmentService as new () => object;
  return {
    ...actual,
    CloudShiftService: class extends BaseShift {
      openShift = (...a: unknown[]) => openShift(...a);
      getShiftStatus = (...a: unknown[]) => getShiftStatus(...a);
      getShiftPlans = (...a: unknown[]) => getShiftPlans(...a);
      getUpNextShiftPlans = (...a: unknown[]) => getUpNextShiftPlans(...a);
      createShiftPlan = (...a: unknown[]) => createShiftPlan(...a);
      updateShiftPlan = (...a: unknown[]) => updateShiftPlan(...a);
      deleteShiftPlan = (...a: unknown[]) => deleteShiftPlan(...a);
      copyShiftPlans = (...a: unknown[]) => copyShiftPlans(...a);
    },
    CloudShiftTemplateService: class extends BaseTemplate {
      listTemplates = (...a: unknown[]) => listTemplates(...a);
    },
    CloudDispenserService: class extends BaseDispenser {
      listDispensers = (...a: unknown[]) => listDispensers(...a);
    },
    CloudPaymentTerminalService: class extends BaseTerminal {
      listTerminals = (...a: unknown[]) => listTerminals(...a);
    },
    CloudUserAssignmentService: class extends BaseUser {
      listUsers = (...a: unknown[]) => listUsers(...a);
    },
  };
});

const { ShiftsManagement } = await import('./ShiftsManagement.js');
const { ShiftPlanningTab } = await import('./ShiftPlanningTab.js');
const { UpNextPlanStrip } = await import('./UpNextPlanStrip.js');
const { queryKeys } = await import('../../query/hooks.js');

const STATION = {
  id: 'st-1',
  name: 'Kozhikode NH-66',
  settings: { timezone: 'Asia/Kolkata', business_day_starts_at: '06:00' },
} as never;

const TEMPLATES = [
  {
    id: '20000000-0000-4000-8000-000000000001',
    name: 'Morning 8h',
    startTime: '06:00',
    endTime: '14:00',
    isActive: true,
  },
  {
    id: '20000000-0000-4000-8000-000000000002',
    name: 'Day 12h',
    startTime: '06:00',
    endTime: '18:00',
    isActive: true,
  },
  {
    id: '20000000-0000-4000-8000-000000000003',
    name: 'Afternoon 8h',
    startTime: '14:00',
    endTime: '22:00',
    isActive: true,
  },
  {
    id: '20000000-0000-4000-8000-000000000004',
    name: 'Night 8h',
    startTime: '22:00',
    endTime: '06:00',
    isActive: true,
  },
];

const DISPENSERS = [
  { id: '30000000-0000-4000-8000-000000000001', code: 'DU1', name: 'DU1', status: 'ACTIVE' },
  { id: '30000000-0000-4000-8000-000000000002', code: 'DU2', name: 'DU2', status: 'ACTIVE' },
];

const STAFF = [
  {
    id: '40000000-0000-4000-8000-000000000001',
    fullName: 'Ravi Kumar',
    role: 'Attendant',
    isActive: true,
  },
  {
    id: '40000000-0000-4000-8000-000000000002',
    fullName: 'Kiran Nair',
    role: 'Attendant',
    isActive: true,
  },
  {
    id: '40000000-0000-4000-8000-000000000003',
    fullName: 'Suresh Babu',
    role: 'Attendant',
    isActive: true,
  },
];

const TERMINALS = [
  {
    id: '50000000-0000-4000-8000-000000000001',
    label: 'HDFC-1',
    supportsCard: true,
    supportsUpi: true,
    isActive: true,
  },
  {
    id: '50000000-0000-4000-8000-000000000002',
    label: 'Paytm-1',
    supportsCard: false,
    supportsUpi: true,
    isActive: true,
  },
  {
    id: '50000000-0000-4000-8000-000000000003',
    label: 'Pine-Shared',
    supportsCard: true,
    supportsUpi: true,
    isActive: true,
  },
];

const planMorning: ShiftPlanWithAssignments = {
  id: '60000000-0000-4000-8000-000000000001',
  organizationId: 'org-1',
  stationId: 'st-1',
  businessDate: '2026-10-14',
  shiftTemplateId: '20000000-0000-4000-8000-000000000001',
  templateName: 'Morning 8h',
  startTime: '06:00',
  endTime: '14:00',
  status: 'PLANNED',
  openedShiftId: null,
  notes: 'Check tanker delivery',
  createdBy: 'u-owner',
  updatedBy: null,
  archivedAt: null,
  createdAt: '2026-10-14T00:00:00Z',
  updatedAt: '2026-10-14T00:00:00Z',
  assignments: [
    {
      duId: '30000000-0000-4000-8000-000000000001',
      duCode: 'DU1',
      duName: 'DU1',
      userId: '40000000-0000-4000-8000-000000000001',
      userName: 'Ravi Kumar',
    },
    {
      duId: '30000000-0000-4000-8000-000000000002',
      duCode: 'DU2',
      duName: 'DU2',
      userId: '40000000-0000-4000-8000-000000000002',
      userName: 'Kiran Nair',
    },
  ],
  terminalLinks: [
    {
      terminalId: '50000000-0000-4000-8000-000000000001',
      terminalLabel: 'HDFC-1',
      terminalCode: null,
      duId: '30000000-0000-4000-8000-000000000001',
    },
    {
      terminalId: '50000000-0000-4000-8000-000000000002',
      terminalLabel: 'Paytm-1',
      terminalCode: null,
      duId: '30000000-0000-4000-8000-000000000001',
    },
    {
      terminalId: '50000000-0000-4000-8000-000000000003',
      terminalLabel: 'Pine-Shared',
      terminalCode: null,
      duId: null,
    },
  ],
};

const planDay12Conflict: ShiftPlanWithAssignments = {
  id: '60000000-0000-4000-8000-000000000002',
  organizationId: 'org-1',
  stationId: 'st-1',
  businessDate: '2026-10-14',
  shiftTemplateId: '20000000-0000-4000-8000-000000000002',
  templateName: 'Day 12h',
  startTime: '06:00',
  endTime: '18:00',
  status: 'PLANNED',
  openedShiftId: null,
  notes: null,
  createdBy: 'u-owner',
  updatedBy: null,
  archivedAt: null,
  createdAt: '2026-10-14T00:00:00Z',
  updatedAt: '2026-10-14T00:00:00Z',
  assignments: [
    {
      duId: '30000000-0000-4000-8000-000000000002',
      duCode: 'DU2',
      duName: 'DU2',
      userId: '40000000-0000-4000-8000-000000000001',
      userName: 'Ravi Kumar',
    },
  ],
  terminalLinks: [],
};

const conflictWarnings: ShiftPlanConflictWarning[] = [
  {
    planId: '60000000-0000-4000-8000-000000000001',
    conflictingPlanId: '60000000-0000-4000-8000-000000000002',
    conflictingTemplateName: 'Day 12h',
    conflictingBusinessDate: '2026-10-14',
    resourceType: 'ATTENDANT',
    resourceId: '40000000-0000-4000-8000-000000000001',
  },
  {
    planId: '60000000-0000-4000-8000-000000000002',
    conflictingPlanId: '60000000-0000-4000-8000-000000000001',
    conflictingTemplateName: 'Morning 8h',
    conflictingBusinessDate: '2026-10-14',
    resourceType: 'ATTENDANT',
    resourceId: '40000000-0000-4000-8000-000000000001',
  },
];

function seedStatic(client: ReturnType<typeof createTestQueryClient>) {
  client.setQueryData(queryKeys.dispensers('st-1'), DISPENSERS);
  client.setQueryData(queryKeys.shiftTemplates(), TEMPLATES);
  client.setQueryData(queryKeys.paymentTerminals('st-1'), TERMINALS);
  client.setQueryData(queryKeys.users(), STAFF);
}

function seedShiftPage(upNextPlans: ShiftPlanWithAssignments[] = [], overrides = {}) {
  const client = createTestQueryClient();
  seedStatic(client);
  client.setQueryData(queryKeys.shiftStatus('st-1', false), {
    activeShifts: [],
    lastShift: null,
    lastShiftSummary: null,
    templates: TEMPLATES,
    nozzles: [],
    staff: STAFF,
    dispensers: DISPENSERS,
    terminals: TERMINALS,
    ...overrides,
  });
  client.setQueryData(queryKeys.dssrPreview('st-1', '2026-10-14'), null);
  client.setQueryData(queryKeys.businessDayStatus('st-1', '2026-10-14'), {
    requestedState: 'NOT_CREATED',
    openBusinessDays: [],
  });
  client.setQueryData(queryKeys.upNextShiftPlans('st-1'), { plans: upNextPlans });
  return client;
}

let restoreConsole: () => void;
beforeEach(() => {
  openShift.mockReset();
  getShiftStatus.mockReset();
  getShiftPlans.mockReset().mockResolvedValue({ plans: [], warnings: [] });
  getUpNextShiftPlans.mockReset().mockResolvedValue({ plans: [] });
  createShiftPlan.mockReset();
  updateShiftPlan.mockReset();
  deleteShiftPlan.mockReset();
  copyShiftPlans.mockReset();
  listTemplates.mockReset().mockResolvedValue(TEMPLATES);
  listDispensers.mockReset().mockResolvedValue(DISPENSERS);
  listTerminals.mockReset().mockResolvedValue(TERMINALS);
  listUsers.mockReset().mockResolvedValue(STAFF);
  stationDay.current = '2026-10-14';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-14T00:30:00.000Z'));
  restoreConsole = muteExpectedConsoleErrors([/not wrapped in act/, /Warning:/]);
});
afterEach(() => {
  cleanup();
  restoreConsole();
  vi.useRealTimers();
});

describe('Shift Planning Tab & Bridge (#903)', () => {
  it('hides "Up next from plan" strip completely when no planned shifts exist', () => {
    getUpNextShiftPlans.mockResolvedValue({ plans: [] });
    renderWithProviders(
      <ShiftsManagement
        selectedStation={STATION}
        userRole="Manager"
        userName="Anita"
        onNavigate={vi.fn()}
      />,
      { queryClient: seedShiftPage([]) },
    );

    expect(screen.getByText('No shift open')).toBeDefined();
    expect(screen.queryByRole('region', { name: 'Up next from plan' })).toBeNull();
    expect(screen.queryByText(/Up next from plan/i)).toBeNull();
  });

  it('renders read-only Planning mode without write controls when user lacks shifts.plan', () => {
    const client = createTestQueryClient();
    seedStatic(client);
    client.setQueryData(queryKeys.shiftPlans('st-1', '2026-10-13', '2026-10-15'), {
      plans: [planMorning],
      warnings: [],
    });

    renderWithProviders(
      <ShiftPlanningTab
        stationId="st-1"
        currentBusinessDate="2026-10-14"
        dayStartsAt="06:00"
        canPlan={false}
        canOpen={false}
      />,
      { queryClient: client },
    );

    expect(screen.queryByRole('button', { name: /Plan shift/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Copy from yesterday/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Morning 8h.*DU1.*Ravi Kumar/i }));
    expect(screen.getByText(/Read-only view/i)).toBeDefined();
    expect(screen.queryByRole('button', { name: /Save changes/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Skip$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Delete$/i })).toBeNull();
  });

  it('renders Day 24h Gantt + Attendant hours strip (12h times, vertical sub-lanes for overlaps) and switches to Week 24h grid', async () => {
    const client = createTestQueryClient();
    seedStatic(client);
    const duConflictWarnings: ShiftPlanConflictWarning[] = [
      ...conflictWarnings,
      {
        planId: '60000000-0000-4000-8000-000000000001',
        conflictingPlanId: '60000000-0000-4000-8000-000000000002',
        conflictingTemplateName: 'Day 12h',
        conflictingBusinessDate: '2026-10-14',
        resourceType: 'DU',
        resourceId: '30000000-0000-4000-8000-000000000002',
      },
      {
        planId: '60000000-0000-4000-8000-000000000002',
        conflictingPlanId: '60000000-0000-4000-8000-000000000001',
        conflictingTemplateName: 'Morning 8h',
        conflictingBusinessDate: '2026-10-14',
        resourceType: 'DU',
        resourceId: '30000000-0000-4000-8000-000000000002',
      },
    ];
    getShiftPlans.mockResolvedValue({
      plans: [planMorning, planDay12Conflict],
      warnings: duConflictWarnings,
    });
    client.setQueryData(queryKeys.shiftPlans('st-1', '2026-10-13', '2026-10-15'), {
      plans: [planMorning, planDay12Conflict],
      warnings: duConflictWarnings,
    });
    client.setQueryData(queryKeys.shiftPlans('st-1', '2026-10-11', '2026-10-19'), {
      plans: [planMorning, planDay12Conflict],
      warnings: duConflictWarnings,
    });
    client.setQueryData(queryKeys.shiftPlans('st-1', '2026-10-14', '2026-10-16'), {
      plans: [],
      warnings: [],
    });

    renderWithProviders(
      <ShiftPlanningTab
        stationId="st-1"
        currentBusinessDate="2026-10-14"
        dayStartsAt="06:00"
        canPlan
        canOpen
      />,
      { queryClient: client },
    );

    // Day view: 24h Gantt + 12h time labels + terminal labels
    expect(screen.getByTestId('planning-day-view')).toBeDefined();
    const du1Track = screen.getByTestId('du-track-DU1');
    expect(within(du1Track).getByText('Ravi Kumar')).toBeDefined();
    expect(within(du1Track).getByText(/06:00 AM – 02:00 PM/)).toBeDefined();
    expect(within(du1Track).getByText(/HDFC-1, Paytm-1.*\+1 shared/)).toBeDefined();

    // Overlapping plans on DU2 split into separate vertical sub-lanes (both visible & clickable)
    const du2Track = screen.getByTestId('du-track-DU2');
    const du2Bars = within(du2Track).getAllByRole('button');
    expect(du2Bars).toHaveLength(2);
    expect(du2Bars[0].style.height).toContain('50%');
    expect(du2Bars[1].style.height).toContain('50%');
    expect(du2Bars[0].style.top).not.toBe(du2Bars[1].style.top);
    expect(within(du2Bars[0]).getByLabelText('Overlap warning')).toBeDefined();
    expect(within(du2Bars[1]).getByLabelText('Overlap warning')).toBeDefined();

    const attendantStrip = screen.getByTestId('attendant-hours-strip');
    expect(within(attendantStrip).getByText(/20h · 2 shifts/)).toBeDefined();
    expect(within(attendantStrip).getByText(/8h · 1 shift/)).toBeDefined();

    // Switch to Week view: 7-col 24h grid with overlapping lane splitting
    fireEvent.click(screen.getByRole('radio', { name: 'Week' }));
    expect(screen.getByTestId('planning-week-view')).toBeDefined();
    const wedCol = screen.getByTestId('week-col-2026-10-14');
    const wedButtons = within(wedCol).getAllByRole('button');
    expect(wedButtons).toHaveLength(2);
    expect(wedButtons[0].style.width).toContain('50%');
    expect(wedButtons[1].style.width).toContain('50%');

    // Click Thu 15 Oct column header to jump to Day view for that date
    fireEvent.click(screen.getByRole('button', { name: /View 24h day roster for Thu 15 Oct/i }));
    await waitFor(() => expect(screen.getByTestId('planning-day-view')).toBeDefined());
    expect(screen.getByText('Thu 15 Oct')).toBeDefined();
  });

  it('shows overlap conflict warnings in grid and drawer without blocking saves', async () => {
    getShiftPlans.mockResolvedValue({
      plans: [planMorning, planDay12Conflict],
      warnings: conflictWarnings,
    });
    updateShiftPlan.mockResolvedValueOnce({
      plan: planMorning,
      warnings: conflictWarnings,
    });
    const client = createTestQueryClient();
    seedStatic(client);
    client.setQueryData(queryKeys.shiftPlans('st-1', '2026-10-13', '2026-10-15'), {
      plans: [planMorning, planDay12Conflict],
      warnings: conflictWarnings,
    });

    renderWithProviders(
      <ShiftPlanningTab
        stationId="st-1"
        currentBusinessDate="2026-10-14"
        dayStartsAt="06:00"
        canPlan
        canOpen
      />,
      { queryClient: client },
    );

    expect(screen.getByText(/2 overlap warnings on Wed 14 Oct/i)).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: /Morning 8h.*DU1.*Ravi Kumar/i }));
    expect(screen.getByText(/overlap warning.*\(non-blocking\)/i)).toBeDefined();

    const saveBtn = screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(false);
    fireEvent.click(saveBtn);

    await waitFor(() => expect(updateShiftPlan).toHaveBeenCalledTimes(1));
  });

  it('renders OPENED plan as read-only in ShiftPlanDrawer with StatusChip', () => {
    const openedPlan: ShiftPlanWithAssignments = {
      ...planMorning,
      id: '60000000-0000-4000-8000-000000000003',
      status: 'OPENED',
      openedShiftId: 'sh-99',
    };
    getShiftPlans.mockResolvedValue({ plans: [openedPlan], warnings: [] });
    const client = createTestQueryClient();
    seedStatic(client);
    client.setQueryData(queryKeys.shiftPlans('st-1', '2026-10-13', '2026-10-15'), {
      plans: [openedPlan],
      warnings: [],
    });

    renderWithProviders(
      <ShiftPlanningTab
        stationId="st-1"
        currentBusinessDate="2026-10-14"
        dayStartsAt="06:00"
        canPlan
        canOpen
      />,
      { queryClient: client },
    );

    fireEvent.click(screen.getByRole('button', { name: /Morning 8h.*DU1.*Ravi Kumar/i }));
    expect(screen.getByText('Opened')).toBeDefined();
    expect(screen.getByText(/Linked to an opened Shift — editing is disabled/i)).toBeDefined();
    expect(screen.queryByRole('button', { name: /Save changes/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Skip$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Delete$/i })).toBeNull();
  });

  it('supports Skip, Restore, and Delete (via useConfirm dialog) in ShiftPlanDrawer', async () => {
    const skippedPlan: ShiftPlanWithAssignments = { ...planMorning, status: 'SKIPPED' };
    updateShiftPlan
      .mockResolvedValueOnce({ plan: skippedPlan, warnings: [] })
      .mockResolvedValueOnce({ plan: planMorning, warnings: [] });
    deleteShiftPlan.mockResolvedValueOnce({
      planId: planMorning.id,
      archivedAt: '2026-10-14T01:00:00Z',
    });

    const client = createTestQueryClient();
    seedStatic(client);
    getShiftPlans.mockResolvedValue({ plans: [planMorning], warnings: [] });
    client.setQueryData(queryKeys.shiftPlans('st-1', '2026-10-13', '2026-10-15'), {
      plans: [planMorning],
      warnings: [],
    });

    const view = renderWithProviders(
      <ShiftPlanningTab
        stationId="st-1"
        currentBusinessDate="2026-10-14"
        dayStartsAt="06:00"
        canPlan
        canOpen
      />,
      { queryClient: client },
    );

    // Skip flow
    fireEvent.click(screen.getByRole('button', { name: /Morning 8h.*DU1.*Ravi Kumar/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() =>
      expect(updateShiftPlan).toHaveBeenCalledWith(planMorning.id, { status: 'SKIPPED' }),
    );
    view.unmount();

    // Restore flow
    const client2 = createTestQueryClient();
    seedStatic(client2);
    getShiftPlans.mockResolvedValue({ plans: [skippedPlan], warnings: [] });
    client2.setQueryData(queryKeys.shiftPlans('st-1', '2026-10-13', '2026-10-15'), {
      plans: [skippedPlan],
      warnings: [],
    });
    renderWithProviders(
      <ShiftPlanningTab
        stationId="st-1"
        currentBusinessDate="2026-10-14"
        dayStartsAt="06:00"
        canPlan
        canOpen
      />,
      { queryClient: client2 },
    );
    fireEvent.click(screen.getByRole('button', { name: /Morning 8h.*DU1.*Ravi Kumar/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(() =>
      expect(updateShiftPlan).toHaveBeenLastCalledWith(skippedPlan.id, { status: 'PLANNED' }),
    );

    // Delete flow via ConfirmDialog
    fireEvent.click(screen.getByRole('button', { name: /Morning 8h.*DU1.*Ravi Kumar/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete shift plan?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete plan' }));
    await waitFor(() => expect(deleteShiftPlan).toHaveBeenCalledWith(skippedPlan.id));
  });

  it('shows error with Retry in ShiftPlanDrawer when a reference query fails (never "No active templates")', async () => {
    listTemplates.mockRejectedValue(new Error('Templates unavailable'));
    const client = createTestQueryClient();
    client.setQueryData(queryKeys.dispensers('st-1'), DISPENSERS);
    client.setQueryData(queryKeys.paymentTerminals('st-1'), TERMINALS);
    client.setQueryData(queryKeys.users(), STAFF);
    client.setQueryData(queryKeys.shiftPlans('st-1', '2026-10-13', '2026-10-15'), {
      plans: [],
      warnings: [],
    });

    renderWithProviders(
      <ShiftPlanningTab
        stationId="st-1"
        currentBusinessDate="2026-10-14"
        dayStartsAt="06:00"
        canPlan
        canOpen
      />,
      { queryClient: client },
    );

    fireEvent.click(screen.getByRole('button', { name: /Plan shift/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain("Couldn't load shift plan options");
      expect(screen.getByRole('button', { name: 'Retry' })).toBeDefined();
    });
    expect(screen.queryByText('No active templates')).toBeNull();
  });

  it('toasts exact copied vs. skipped counts when copying from yesterday and last week', async () => {
    copyShiftPlans
      .mockResolvedValueOnce({
        copiedCount: 5,
        skippedCount: 2,
        createdPlans: [],
        warnings: [],
        notices: [
          {
            sourcePlanId: 's1',
            targetDate: '2026-10-14',
            templateName: 'Morning 8h',
            reason: 'SLOT_EXISTS',
          },
          {
            sourcePlanId: 's2',
            targetDate: '2026-10-14',
            templateName: 'Day 12h',
            reason: 'SLOT_EXISTS',
          },
        ],
      })
      .mockResolvedValueOnce({
        copiedCount: 12,
        skippedCount: 1,
        createdPlans: [],
        warnings: [],
        notices: [
          {
            sourcePlanId: 's3',
            targetDate: '2026-10-12',
            templateName: 'Night 8h',
            reason: 'SLOT_EXISTS',
          },
        ],
      });

    const client = createTestQueryClient();
    seedStatic(client);
    client.setQueryData(queryKeys.shiftPlans('st-1', '2026-10-13', '2026-10-15'), {
      plans: [],
      warnings: [],
    });
    client.setQueryData(queryKeys.shiftPlans('st-1', '2026-10-11', '2026-10-19'), {
      plans: [],
      warnings: [],
    });

    renderWithProviders(
      <ShiftPlanningTab
        stationId="st-1"
        currentBusinessDate="2026-10-14"
        dayStartsAt="06:00"
        canPlan
        canOpen
      />,
      { queryClient: client },
    );

    fireEvent.click(screen.getByRole('button', { name: /Copy from yesterday/i }));
    expect(await screen.findByText(/Copied 5 shifts · 2 existing slots kept/i)).toBeDefined();

    fireEvent.click(screen.getByRole('radio', { name: 'Week' }));
    fireEvent.click(screen.getByRole('button', { name: /Copy from last week/i }));
    expect(await screen.findByText(/Copied 12 shifts · 1 existing slot kept/i)).toBeDefined();
    expect(copyShiftPlans).toHaveBeenLastCalledWith(
      {
        stationId: 'st-1',
        mode: 'week',
        sourceStartDate: '2026-10-05',
        targetStartDate: '2026-10-12',
      },
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    );
  });

  it('supports multi-select POS ToggleChips per DU and shared duId: null terminals, disabling claimed terminals elsewhere', async () => {
    createShiftPlan.mockResolvedValueOnce({
      plan: planMorning,
      warnings: [],
    });
    const client = createTestQueryClient();
    seedStatic(client);
    client.setQueryData(queryKeys.shiftPlans('st-1', '2026-10-13', '2026-10-15'), {
      plans: [],
      warnings: [],
    });

    renderWithProviders(
      <ShiftPlanningTab
        stationId="st-1"
        currentBusinessDate="2026-10-14"
        dayStartsAt="06:00"
        canPlan
        canOpen
      />,
      { queryClient: client },
    );

    fireEvent.click(screen.getByRole('button', { name: /Plan shift/i }));

    // DU1 is pre-checked; select DU2 as well via pump-ds Checkbox
    fireEvent.click(screen.getByLabelText('DU2'));

    // Pick attendants
    fireEvent.change(
      screen.getByLabelText(/Attendant/i, {
        selector: '#plan-attendant-30000000-0000-4000-8000-000000000001',
      }),
      {
        target: { value: '40000000-0000-4000-8000-000000000001' },
      },
    );
    fireEvent.change(
      screen.getByLabelText(/Attendant/i, {
        selector: '#plan-attendant-30000000-0000-4000-8000-000000000002',
      }),
      {
        target: { value: '40000000-0000-4000-8000-000000000002' },
      },
    );

    // Claim TWO POS terminals on DU1
    const hdfcOnDu1 = screen.getAllByRole('button', { name: /HDFC-1/ })[0];
    const paytmOnDu1 = screen.getAllByRole('button', { name: /Paytm-1/ })[0];
    fireEvent.click(hdfcOnDu1);
    fireEvent.click(paytmOnDu1);

    // DU2 cannot claim HDFC-1 or Paytm-1 (disabled)
    const hdfcOnDu2 = screen.getAllByRole('button', { name: /HDFC-1/ })[1] as HTMLButtonElement;
    expect(hdfcOnDu2.disabled).toBe(true);
    expect(hdfcOnDu2.textContent).toContain('(used)');

    // Claim Pine-Shared in Shift-wide shared terminals section
    const sharedGroup = screen.getByRole('group', { name: 'Shift-wide shared terminals' });
    const sharedPine = within(sharedGroup).getByRole('button', { name: /Pine-Shared/ });
    fireEvent.click(sharedPine);
    const pineOnDu1 = screen.getAllByRole('button', {
      name: /Pine-Shared/,
    })[0] as HTMLButtonElement;
    expect(pineOnDu1.disabled).toBe(true);
    expect(pineOnDu1.textContent).toContain('(shared)');

    const hdfcInShared = within(sharedGroup).getByRole('button', {
      name: /HDFC-1/,
    }) as HTMLButtonElement;
    expect(hdfcInShared.disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));

    await waitFor(() => expect(createShiftPlan).toHaveBeenCalledTimes(1));
    expect(createShiftPlan.mock.calls[0][0]).toEqual({
      stationId: 'st-1',
      businessDate: '2026-10-14',
      shiftTemplateId: '20000000-0000-4000-8000-000000000001',
      assignments: [
        {
          duId: '30000000-0000-4000-8000-000000000001',
          userId: '40000000-0000-4000-8000-000000000001',
        },
        {
          duId: '30000000-0000-4000-8000-000000000002',
          userId: '40000000-0000-4000-8000-000000000002',
        },
      ],
      terminalLinks: [
        {
          terminalId: '50000000-0000-4000-8000-000000000001',
          duId: '30000000-0000-4000-8000-000000000001',
        },
        {
          terminalId: '50000000-0000-4000-8000-000000000002',
          duId: '30000000-0000-4000-8000-000000000001',
        },
        { terminalId: '50000000-0000-4000-8000-000000000003', duId: null },
      ],
      notes: null,
    });
  });

  it('pre-fills OpenShiftForm from "Up next from plan" and submits planId on 1-click Open shift', async () => {
    getUpNextShiftPlans.mockResolvedValue({ plans: [planMorning] });
    openShift.mockResolvedValueOnce({ shift: { id: 'sh-from-plan' } });
    getShiftStatus.mockReturnValue(new Promise(() => {}));

    renderWithProviders(
      <ShiftsManagement
        selectedStation={STATION}
        userRole="Manager"
        userName="Anita"
        onNavigate={vi.fn()}
      />,
      { queryClient: seedShiftPage([planMorning]) },
    );

    const strip = screen.getByRole('region', { name: 'Up next from plan' });
    expect(within(strip).getByText('Morning 8h')).toBeDefined();
    expect(within(strip).getByText(/06:00 AM – 02:00 PM/)).toBeDefined();
    expect(within(strip).getByText(/DU1, DU2/)).toBeDefined();
    expect(within(strip).getByText(/Ravi Kumar, Kiran Nair/)).toBeDefined();

    fireEvent.click(within(strip).getByRole('button', { name: 'Open shift' }));

    expect(
      (
        screen.getByLabelText('Attendant', {
          selector: '#attendant-30000000-0000-4000-8000-000000000001',
        }) as HTMLSelectElement
      ).value,
    ).toBe('40000000-0000-4000-8000-000000000001');
    expect(
      (
        screen.getByLabelText('Attendant', {
          selector: '#attendant-30000000-0000-4000-8000-000000000002',
        }) as HTMLSelectElement
      ).value,
    ).toBe('40000000-0000-4000-8000-000000000002');
    expect(
      (
        screen.getByLabelText('Opening float (₹)', {
          selector: '#float-30000000-0000-4000-8000-000000000001',
        }) as HTMLInputElement
      ).value,
    ).toBe('');

    const startBtn = screen.getByRole('button', {
      name: /Start shift operations/,
    }) as HTMLButtonElement;
    await waitFor(() => expect(startBtn.disabled).toBe(false));
    fireEvent.click(startBtn);

    await waitFor(() => expect(openShift).toHaveBeenCalledTimes(1));
    expect(openShift.mock.calls[0][0]).toMatchObject({
      stationId: 'st-1',
      shiftTemplateId: '20000000-0000-4000-8000-000000000001',
      businessDate: '2026-10-14',
      planId: '60000000-0000-4000-8000-000000000001',
      staffAssignments: [
        {
          duId: '30000000-0000-4000-8000-000000000001',
          userId: '40000000-0000-4000-8000-000000000001',
          openingFloat: 0,
        },
        {
          duId: '30000000-0000-4000-8000-000000000002',
          userId: '40000000-0000-4000-8000-000000000002',
          openingFloat: 0,
        },
      ],
      terminalLinks: [
        {
          terminalId: '50000000-0000-4000-8000-000000000001',
          duId: '30000000-0000-4000-8000-000000000001',
        },
        {
          terminalId: '50000000-0000-4000-8000-000000000002',
          duId: '30000000-0000-4000-8000-000000000001',
        },
        { terminalId: '50000000-0000-4000-8000-000000000003', duId: null },
      ],
    });
  });

  it('UpNextPlanStrip gates actions by permission, shows +N more when >3 plans, and renders error with Retry', () => {
    const onViewRoster = vi.fn();
    const onRetry = vi.fn();
    const fourPlans = [1, 2, 3, 4].map((n) => ({
      ...planMorning,
      id: `p-${n}`,
      templateName: `Shift ${n}`,
    }));

    const { rerender } = renderWithProviders(
      <UpNextPlanStrip
        plans={fourPlans}
        currentBusinessDate="2026-10-14"
        canOpen={false}
        canPlan={false}
        onOpenFromPlan={vi.fn()}
        onSkipPlan={vi.fn()}
        onViewRoster={onViewRoster}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Open shift' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+1 more' }));
    expect(onViewRoster).toHaveBeenCalledTimes(1);

    rerender(
      <UpNextPlanStrip
        plans={[{ ...planMorning, id: 'p-tomorrow', businessDate: '2026-10-15' }]}
        currentBusinessDate="2026-10-14"
        canOpen
        canPlan
        onOpenFromPlan={vi.fn()}
        onSkipPlan={vi.fn()}
        onViewRoster={onViewRoster}
      />,
    );
    expect(screen.getByText('Up next from plan · Thu 15 Oct')).toBeDefined();
    expect(screen.getByText('Thu 15 Oct')).toBeDefined();

    rerender(
      <UpNextPlanStrip
        plans={undefined}
        currentBusinessDate="2026-10-14"
        isError
        onRetry={onRetry}
        canOpen
        canPlan
        onOpenFromPlan={vi.fn()}
        onSkipPlan={vi.fn()}
        onViewRoster={onViewRoster}
      />,
    );
    expect(screen.getByRole('alert').textContent).toContain("Couldn't load upcoming shift plans");
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows error with Retry instead of empty state when shift plans query fails', () => {
    const client = createTestQueryClient();
    seedStatic(client);
    getShiftPlans.mockRejectedValue(new Error('Boom'));

    renderWithProviders(
      <ShiftPlanningTab
        stationId="st-1"
        currentBusinessDate="2026-10-14"
        dayStartsAt="06:00"
        canPlan
        canOpen
      />,
      { queryClient: client },
    );

    return waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain("Couldn't load shift plans");
      expect(screen.getByRole('button', { name: 'Retry' })).toBeDefined();
    });
  });

  it('shows inline duplicate-slot banner, hides redundant overlap warnings, disables Save, and switches to edit mode', async () => {
    const client = createTestQueryClient();
    seedStatic(client);
    client.setQueryData(queryKeys.shiftPlans('st-1', '2026-10-13', '2026-10-15'), {
      plans: [planMorning],
      warnings: [],
    });

    renderWithProviders(
      <ShiftPlanningTab
        stationId="st-1"
        currentBusinessDate="2026-10-14"
        dayStartsAt="06:00"
        canPlan
        canOpen
      />,
      { queryClient: client },
    );

    fireEvent.click(screen.getByRole('button', { name: /Plan shift/i }));

    // Default template is Morning 8h on 2026-10-14, which already exists.
    await waitFor(() => {
      expect(screen.getByText(/A shift plan already exists for/i)).toBeDefined();
    });
    expect(screen.queryByText(/overlap warning/i)).toBeNull();
    expect((screen.getByRole('button', { name: 'Save plan' }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit existing plan' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save changes' })).toBeDefined();
    });
    expect(screen.queryByText(/A shift plan already exists for/i)).toBeNull();
  });

  it('uses "View existing plan" copy when the duplicate slot is already OPENED', async () => {
    const client = createTestQueryClient();
    seedStatic(client);
    client.setQueryData(queryKeys.shiftPlans('st-1', '2026-10-13', '2026-10-15'), {
      plans: [{ ...planMorning, status: 'OPENED', openedShiftId: 'shift-1' }],
      warnings: [],
    });

    renderWithProviders(
      <ShiftPlanningTab
        stationId="st-1"
        currentBusinessDate="2026-10-14"
        dayStartsAt="06:00"
        canPlan
        canOpen
      />,
      { queryClient: client },
    );

    fireEvent.click(screen.getByRole('button', { name: /Plan shift/i }));

    await waitFor(() => {
      expect(screen.getByText(/An opened shift plan already exists for/i)).toBeDefined();
    });
    expect(screen.getByRole('button', { name: 'View existing plan' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Edit existing plan' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Save plan' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
