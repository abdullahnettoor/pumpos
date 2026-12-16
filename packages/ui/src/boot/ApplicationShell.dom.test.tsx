/** @vitest-environment jsdom */
import React from 'react';
import { afterEach, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../components/primitives/ToastProvider.js';
import { CloudStationService, CloudAccessService } from '../services/cloud.js';
import { ApplicationShell } from './ApplicationShell.js';
import type { Station } from '@pump/shared';
import type { AppShellProps } from '../components/AppShell.js';
import { useNavIntent, clearNavIntent } from '../nav-intent/store.js';
import { TooltipProvider } from '../components/primitives/Tooltip.js';
import { ConfirmProvider } from '../components/primitives/ConfirmDialog.js';

// Exercise the screen contract without loading a real customer ledger.
vi.mock('../components/Dashboard/DashboardOverview.js', () => ({
  DashboardOverview: ({ onNavigate }: Pick<AppShellProps, 'onNavigate'>) => (
    <button onClick={() => onNavigate('/customers', { focusCustomerId: 'customer-7' })}>
      Open statement
    </button>
  ),
}));
vi.mock('../components/CustomersList.js', () => ({
  CustomersList: function Customers() {
    return <h1>{useNavIntent()?.focusCustomerId ?? 'All customers'}</h1>;
  },
}));

vi.mock('../services/supabase.js', () => {
  let signedOut: () => void;
  return {
    supabase: {
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: 'operator' }, access_token: 'test' } },
        }),
        onAuthStateChange: (listener: (event: string, session: null) => void) => {
          signedOut = () => listener('SIGNED_OUT', null);
          return { data: { subscription: { unsubscribe: vi.fn() } } };
        },
        signOut: async () => signedOut(),
      },
    },
  };
});

afterEach(() => {
  cleanup();
  clearNavIntent();
  history.replaceState(null, '', '/');
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('returns to login and removes cached data and the onboarding draft on sign-out', async () => {
  vi.spyOn(CloudStationService.prototype, 'getCurrentSession').mockRejectedValue(
    new Error('Failed to fetch'),
  );
  const client = mount();
  const logout = await screen.findByRole('button', { name: /sign out/i });
  client.setQueryData(['customers'], 'previous operator');
  localStorage.setItem('pump-onboarding-draft-v2', 'previous draft');
  fireEvent.click(logout);
  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
  expect(client.getQueryData(['customers'])).toBeUndefined();
  expect(localStorage.getItem('pump-onboarding-draft-v2')).toBeNull();
});

function mount(
  platform: 'console' | 'desktop' = 'desktop',
  onboardingStatus: Station['onboardingStatus'] = 'IN_PROGRESS',
  stationError?: Error,
) {
  vi.spyOn(CloudAccessService.prototype, 'getAccess').mockImplementation(
    () => new Promise(() => {}),
  );
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected network request')));
  const stations = vi.spyOn(CloudStationService.prototype, 'getStations').mockResolvedValue([
    {
      id: 'st-1',
      organizationId: 'org',
      name: 'Highway Fuels',
      code: 'HF',
      address: null,
      phone: null,
      onboardingStatus,
      isActive: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      settings: {
        shift_grace_minutes: 15,
        shift_lock_grace_days: 3,
        offline_warning_days: 3,
        offline_critical_days: 7,
      },
    },
  ]);
  if (stationError) stations.mockRejectedValueOnce(stationError);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props =
    platform === 'desktop' ? { platform, webConsoleUrl: 'https://console.example' } : { platform };
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <TooltipProvider>
          <ConfirmProvider>
            <ApplicationShell {...props} />
          </ConfirmProvider>
        </TooltipProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return client;
}

it('opens the requested customer, then clears the selection on plain sidebar navigation', async () => {
  vi.spyOn(CloudStationService.prototype, 'getCurrentSession').mockResolvedValue({
    user: { role: 'Owner', fullName: 'Operator' },
  });
  mount('console', 'READY_FOR_OPERATIONS');
  fireEvent.click(await screen.findByText('Open statement'));
  expect(await screen.findByRole('heading', { name: 'customer-7' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^Customers$/i }));
  expect(await screen.findByRole('heading', { name: 'All customers' })).toBeTruthy();
});

it('offers Staff a retry instead of claiming setup is incomplete when the station fails to load', async () => {
  vi.spyOn(CloudStationService.prototype, 'getCurrentSession').mockResolvedValue({
    user: { role: 'Staff', fullName: 'Operator' },
  });
  mount('desktop', 'IN_PROGRESS', new Error('Station lookup failed'));
  const retry = await screen.findByRole('button', { name: /retry/i });
  expect(screen.queryByText('Station setup in progress')).toBeNull();
  fireEvent.click(retry);
  expect(await screen.findByText('Station setup in progress')).toBeTruthy();
});

it.each(['Owner', 'Manager'])(
  'lets a console %s open the setup wizard before the station is ready',
  async (role) => {
    history.replaceState(null, '', '/#/onboarding');
    vi.spyOn(CloudStationService.prototype, 'getCurrentSession').mockResolvedValue({
      user: { role, fullName: 'Operator' },
    });
    mount('console');
    expect(await screen.findByRole('button', { name: 'Start setup' })).toBeTruthy();
    expect(screen.queryByText('Station setup in progress')).toBeNull();
  },
);

it('tells the operator when a desktop setup recheck fails and lets them retry', async () => {
  vi.spyOn(CloudStationService.prototype, 'getCurrentSession').mockResolvedValue({
    user: { role: 'Owner', fullName: 'Operator' },
  });
  mount();
  const recheck = await screen.findByRole('button', { name: /check again/i });
  vi.mocked(CloudStationService.prototype.getStations).mockRejectedValueOnce(new Error('Offline'));
  fireEvent.click(recheck);
  expect(await screen.findByText(/Could not check station setup/)).toBeTruthy();
  expect(screen.getByRole('button', { name: /check again/i }).hasAttribute('disabled')).toBe(false);
});

it('directs an Owner to finish setup on the web from desktop', async () => {
  vi.spyOn(CloudStationService.prototype, 'getCurrentSession').mockResolvedValue({
    user: { role: 'Owner', fullName: 'Operator' },
  });
  mount();
  expect(
    await screen.findByRole('heading', { name: "Let's finish setting up on the web" }),
  ).toBeTruthy();
});

it.each(['Staff', 'Accountant'])(
  'keeps %s out of navigation until setup is complete',
  async (role) => {
    vi.spyOn(CloudStationService.prototype, 'getCurrentSession').mockResolvedValue({
      user: { role, fullName: 'Operator' },
    });
    mount(role === 'Staff' ? 'console' : 'desktop');
    expect(await screen.findByText('Station setup in progress')).toBeTruthy();
    expect(screen.getByRole('button', { name: /sign out/i })).toBeTruthy();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.queryByText('Dashboard')).toBeNull();
  },
);

it.each([
  [{ code: 'NETWORK' }, 'API server connection failed'],
  [{ status: 403 }, 'User profile connection error'],
  [{}, 'Sign-in failed'],
  [{ message: undefined }, 'Sign-in failed'],
] as const)('shows the profile failure for %o', async (details, title) => {
  vi.spyOn(CloudStationService.prototype, 'getCurrentSession').mockRejectedValue({
    message: 'Unable to verify',
    ...details,
  });
  mount();
  expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
  expect(screen.getByRole('button', { name: /sign out/i })).toBeTruthy();
});
