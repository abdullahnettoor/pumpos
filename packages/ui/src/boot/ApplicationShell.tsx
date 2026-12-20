import { QuickEntryHost } from '../quick-entry/QuickEntryHost.js';
import { OnboardingWizard } from '../components/StationSetup/OnboardingWizard.js';
import { WebOnboardingNotice } from '../components/StationSetup/WebOnboardingNotice.js';
import { StationOverview } from '../components/StationSetup/StationOverview.js';
import { OrganizationOverview } from '../components/Organization/OrganizationOverview.js';
import { FuelPricingPanel } from '../components/StationSetup/FuelPricingPanel.js';
import { DashboardOverview } from '../components/Dashboard/DashboardOverview.js';
import { ShiftsManagement } from '../components/Shifts/ShiftsManagement.js';
import { ExpensesList } from '../components/ExpensesList.js';
import { IncomeList } from '../components/IncomeList.js';
import { PurchasesList } from '../components/PurchasesList.js';
import { CustomersList } from '../components/CustomersList.js';
import { InventoryList } from '../components/InventoryList.js';
import { AccountsPanel } from '../components/finance/AccountsPanel.js';
import { InsightsPage } from '../components/Insights/InsightsPage.js';
import { ReportsOverview } from '../components/ReportsOverview.js';
import { DesignSystem } from '../components/DesignSystem.js';
import React, { useState, useEffect, useCallback } from 'react';
import type { Station } from '@pump/shared';
import { AppShell, type NavItem, type AppShellProps } from '../components/AppShell.js';
import { publishNavIntent, clearNavIntent, type NavIntent } from '../nav-intent/store.js';
import { NAV_PAGES, ROUTES, navTarget, pageRoute } from '../nav-intent/routes.js';
import { SkeletonGrid } from '../pump-ds/skeleton/index.js';
import { useQueryClient } from '@tanstack/react-query';
import { onboardingProvisionedQueryKeys, queryKeys, stationsQueryOptions } from '../query/hooks.js';
import { patchQueryData } from '../query/patches/applyPatch.js';
import { withSavedStation } from '../query/patches/stations.js';

import { can } from '@pump/shared';
import { principalFor } from '../access/effectivePrincipal.js';
import { StationOnboardingLockout } from '../components/StationSetup/StationOnboardingLockout.js';
import { selectBootGate } from './bootGate.js';
import { AuthScreen } from '../components/Auth/AuthScreen.js';
import { Login } from '../components/Auth/Login.js';
import { BootScreen } from '../pump-ds/boot/index.js';
import { Button } from '../pump-ds/button/index.js';
import { supabase } from '../services/supabase.js';
import { useRefreshTask, useRunTask } from '../utils/runTask.js';
import { useShellSession } from './useShellSession.js';
import { DataSection } from '../pump-ds/data-section/index.js';
import type { RouteNavigate } from '../nav-intent/useRoutePath.js';

type Platform = { platform: 'console' } | { platform: 'desktop'; webConsoleUrl: string };

