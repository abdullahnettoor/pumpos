import React from 'react';
import {
  AcceptInvite,
  ApplicationShell,
  installSupabaseTokenSource,
  setApiBaseUrl,
} from '@pump/ui';
import { MobileBlock, useIsUnsupportedMobile } from './MobileBlock.js';

const resolveApiUrl = (): string | undefined => {
  if (import.meta.env.VITE_API_URL) return import.meta.env.VITE_API_URL as string;
  if (typeof window !== 'undefined') {
    const { hostname } = window.location;
    if (hostname === 'console.pumpos.app') return 'https://api.pumpos.app';
    if (hostname === 'console.pumpos.abdullahnettoor.com')
      return 'https://api.pumpos.abdullahnettoor.com';
    if (hostname === 'dev-pumpos-console.abdullahnettoor.workers.dev')
      return 'https://pumpos-api.abdullahnettoor.workers.dev';
  }
  return undefined;
};

setApiBaseUrl(resolveApiUrl());

// Requests resolve the live session token per call rather than a stale snapshot.
installSupabaseTokenSource();

const environmentTag = (() => {
  const explicitEnv = (import.meta.env.VITE_APP_ENV as string | undefined)?.toLowerCase();
  if (explicitEnv === 'preview') return 'Preview';
  if (explicitEnv === 'dev' || explicitEnv === 'development') return 'Dev';
  if (import.meta.env.DEV) return 'Dev';

  if (typeof window !== 'undefined') {
    const hostname = window.location.hostname;
    // Dev domain or localhost
    if (hostname === 'localhost') return 'Local';
    if (hostname === 'console.pumpos.abdullahnettoor.com') return 'Preview';
    if (hostname === 'dev-pumpos-console.abdullahnettoor.workers.dev') return 'Dev';
    // Cloudflare preview env deploys as <worker-name>-preview.<subdomain>.workers.dev
    if (hostname.includes('-preview.')) return 'Preview';
  }
  return null;
})();

// Local development only: the Design System reference tab is never shown in
// deployed (dev/preview/prod) builds.
const isLocalDev = (() => {
  if (import.meta.env.DEV) return true;
  if (typeof window !== 'undefined') {
    const h = window.location.hostname;
    return h === 'localhost' || h === '127.0.0.1';
  }
  return false;
})();

export const App: React.FC = () => {
  const isUnsupportedMobile = useIsUnsupportedMobile();
  // Invite / set-password landing. Handled before any device or session gate so
  // an owner can open the emailed invite on a phone and set their password. The
  // client parses the token from the URL; on completion we return to `/` where
  // the normal session bootstrap routes them (Organization hub / desktop notice
  // when no station is ready yet).
  const isAcceptInvite =
    typeof window !== 'undefined' &&
    window.location.pathname.replace(/\/+$/, '') === '/accept-invite';
  if (isAcceptInvite) {
    return <AcceptInvite onDone={() => window.location.assign('/')} />;
  }

  // Unsupported-device gate (fallback to the edge Worker redirect).
  if (isUnsupportedMobile) {
    return <MobileBlock />;
  }
  return (
    <ApplicationShell
      platform="console"
      environmentTag={environmentTag}
      showDeveloperSurfaces={isLocalDev}
      appVersion={__APP_VERSION__}
    />
  );
};
export default App;
