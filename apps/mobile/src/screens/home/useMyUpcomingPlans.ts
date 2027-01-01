import { useQuery } from '@tanstack/react-query';
import { getAccessToken, refreshAccessToken, TIER } from '@pump/ui';
import { resolveApiUrl } from '../../lib/session.js';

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

/** Normalize the mobile API base URL from `resolveApiUrl()`. */
function apiBaseUrl(): string {
  const raw = resolveApiUrl();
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