export function ApplicationShell(
  props: Platform &
    Pick<
      AppShellProps,
      | 'environmentTag'
      | 'appVersion'
      | 'updateAvailableVersion'
      | 'updateLabel'
      | 'onUpdate'
      | 'onCheckUpdates'
      | 'checkingUpdates'
    > & { showDeveloperSurfaces?: boolean },
) {
  const {
    session,
    loading,
    profileError,
    userRole,
    selectedStation,
    stationsLoading,
    stationLoadFailure,
    stations,
    pickStation,
    currentPath,
    setCurrentPath,
    userName,
  } = useShellSession();
  const qc = useQueryClient();
  const changeRoute = useCallback<RouteNavigate>(
    (next, options) => {
      setCurrentPath(next, options);
      clearNavIntent();
    },
    [setCurrentPath],
  );
  const isLocalDev = props.showDeveloperSurfaces;
  // A deep-link intent (e.g. open a customer's statement from global search)
  // travels through the nav-intent store rather than as a prop, so the
  // destination can derive from it instead of reacting to it in an effect.
  const navigate = useCallback(
    (path: string, intent?: NavIntent) => {
      // `{ openAccountId }` is an address of its own: `/accounts/<id>` (#576).
      const target = navTarget(path, intent);
      setCurrentPath(target.path);
      publishNavIntent(target.intent);
    },
    [setCurrentPath],
  );
  const [syncStatus, setSyncStatus] = useState<
    'online' | 'offline' | 'synced' | 'pending' | 'failed'
  >(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online');

  // Reflect real browser network status in the top-bar indicator.
  useEffect(() => {
    const update = () => setSyncStatus(navigator.onLine ? 'online' : 'offline');
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  const handleStationChange = (station: Station) => {
    // A pending deep link points at the previous station's entities.
    if (props.platform === 'console') clearNavIntent();
    pickStation(station.id);
    // Dashboard is home for both ready and pre-ready stations (the dashboard
    // shows a getting-started hero until the station is operational).
    setCurrentPath('/dashboard');
  };

  const refresh = useRefreshTask();
  const refreshSetup = (stationId: string) => {
    // Desktop has just fetched the station list to confirm setup on the web.
    const keys = onboardingProvisionedQueryKeys(stationId).filter(
      (key) => props.platform === 'console' || key[0] !== queryKeys.stations()[0],
    );
    refresh(
      () =>
        Promise.all(
          keys.map((queryKey) => qc.invalidateQueries({ queryKey }, { throwOnError: true })),
        ),
      'Station setup saved.',
    );
  };
  const handleOnboardingComplete = (completedStation: Station) => {
    // The wizard returns the accepted Station, including newly created ones.
    patchQueryData<Station[]>(qc, queryKeys.stations(), (list) =>
      list.some((station) => station.id === completedStation.id)
        ? (withSavedStation(list, completedStation) ?? list)
        : [...list, completedStation],
    );
    pickStation(completedStation.id);
    navigate('/dashboard');
    refreshSetup(completedStation.id);
  };

  const [rechecking, setRechecking] = useState(false);
  const handleOnboardingRecheck = async () => {
    try {
      setRechecking(true);
      // Explicitly recheck the web setup instead of reusing the 24-hour station cache.
      const list = await qc.fetchQuery({ ...stationsQueryOptions(), staleTime: 0 });
      const station = list.find((s) => s.id === selectedStation?.id) || list[0];
      if (station?.onboardingStatus === 'READY_FOR_OPERATIONS') refreshSetup(station.id);
    } finally {
      setRechecking(false);
    }
  };
  const runTask = useRunTask();
  const handleLogout = async () => {
    await supabase.auth.signOut();
  };
  const isStationReady = selectedStation?.onboardingStatus === 'READY_FOR_OPERATIONS';
  const canOnboard = !!userRole && can(principalFor(userRole), 'station.onboard');
  const gate = selectBootGate({
    hasSession: !!session,
    loading,
    profileError: !!profileError,
    userRole,
    stationsLoading,
    stationReady: isStationReady,
    notReadyTakesOver: props.platform === 'desktop' || !canOnboard,
  });
  if (gate === 'boot') return <BootScreen />;
  if (!session) return <Login />;
  if (profileError) {
    const network =
      profileError.code === 'NETWORK' ||
      /network ?error|failed to fetch|load failed|connection refused|econnrefused|err_connection_refused/i.test(
        profileError.message,
      );
    const forbidden =
      profileError.code === 'FORBIDDEN' ||
      profileError.status === 403 ||
      /profile inactive|profile not found/i.test(profileError.message);
    return (
      <AuthScreen
        title={
          network
            ? 'API server connection failed'
            : forbidden
              ? 'User profile connection error'
              : 'Sign-in failed'
        }
      >
        <div className="flex flex-col gap-4 text-[13px] text-ink-muted">
          <p role="alert" className="rounded-input bg-danger-bg p-3 text-danger-fg">
            {profileError.message}
          </p>
          {network ? (
            <p>Check your connection and try again.</p>
          ) : forbidden ? (
            <p>
              Ask an administrator to check your access. Your user ID is{' '}
              <span className="break-all font-mono">{session.user.id}</span>.
            </p>
          ) : (
            <p>Something went wrong while verifying your session. Try signing out and back in.</p>
          )}
          <Button onClick={() => runTask(handleLogout(), 'Could not sign out.')}>
            Sign out and try again
          </Button>
        </div>
      </AuthScreen>
    );
  }
  if (stationLoadFailure)
    return (
      <AuthScreen title="Station access">
        <DataSection title="stations" query={stationLoadFailure} placeholderHeight={80}>
          {null}
        </DataSection>
        <Button onClick={() => runTask(handleLogout(), 'Could not sign out.')}>Sign out</Button>
      </AuthScreen>
    );
  if (!isStationReady && !canOnboard)
    return (
      <StationOnboardingLockout onSignOut={() => runTask(handleLogout(), 'Could not sign out.')} />
    );
  if (!userRole) return <BootScreen />;
  if (props.platform === 'desktop' && !isStationReady)
    return (
      <WebOnboardingNotice
        webUrl={props.webConsoleUrl}
        role={userRole}
        userName={userName}
        onRecheck={() => runTask(handleOnboardingRecheck(), 'Could not check station setup.')}
        onSignOut={handleLogout}
        rechecking={rechecking}
      />
    );
  const navAssumesReady = isStationReady || stationsLoading;
  const effectivePath =
    !stationsLoading &&
    !isStationReady &&
    currentPath !== '/onboarding' &&
    currentPath !== '/organization'
      ? '/dashboard'
      : currentPath;

  const navItems: NavItem[] = navAssumesReady
    ? [...NAV_PAGES]
    : [
        { label: 'Dashboard', path: '/dashboard', icon: 'dashboard' },
        {
          label: 'Organization',
          path: '/organization',
          icon: 'organization',
          permission: 'station.onboard',
        },
      ];

  const navItemsWithDev: NavItem[] = isLocalDev
    ? [...navItems, { label: 'Design system', path: '/design-system', icon: 'design-system' }]
    : navItems;

  const renderContent = () => {
    if (loading || stationsLoading) return <SkeletonGrid count={6} />;
    // A detail route (`/accounts/<id>`) renders its page.
    switch (pageRoute(effectivePath)) {
      case '/onboarding':
        if (props.platform === 'desktop') return <div>Not found</div>;
        return (
          <OnboardingWizard
            onOnboardingComplete={handleOnboardingComplete}
            onExit={() => navigate('/dashboard')}
            userName={userName}
          />
        );
      case '/dashboard':
        return (
          <DashboardOverview
            selectedStation={selectedStation}
            userRole={userRole}
            userName={userName}
            onNavigate={navigate}
          />
        );

      case '/setup/station':
        return (
          <StationOverview
            selectedStation={selectedStation}
            userRole={userRole}
            onStationSelected={(station: Station | null) => pickStation(station?.id ?? null)}
          />
        );

      case '/shifts':
        return (
          <ShiftsManagement
            selectedStation={selectedStation}
            userRole={userRole}
            userName={userName}
            onNavigate={navigate}
            route={currentPath}
            onRouteChange={changeRoute}
          />
        );
      case '/expenses':
        return <ExpensesList selectedStation={selectedStation} userRole={userRole} />;
      case '/income':
        return <IncomeList selectedStation={selectedStation} userRole={userRole} />;
      case ROUTES.suppliers:
        return <PurchasesList selectedStation={selectedStation} />;
      case '/inventory':
        return <InventoryList selectedStation={selectedStation} userRole={userRole} />;
      case '/pricing':
        return <FuelPricingPanel selectedStation={selectedStation} />;
      case '/accounts':
        return (
          <AccountsPanel
            selectedStation={selectedStation}
            route={currentPath}
            onNavigate={changeRoute}
          />
        );
      case '/customers':
        return <CustomersList selectedStation={selectedStation} userRole={userRole} />;
      case ROUTES.insights:
        return <InsightsPage selectedStation={selectedStation} userRole={userRole} />;
      case '/reports':
        return (
          <ReportsOverview
            selectedStation={selectedStation}
            userRole={userRole}
            route={currentPath}
            onRouteChange={changeRoute}
          />
        );
      case '/organization':
        return (
          <OrganizationOverview
            stations={stations}
            selectedStation={selectedStation}
            onStationChange={handleStationChange}
            onNavigate={navigate}
          />
        );
      case '/design-system':
        return isLocalDev ? <DesignSystem /> : <div>Not found</div>;
      default:
        return <div>Not found</div>;
    }
  };
  if (props.platform === 'console' && currentPath === '/onboarding') return renderContent();
  return (
    <AppShell
      navItems={navItemsWithDev}
      currentPath={effectivePath}
      onNavigate={navigate}
      userRole={userRole}
      userName={userName}
      syncStatus={syncStatus}
      pendingSyncCount={0}
      onLogout={handleLogout}
      stations={stations}
      selectedStation={selectedStation}
      stationsLoading={stationsLoading}
      onStationChange={handleStationChange}
      environmentTag={props.environmentTag}
      stationReady={!!isStationReady}
      appVersion={props.appVersion}
      updateAvailableVersion={props.updateAvailableVersion}
      updateLabel={props.updateLabel}
      onUpdate={props.onUpdate}
      onCheckUpdates={props.onCheckUpdates}
      checkingUpdates={props.checkingUpdates}
    >
      {renderContent()}
      <QuickEntryHost selectedStation={selectedStation} userRole={userRole} />
    </AppShell>
  );
}
