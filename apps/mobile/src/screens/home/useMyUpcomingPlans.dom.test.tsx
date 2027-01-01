// @vitest-environment jsdom
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const auth = vi.hoisted(() => ({
  getAccessToken: vi.fn(async () => 'token-1'),
  refreshAccessToken: vi.fn(async () => 'token-2'),
}));

vi.mock('@pump/ui', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getAccessToken: auth.getAccessToken,
    refreshAccessToken: auth.refreshAccessToken,
  };
});

const { myUpcomingPlansQueryKey, useMyUpcomingPlans } = await import('./useMyUpcomingPlans.js');

const SAMPLE_PLAN = {
  planId: 'p-1',
  stationId: 'st-1',
  stationName: 'Highway Fuels',
  stationCode: 'HF',
  businessDate: '2026-10-10',
  shiftTemplateId: 'tpl-1',
  templateName: 'Morning 8h',
  startTime: '06:00:00',
  endTime: '14:00:00',
  dus: [{ duId: 'du-1', duCode: 'DU1', duName: 'Dispenser 1' }],
};

function makeWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

describe('useMyUpcomingPlans', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    auth.getAccessToken.mockClear();
    auth.refreshAccessToken.mockClear();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fetches GET /api/shifts/my-upcoming-plans with bearer token and caches under the centralized operational key', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ success: true, data: { plans: [SAMPLE_PLAN] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const { client, wrapper } = makeWrapper();
    const { result } = renderHook(() => useMyUpcomingPlans(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([SAMPLE_PLAN]);
    expect(client.getQueryData(myUpcomingPlansQueryKey)).toEqual([SAMPLE_PLAN]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/api\/shifts\/my-upcoming-plans$/);
    expect(init.method).toBe('GET');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token-1');
  });

  it('refreshes the access token once on 401 and retries', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false, error: { message: 'Expired' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, data: { plans: [SAMPLE_PLAN] } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    const { wrapper } = makeWrapper();
    const { result } = renderHook(() => useMyUpcomingPlans(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(auth.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((fetchMock.mock.calls[1]![1].headers as Record<string, string>).Authorization).toBe(
      'Bearer token-2',
    );
  });

  it('surfaces errors when the API returns failure', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ success: false, error: { message: 'Server error' } }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const { wrapper } = makeWrapper();
    const { result } = renderHook(() => useMyUpcomingPlans(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Server error');
  });
});
