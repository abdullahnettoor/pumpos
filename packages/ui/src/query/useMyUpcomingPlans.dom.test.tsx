// @vitest-environment jsdom
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { CloudShiftService } from '../services/cloud.js';
import { setTokenSource, resetAuthTokenState } from '../services/auth/tokenStore.js';
import { queryKeys, useMyUpcomingPlans } from './hooks.js';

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

describe('CloudShiftService.getMyUpcomingPlans & useMyUpcomingPlans', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    resetAuthTokenState();
    setTokenSource({
      getToken: async () => 'token-1',
      refresh: async () => 'token-2',
    });
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetAuthTokenState();
  });

  it('fetches GET /shifts/my-upcoming-plans and caches under queryKeys.myUpcomingPlans()', async () => {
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
    expect(client.getQueryData(queryKeys.myUpcomingPlans())).toEqual([SAMPLE_PLAN]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/api\/shifts\/my-upcoming-plans$/);
    expect(init.method).toBeUndefined();
  });

  it('returns [] when data.plans is missing and surfaces API errors', async () => {
    const svc = new CloudShiftService();
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ success: true, data: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(await svc.getMyUpcomingPlans()).toEqual([]);

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ success: false, error: { message: 'Server error' } }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await expect(svc.getMyUpcomingPlans()).rejects.toThrow('Server error');
  });
});
