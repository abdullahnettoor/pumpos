import React, { useEffect } from 'react';
import {
  ApplicationShell,
  installSupabaseTokenSource,
  setApiBaseUrl,
  keepSessionFresh,
} from '@pump/ui';
import { environmentTag, showDeveloperSurfaces } from './buildEnv.js';
import { useDesktopUpdates } from './updates/useDesktopUpdates.js';
import { UpdateNotice } from './updates/UpdateNotice.js';

setApiBaseUrl(import.meta.env.VITE_API_URL);

// Requests resolve the live session token per call rather than a stale snapshot.
installSupabaseTokenSource();

// Onboarding is done on the web console only; the desktop app links users there
// and unlocks automatically once the station is READY_FOR_OPERATIONS. Override
// the target with VITE_WEB_URL for dev/preview builds.
const webConsoleUrl =
  (import.meta.env.VITE_WEB_URL as string | undefined) || 'https://console.pumpos.app';

// The environment badge and the developer-only Design System page both key off
// the value baked into the bundle at build time — never off the serving host,
// which is `localhost` in every packaged desktop build (#116). See buildEnv.ts.

const App: React.FC = () => {
  useEffect(() => {
    // A desktop window parked behind another gets its timers throttled, so
    // Supabase's refresh can miss and the token expires in place. Drive the
    // refresh from focus/visibility instead, so returning to an idle window
    // never greets the operator with an auth error.
    return keepSessionFresh();
  }, []);

  /**
   * In-app updates (desktop only). The automatic check fires once at app
   * start, signed in or not (#328), so a build that can no longer sign in can
   * still update itself. It stays silent unless it finds an update (#327), and
   * a failed check lands in the coordinator's state, so nothing here can delay
   * or break the operator's start-up. The manual check lives on the status-bar
   * version.
   */
  const updates = useDesktopUpdates();

  // Status-bar version/update. The version shows on desktop (web passes none).
  // The chip's label and click follow the updater phase, so it reports progress
  // ("Downloading…") without inviting a click on an action already under way,
  // and offers the right next step ("Restart to update") when there is one.
  const updateState = updates.state;
  const update = (() => {
    const s = updateState;
    if (!s)
      return {
        version: null as string | null,
        label: undefined as string | undefined,
        onClick: undefined as (() => void) | undefined,
      };
    switch (s.phase) {
      case 'available':
        return {
          version: s.update.version,
          label: `Update to v${s.update.version}`,
          onClick: updates.download,
        };
      case 'postponed':
        return {
          version: s.update.version,
          label: `Update to v${s.update.version}`,
          onClick: updates.check,
        };
      case 'downloading':
        // In progress: report status, no click.
        return {
          version: s.update.version,
          label: `Downloading v${s.update.version}\u2026`,
          onClick: undefined,
        };
      case 'downloaded':
        return {
          version: s.update.version,
          label: `Install v${s.update.version}`,
          onClick: updates.install,
        };
      case 'installing':
        return {
          version: s.update.version,
          label: `Installing v${s.update.version}\u2026`,
          onClick: undefined,
        };
      case 'relaunch-ready':
        return { version: s.update.version, label: 'Restart to update', onClick: updates.relaunch };
      default:
        // idle / checking / up-to-date / failed → no chip (plain version shows).
        return { version: null, label: undefined, onClick: undefined };
    }
  })();
  return (
    <>
      <ApplicationShell
        platform="desktop"
        webConsoleUrl={webConsoleUrl}
        showDeveloperSurfaces={showDeveloperSurfaces}
        environmentTag={environmentTag}
        appVersion={updates.currentVersion}
        updateAvailableVersion={update.version}
        updateLabel={update.label}
        onUpdate={update.onClick}
        onCheckUpdates={updates.enabled ? updates.check : undefined}
        checkingUpdates={updateState?.phase === 'checking' && updateState.manual}
      />
      <UpdateNotice updates={updates} />
    </>
  );
};
export default App;
