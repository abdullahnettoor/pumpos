/**
 * @vitest-environment jsdom
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithProviders } from '../../test/renderWithProviders.js';
import type { DailyTankDipsResponse } from '../../services/cloud.js';
import { DailyDipEntryView } from './DailyDipEntryView.js';

const clock = { timeZone: 'Asia/Kolkata', dayStartsAt: '06:00' };

const DIPS_RESPONSE: DailyTankDipsResponse = {
  businessDate: '2026-12-09',
  currentBusinessDate: '2026-12-09',
  isToday: true,
  businessDayStatus: 'OPEN',
  openShiftAtStation: false,
  tanks: [
    {
      tankId: 't-1',
      tankName: 'Tank 1',
      productId: 'p-ms',
      productName: 'MS Petrol',
      productCode: 'MS',
      productUnit: 'L',
      varianceTolerancePct: 0.5, // limit on 2000 L sales = 10 L
      openingQuantity: 10000,
      receivedQuantity: 5000,
      soldQuantity: 2000,
      adjustedQuantity: 0,
      expectedQuantity: 13000,
      latestDip: null,
    },
    {
      tankId: 't-2',
      tankName: 'Tank 2',
      productId: 'p-hsd',
      productName: 'HSD Diesel',
      productCode: 'HSD',
      productUnit: 'L',
      varianceTolerancePct: 0.5, // limit on 4000 L sales = 20 L
      openingQuantity: 15000,
      receivedQuantity: 0,
      soldQuantity: 4000,
      adjustedQuantity: 0,
      expectedQuantity: 11000,
      latestDip: null,
    },
  ],
};

function mockFetch(
  dipsData = DIPS_RESPONSE,
  onPostCount?: (body: any, headers: Headers) => Response | void,
) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url =
      typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
    if (url.includes('/transactions/inventory/daily-dips')) {
      return new Response(JSON.stringify({ success: true, data: dipsData }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (init?.method === 'POST' && url.includes('/transactions/inventory/count')) {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      const headers = new Headers(init.headers);
      const custom = onPostCount?.(body, headers);
      if (custom) return custom;
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            variance: { id: 'var-1', ...body },
            expectedQuantity: 13000,
            actualQuantity: body.actualQuantity,
            varianceQuantity: body.actualQuantity - 13000,
            warnings: [],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ success: true, data: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

describe('DailyDipEntryView (B3, #729)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-09T10:00:00.000Z'));
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('computes live variance and auto-remark, highlights loss over tolerance in red, and posts counts', async () => {
    const posted: any[] = [];
    mockFetch(DIPS_RESPONSE, (body) => {
      posted.push(body);
    });

    renderWithProviders(<DailyDipEntryView stationId="st-1" clock={clock} canRecord={true} />);

    const row1 = (await screen.findByText('Tank 1')).closest('tr')!;
    const row2 = screen.getByText('Tank 2').closest('tr')!;

    // Tank 1: expected 13000, sales 2000, tolerance 0.5% (10 L). Dip 12950 -> -50 L -> Loss (red)
    fireEvent.change(within(row1).getByLabelText('Dip reading for Tank 1'), {
      target: { value: '12950' },
    });
    expect(within(row1).getByText('Loss').parentElement?.className).toContain('text-danger-fg');
    expect(within(row1).getByText(/[−-]50\.00\s*L/).className).toContain('text-danger-fg');

    fireEvent.change(within(row1).getByLabelText('Variance reason for Tank 1'), {
      target: { value: 'Leakage' },
    });

    // Tank 2: expected 11000, sales 4000, tolerance 0.5% (20 L). Dip 10990 -> -10 L -> Evaporation Loss
    fireEvent.change(within(row2).getByLabelText('Dip reading for Tank 2'), {
      target: { value: '10990' },
    });
    expect(within(row2).getByText('Evaporation Loss')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Save dips/i }));

    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted).toEqual([
      {
        stationId: 'st-1',
        tankId: 't-1',
        actualQuantity: 12950,
        businessDate: '2026-12-09',
        reason: 'Leakage',
      },
      {
        stationId: 'st-1',
        tankId: 't-2',
        actualQuantity: 10990,
        businessDate: '2026-12-09',
      },
    ]);
    expect(await screen.findByText(/Saved dip readings for 2 tanks/i)).toBeTruthy();
  });

  it('does not re-post already-saved tanks when a later tank fails', async () => {
    const posted: Array<{ tankId: string; key: string | null }> = [];
    let failSecondTank = true;

    mockFetch(DIPS_RESPONSE, (body, headers) => {
      posted.push({ tankId: body.tankId, key: headers.get('Idempotency-Key') });
      if (body.tankId === 't-2' && failSecondTank) {
        return new Response(
          JSON.stringify({
            success: false,
            error: { code: 'INTERNAL_ERROR', message: 'Temporary failure' },
          }),
          { status: 500, headers: { 'Content-Type': 'application/json' } },
        );
      }
    });

    renderWithProviders(<DailyDipEntryView stationId="st-1" clock={clock} canRecord={true} />);

    const row1 = (await screen.findByText('Tank 1')).closest('tr')!;
    const row2 = screen.getByText('Tank 2').closest('tr')!;

    fireEvent.change(within(row1).getByLabelText('Dip reading for Tank 1'), {
      target: { value: '13000' },
    });
    fireEvent.change(within(row2).getByLabelText('Dip reading for Tank 2'), {
      target: { value: '10990' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Save dips/i }));

    expect(await screen.findByText(/Temporary failure/i)).toBeTruthy();
    expect(posted.map((p) => p.tankId)).toEqual(['t-1', 't-2']);

    // Retry: Tank 1 was already saved and cleared, so only Tank 2 is posted!
    failSecondTank = false;
    fireEvent.click(screen.getByRole('button', { name: /Save dips/i }));

    await waitFor(() => expect(posted).toHaveLength(3));
    expect(posted[2].tankId).toBe('t-2');
    expect(await screen.findByText(/Saved dip reading for 1 tank/i)).toBeTruthy();
  });

  it('allows recording dips on a past still-open Business Day and locks closed Business Days', async () => {
    const openPast: DailyTankDipsResponse = {
      ...DIPS_RESPONSE,
      businessDate: '2026-12-08',
      isToday: false,
      businessDayStatus: 'OPEN',
    };
    const posted: any[] = [];
    mockFetch(openPast, (body) => {
      posted.push(body);
    });

    const { unmount } = renderWithProviders(
      <DailyDipEntryView stationId="st-1" clock={clock} canRecord={true} />,
    );

    const row1 = (await screen.findByText('Tank 1')).closest('tr')!;
    fireEvent.change(within(row1).getByLabelText('Dip reading for Tank 1'), {
      target: { value: '12990' },
    });
    expect(screen.getByRole('button', { name: /Save dips/i })).toBeTruthy();
    unmount();

    mockFetch({
      ...DIPS_RESPONSE,
      businessDate: '2026-12-08',
      isToday: false,
      businessDayStatus: 'CLOSED',
      tanks: [
        {
          ...DIPS_RESPONSE.tanks[0],
          latestDip: {
            id: 'v-1',
            actualQuantity: 12995,
            expectedQuantity: 13000,
            varianceQuantity: -5,
            reason: 'Evaporation',
            note: null,
            createdAt: '2026-12-08T17:00:00.000Z',
          },
        },
      ],
    });

    renderWithProviders(<DailyDipEntryView stationId="st-1" clock={clock} canRecord={true} />);

    expect(
      await screen.findByText(/Showing recorded dips for closed Business Day 2026-12-08/i),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Dip reading for Tank 1')).toBeNull();
    expect(screen.queryByRole('button', { name: /Save dips/i })).toBeNull();
    expect(screen.getByText('Evaporation Loss')).toBeTruthy();
    expect(screen.getByText('Evaporation')).toBeTruthy();
  });
});
