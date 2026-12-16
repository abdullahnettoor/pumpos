import type { OperatorRole } from '@pump/shared';
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import { CloudStationService, setAuthToken } from '../services/cloud.js';
import { startSession } from '../services/auth/sessionBootstrap.js';
import { clearStoredOnboardingDraft } from '../components/StationSetup/onboardingDraft.js';
import { stationsQueryOptions } from '../query/hooks.js';
import { clearClientSessionData } from '../query/queryClient.js';
import { useEffectivePrincipal } from '../access/effectivePrincipal.js';
import { useSelectedStation } from './useSelectedStation.js';
import { startSessionBoot } from './sessionBoot.js';
import { useRoutePath } from '../nav-intent/useRoutePath.js';
const stationService = new CloudStationService();

export function useShellSession() {
  const [currentPath, setCurrentPath] = useRoutePath('/dashboard');
  const [loading, setLoading] = useState(true);

  // Supabase Auth and Backend user context states
  const [session, setSession] = useState<Session | null>(null);
  const [userRole, setUserRole] = useState<OperatorRole | null>(null);
  // Effective Permissions (Access Document), refreshed on focus and every minute;
  // re-renders this root so every screen re-reads them (ADR 0013).
  useEffectivePrincipal(userRole);
  const [userName, setUserName] = useState<string>('');
  const [profileError, setProfileError] = useState<{
    message: string;
    code?: string;
    status?: number;
  } | null>(null);
  const stationState = useSelectedStation(!!session);
  const { pickStation } = stationState;

  const lastUserIdRef = useRef<string | null>(null);
  const resolvedRef = useRef(false);
  const qc = useQueryClient();

  const handleSession = async (currentSession: Session | null) => {
    const isSameUser = lastUserIdRef.current === (currentSession?.user?.id || null);
    setSession(currentSession);
    setProfileError(null);

    if (currentSession) {
      // Pass the JWT token to our request headers wrapper
      setAuthToken(currentSession.access_token);

      // If it's the same user session and we've already resolved permissions, skip resetting/re-fetching
      // (uses a ref, not the captured `userRole`, to avoid a stale-closure flash on tab refocus).
      if (isSameUser && resolvedRef.current) {
        return;
      }

      // Account switch within the same tab: purge the previous user's cached
      // (and persisted) data so their stations/products never bleed through.
      if (lastUserIdRef.current && lastUserIdRef.current !== currentSession.user.id) {
        clearClientSessionData(qc);
        clearStoredOnboardingDraft();
      }

      lastUserIdRef.current = currentSession.user.id;
      pickStation(null);

      try {
        setLoading(true);
        // Both requests go out together. The station list needs the JWT (set
        // just above), not the resolved role, so there is nothing to wait for —
        // and only the session is awaited, because only the session gates the
        // shell. Stations land in the query cache that `useStations` reads.
        const sessionData = await startSessionBoot<{
          user: { role: OperatorRole | null; fullName?: string | null; email: string };
        }>({
          loadSession: () => stationService.getCurrentSession(),
          prefetchStations: () => qc.prefetchQuery(stationsQueryOptions()),
        });
        // A session with no role would otherwise strand the operator: the gate
        // holds the boot screen while the role is null, and that screen has no
        // sign-out. Treat it as a failed lookup so they get the error card and
        // its escape hatch instead of a spinner that never resolves.
        if (!sessionData.user.role) {
          throw new Error('Your account has no role assigned. Ask an Owner to grant access.');
        }
        setUserRole(sessionData.user.role);
        resolvedRef.current = true;
        setUserName(sessionData.user.fullName?.trim() || sessionData.user.email);

        // Leave the login route as soon as we know who the user is, rather than
        // waiting on the station list the way this used to. Nothing here needs
        // stations: an unonboarded station is handled by the render gate, which
        // owns that decision once the list settles.
        setCurrentPath((prev) => (prev === '/login' ? '/dashboard' : prev));
      } catch (err) {
        console.error('Failed to resolve backend profile:', err);
        const failure = err && typeof err === 'object' ? err : {};
        setProfileError({
          message:
            ('message' in failure && typeof failure.message === 'string' && failure.message) ||
            'Verification failed.',
          code: 'code' in failure && typeof failure.code === 'string' ? failure.code : undefined,
          status:
            'status' in failure && typeof failure.status === 'number' ? failure.status : undefined,
        });
        setUserRole(null);
        resolvedRef.current = false;
        lastUserIdRef.current = null;
      } finally {
        setLoading(false);
      }
    } else {
      // Clear token and states
      lastUserIdRef.current = null;
      resolvedRef.current = false;
      setAuthToken('');
      pickStation(null);
      setUserRole(null);
      setUserName('');
      setLoading(false);
      setCurrentPath('/login');
      clearClientSessionData(qc);
      clearStoredOnboardingDraft();
    }
  };

  // handleSession is re-created on every render (it closes over most of this
  // component's state), so the subscription reads it through a ref rather than
  // depending on it. Depending on it would tear down and re-establish the auth
  // listener — and re-read the stored session — on every single render.
  const handleSessionRef = useRef(handleSession);
  useEffect(() => {
    handleSessionRef.current = handleSession;
  });

  useEffect(() => {
    // Reads the stored session, then keeps listening. A failed read falls back
    // to the signed-out path rather than leaving the operator on a spinner —
    // see startSession in @pump/ui, which is covered by its own tests.
    const { stop } = startSession((session) => handleSessionRef.current(session as Session | null));
    return stop;
  }, []);
  return {
    session,
    loading,
    userRole,
    userName,
    profileError,
    ...stationState,
    currentPath,
    setCurrentPath,
  };
}
