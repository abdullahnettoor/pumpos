import { useQuery } from '@tanstack/react-query';
import { getAccessToken, refreshAccessToken, TIER } from '@pump/ui';

export interface UpcomingPlanDu {
  duId: string;
  duCode: string;
  duName: string;
}

export interface UpcomingShiftPlan {
  planId: string;
  stationId: string;
  stationName: string;
  stationCode: string;
  businessDate: string;
  shiftTemplateId: string;
  templateName: string;
  startTime: string;
  endTime: string;
  dus: UpcomingPlanDu[];
}

interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

/** Centralized query key for the signed-in user's upcoming planned shifts. */
export const myUpcomingPlansQueryKey = ['my-upcoming-plans'] as const;

/** Mirror mobile API base resolution without triggering session side effects on import. */
function apiBaseUrl(): string {
  let raw: string | undefined = import.meta.env.VITE_API_URL as string | undefined;
  if (!raw && typeof window !== 'undefined') {
    const { hostname } = window.location;
    if (hostname === 'm.pumpos.app') raw = 'https://api.pumpos.app';
    else if (hostname === 'm.pumpos.abdullahnettoor.com')
      raw = 'https://api.pumpos.abdullahnettoor.com';
    else if (hostname === 'dev-pumpos-mobile.abdullahnettoor.workers.dev')
      raw = 'https://pumpos-api.abdullahnettoor.workers.dev';
  }
  if (!raw) return 'http://localhost:8787/api';
  let normalized = raw.endsWith('/') ? raw.slice(0, -1) : raw;
  if (!normalized.startsWith('http://') && !normalized.startsWith('https://')) {
    normalized = `https://${normalized}`;
  }
  return `${normalized}/api`;
}

async function requestUpcomingPlans(
  url: string,
  token: string,
  signal?: AbortSignal,
): Promise<
  { ok: true; plans: UpcomingShiftPlan[] } | { ok: false; status: number; message: string }
> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(url, { method: 'GET', headers, signal });
  const body = (await res.json().catch(() => null)) as Envelope<{
    plans?: UpcomingShiftPlan[];
  }> | null;

  if (!res.ok || !body?.success) {
    return {
      ok: false,
      status: res.status,
      message: body?.error?.message || `Request failed (${res.status})`,
    };
  }

  return { ok: true, plans: body.data?.plans ?? [] };
}

export async function fetchMyUpcomingPlans(signal?: AbortSignal): Promise<UpcomingShiftPlan[]> {
  const url = `${apiBaseUrl()}/shifts/my-upcoming-plans`;
  const token = await getAccessToken();
  const first = await requestUpcomingPlans(url, token, signal);
  if (first.ok) return first.plans;
  if (first.status !== 401) throw new Error(first.message);

  const refreshed = await refreshAccessToken();
  if (!refreshed) throw new Error(first.message);

  const second = await requestUpcomingPlans(url, refreshed, signal);
  if (second.ok) return second.plans;
  throw new Error(second.message);
}

/**
 * Self-scoped read of the caller's next 7 Business Days of PLANNED shift
 * assignments across their assigned stations (`GET /api/shifts/my-upcoming-plans`).
 * Operational tier: 15s staleTime, not persisted, no `refetchOnMount: 'always'`.
 */
export function useMyUpcomingPlans() {
  return useQuery({
    queryKey: myUpcomingPlansQueryKey,
    queryFn: ({ signal }) => fetchMyUpcomingPlans(signal),
    ...TIER.operational,
  });
}
