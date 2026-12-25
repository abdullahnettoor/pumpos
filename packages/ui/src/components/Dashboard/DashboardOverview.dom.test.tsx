// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Station } from '@pump/shared';

const hooks = vi.hoisted(() => ({
  useCustomers: vi.fn(),
  useSuppliers: vi.fn(),
  useUsers: vi.fn(),
  useDesktopDownloads: vi.fn(),
}));
vi.mock('../../query/hooks.js', () => hooks);
vi.mock('./frame/Dashboard.js', () => ({
  Dashboard: ({ aboveBoard }: { aboveBoard?: React.ReactNode }) => (
    <div>
      {aboveBoard}
      <div data-testid="board" />
    </div>
  ),
}));

import { DashboardOverview } from './DashboardOverview.js';

const makeStation = (organizationId = 'org-1') =>
  ({
    id: `st-${organizationId}`,
    organizationId,
    name: 'Highway',
    code: 'HW',
    onboardingStatus: 'READY_FOR_OPERATIONS',
  }) as unknown as Station;

const READY = makeStation('org-1');

const overview = (role: 'Owner' | 'Manager' | 'Accountant' | 'Staff', station: Station = READY) => (
  <DashboardOverview
    selectedStation={station}
    userRole={role}
    userName="Sam"
    onNavigate={vi.fn()}
  />
);

const mount = (role: 'Owner' | 'Manager' | 'Accountant' | 'Staff', station: Station = READY) =>
  render(overview(role, station));

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  hooks.useCustomers.mockReturnValue({ data: [] });
  hooks.useSuppliers.mockReturnValue({ data: [] });
  hooks.useUsers.mockReturnValue({ data: [{}] });
  hooks.useDesktopDownloads.mockReturnValue({ data: undefined });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('DashboardOverview Getting Started (ready station)', () => {
  it('shows the dismissible checklist above the board while steps remain', () => {
    mount('Owner');
    const dismiss = screen.getByRole('button', { name: 'Dismiss getting started' });
    const board = screen.getByTestId('board');
    expect(dismiss.compareDocumentPosition(board) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('stays dismissed after Dismiss, across remounts', () => {
    const first = mount('Owner');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss getting started' }));
    expect(screen.queryByRole('button', { name: 'Dismiss getting started' })).toBeNull();
    first.unmount();
    mount('Owner');
    expect(screen.queryByRole('button', { name: 'Dismiss getting started' })).toBeNull();
  });

  it('keeps dismissal separate per Organization', () => {
    const first = mount('Owner', makeStation('org-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss getting started' }));
    expect(screen.queryByRole('button', { name: 'Dismiss getting started' })).toBeNull();
    first.unmount();

    mount('Owner', makeStation('org-2'));
    expect(screen.getByRole('button', { name: 'Dismiss getting started' })).toBeTruthy();
  });

  it('honours the legacy global dismissal key for existing users', () => {
    localStorage.setItem('pumpos_gs_dismissed', '1');
    mount('Owner', makeStation('org-1'));
    expect(screen.queryByRole('button', { name: 'Dismiss getting started' })).toBeNull();
  });

  it('is not shown to roles that cannot onboard', () => {
    mount('Staff');
    expect(screen.queryByRole('button', { name: 'Dismiss getting started' })).toBeNull();
    expect(screen.getByTestId('board')).toBeTruthy();
  });

  it('does not flash while checklist queries are still loading for an already-completed station', () => {
    localStorage.setItem('pumpos_gs_skipped:org-1', JSON.stringify(['desktop']));
    hooks.useUsers.mockReturnValue({ data: undefined });
    hooks.useSuppliers.mockReturnValue({ data: undefined });
    hooks.useCustomers.mockReturnValue({ data: undefined });

    const view = mount('Owner');
    expect(screen.queryByRole('button', { name: 'Dismiss getting started' })).toBeNull();

    // Even when only some queries have resolved, still wait before deciding
    hooks.useUsers.mockReturnValue({ data: [{}, {}] });
    view.rerender(overview('Owner'));
    expect(screen.queryByRole('button', { name: 'Dismiss getting started' })).toBeNull();

    // Once all queries resolve and all steps are done/skipped, it stays hidden
    hooks.useSuppliers.mockReturnValue({ data: [{}] });
    hooks.useCustomers.mockReturnValue({ data: [{}] });
    view.rerender(overview('Owner'));
    expect(screen.queryByRole('button', { name: 'Dismiss getting started' })).toBeNull();
  });

  it('appears once checklist queries resolve with incomplete steps', () => {
    hooks.useUsers.mockReturnValue({ data: undefined });
    hooks.useSuppliers.mockReturnValue({ data: undefined });
    hooks.useCustomers.mockReturnValue({ data: undefined });

    const view = mount('Owner');
    expect(screen.queryByRole('button', { name: 'Dismiss getting started' })).toBeNull();

    hooks.useUsers.mockReturnValue({ data: [{}] });
    hooks.useSuppliers.mockReturnValue({ data: [] });
    hooks.useCustomers.mockReturnValue({ data: [] });
    view.rerender(overview('Owner'));
    expect(screen.getByRole('button', { name: 'Dismiss getting started' })).toBeTruthy();
  });
});
