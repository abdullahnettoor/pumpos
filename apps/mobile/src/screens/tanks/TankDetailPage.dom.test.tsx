// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  DEFAULT_TANK_LEVEL_SETTINGS,
  deriveTankLevel,
  type DensityTodaySummary,
  type Role,
  type Station,
} from '@pump/shared';
import type { TankGauge } from '../../lib/home/figures.js';

const mock = vi.hoisted(() => ({
  inventory: [] as unknown[],
  today: null as unknown,
  products: [] as unknown[],
  tanks: [] as unknown[],
  nozzles: [] as unknown[],
  decantations: [] as unknown[],
  recordedCalls: [] as Array<{ payload: unknown; idempotencyKey: string }>,
  failNextSave: false,
  densityEnabledCalls: [] as Array<boolean | undefined>,
  decantationsEnabledCalls: [] as Array<boolean | undefined>,
}));

vi.mock('@pump/ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useInventoryStatus: () => ({ data: mock.inventory, isLoading: false, isError: false }),
  useDensityTodaySummary: (
    _station: string,
    _businessDate?: string,
    options?: { enabled?: boolean },
  ) => {
    mock.densityEnabledCalls.push(options?.enabled);
    return {
      data: options?.enabled === false ? undefined : mock.today,
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    };
  },
  useProducts: () => ({ data: mock.products }),
  useTanks: () => ({ data: mock.tanks }),
  useNozzles: () => ({ data: mock.nozzles }),
  useDecantations: (_station: string, _status?: string, options?: { enabled?: boolean }) => {
    mock.decantationsEnabledCalls.push(options?.enabled);
    return {
      data: options?.enabled === false ? undefined : mock.decantations,
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    };
  },
  useRecordDensityReading: () => ({
    isPending: false,
    mutateAsync: async (value: { payload: unknown; idempotencyKey: string }) => {
      mock.recordedCalls.push(value);
      if (mock.failNextSave) {
        mock.failNextSave = false;
        throw Object.assign(new Error('Network timeout'), { code: 'NETWORK' });
      }
      return { id: 'r-new' };
    },
  }),
  isoToLocalTime: () => '11:30 am',
}));

const { TankDetailPage } = await import('./TankDetailPage.js');
const { NavProvider, useNav } = await import('../../shell/nav.js');
const { ShellContext } = await import('../../shell/context.js');

const station = {
  id: 'st-1',
  name: 'Highway Fuels',
  settings: {
    timezone: 'Asia/Kolkata',
    business_day_starts_at: '06:00',
    densityMethod: 'API_MPMS_11_1_ADJUNCT',
    densityEntryMethod: 'DIRECT_15',
  },
} as unknown as Station;

const tankLevel = deriveTankLevel(
  { capacity: 20_000, currentVolume: 12_400, daysOfCover: 12.4 },
  DEFAULT_TANK_LEVEL_SETTINGS,
);

const tank: TankGauge = {
  id: 't1',
  title: 'MS',
  tankName: 'Tank 1',
  productId: 'p-ms',
  productName: 'Petrol',
  productCode: 'MS',
  pct: 62,
  fill: 62,
  level: 'ok',
  stock: '12,400 L',
  detail: 'of 20,000 L · 62%',
  cover: '12.4 days',
  waitingOnDecantation: false,
  fuelColor: 'petrol',
  unit: 'L',
  tankLevel,
};

const navRef: { current: ReturnType<typeof useNav> | null } = { current: null };
const Spy: React.FC = () => {
  const nav = useNav();
  React.useEffect(() => {
    navRef.current = nav;
  }, [nav]);
  return null;
};

function mount(role: Role = 'Owner') {
  return render(
    <ShellContext.Provider
      value={{
        station,
        stationName: station.name,
        userName: 'Owner',
        role,
        openAccount: () => {},
      }}
    >
      <NavProvider tabs={['home']}>
        <Spy />
        <TankDetailPage station={station} tank={tank} role={role} />
      </NavProvider>
    </ShellContext.Provider>,
  );
}

beforeEach(() => {
  mock.recordedCalls = [];
  mock.failNextSave = false;
  mock.densityEnabledCalls = [];
  mock.decantationsEnabledCalls = [];
  mock.inventory = [];
  mock.products = [
    { id: 'p-ms', name: 'Petrol', code: 'MS', productType: 'FUEL', isActive: true },
    { id: 'p-hsd', name: 'Diesel', code: 'HSD', productType: 'FUEL', isActive: true },
  ];
  mock.tanks = [
    { id: 't1', name: 'Tank 1', productId: 'p-ms' },
    { id: 't2', name: 'Tank 2', productId: 'p-hsd' },
  ];
  mock.nozzles = [];
  mock.today = {
    businessDate: '2026-10-11',
    recordedCount: 1,
    missingCount: 0,
    totalProducts: 1,
    missingProducts: [],
    products: [
      {
        productId: 'p-ms',
        productName: 'Petrol',
        productCode: 'MS',
        todayRecorded: true,
        latestToday: {
          id: 'r-1',
          productId: 'p-ms',
          productName: 'Petrol',
          productCode: 'MS',
          density15: 750.25,
          kind: 'MORNING',
          recordedAt: '2026-10-11T06:00:00Z',
          flags: [],
          businessDate: '2026-10-11',
          sampledFrom: 'TANK',
          tankName: 'Tank 1',
          delta: 0,
        },
        trendValues: [],
        lastReadings: [],
      },
    ],
  } as unknown as DensityTodaySummary;
  mock.decantations = [
    {
      id: 'dec-1',
      stationId: 'st-1',
      businessDate: '2026-10-10',
      tankerNumber: 'KL-07-AB-1234',
      status: 'MEASURED',
      unloadStartedAt: '2026-10-10T06:00:00Z',
      createdAt: '2026-10-10T06:00:00Z',
      flags: [],
      lines: [{ id: 'l1', tankId: 't1', productId: 'p-ms', netVolume: 10000 }],
    },
    {
      id: 'dec-2',
      stationId: 'st-1',
      businessDate: '2026-10-09',
      tankerNumber: 'KL-07-ZZ-9999',
      status: 'MEASURED',
      unloadStartedAt: '2026-10-09T06:00:00Z',
      createdAt: '2026-10-09T06:00:00Z',
      flags: [],
      lines: [{ id: 'l2', tankId: 't2', productId: 'p-hsd', netVolume: 8000 }],
    },
  ];
});

afterEach(cleanup);

describe('TankDetailPage', () => {
  it('shows full tank summary with capacity, product badge, density status and filtered decantations with formatted dates', () => {
    const { container } = mount('Owner');
    expect(container.querySelector('[data-fuel="petrol"]')).toBeTruthy();
    expect(container.querySelector('.pump-tank-wave-front')).toBeTruthy();
    expect(screen.getByText('Petrol · MS')).toBeTruthy();
    expect(screen.getByText('12,400 L')).toBeTruthy();
    expect(screen.getByText('of 20,000 L · 62%')).toBeTruthy();
    expect(screen.getByLabelText('Tank summary').textContent).toContain('12.4 days cover');
    expect(screen.getByText('Recorded today')).toBeTruthy();
    expect(screen.getByText('750.3')).toBeTruthy();
    // Only decantations involving Tank 1 appear, formatted with businessDateLabel (never raw YYYY-MM-DD).
    expect(screen.getByText('KL-07-AB-1234')).toBeTruthy();
    expect(screen.getByText(/Sat, 10 Oct/)).toBeTruthy();
    expect(screen.queryByText(/2026-10-10/)).toBeNull();
    expect(screen.queryByText('KL-07-ZZ-9999')).toBeNull();
  });

  it('opens RecordDensitySheet pre-filled with this tank and reuses the idempotency key on retry', async () => {
    mock.failNextSave = true;
    mount('Owner');
    fireEvent.click(screen.getByRole('button', { name: 'Record density' }));
    const sheet = screen.getByRole('dialog', { name: 'Record density' });
    expect((within(sheet).getByLabelText('Fuel product') as HTMLSelectElement).value).toBe('p-ms');
    expect((within(sheet).getByLabelText('Sampled from') as HTMLSelectElement).value).toBe('TANK');
    expect((within(sheet).getByLabelText('Tank') as HTMLSelectElement).value).toBe('t1');

    fireEvent.change(within(sheet).getByLabelText('Density at 15 °C (kg/m³)'), {
      target: { value: '751.1' },
    });
    // First attempt fails with a network timeout; form stays open with error.
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save reading' }));
    expect(await within(sheet).findByRole('alert')).toBeTruthy();
    expect(mock.recordedCalls).toHaveLength(1);

    // Retry sends the exact same Idempotency-Key.
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save reading' }));
    await waitFor(() => expect(mock.recordedCalls).toHaveLength(2));
    expect(mock.recordedCalls[1].idempotencyKey).toBe(mock.recordedCalls[0].idempotencyKey);
    expect(mock.recordedCalls[1].payload).toEqual(
      expect.objectContaining({
        stationId: 'st-1',
        productId: 'p-ms',
        sampledFrom: 'TANK',
        tankId: 't1',
        density15: 751.1,
      }),
    );
  });

  it('pushes DensityPage, TankerArrivedPage and DecantationsListPage from links/CTAs', () => {
    mount('Owner');
    fireEvent.click(screen.getByRole('button', { name: 'Register ›' }));
    expect(navRef.current?.depth).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Tanker arrived' }));
    expect(navRef.current?.depth).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: 'All decantations ›' }));
    expect(navRef.current?.depth).toBe(3);
  });

  it('gates density and decantation queries and hides both sections for roles without those permissions', () => {
    mount('Attendant');
    expect(mock.densityEnabledCalls).toEqual([false]);
    expect(mock.decantationsEnabledCalls).toEqual([false]);
    expect(screen.queryByRole('button', { name: 'Record density' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Register ›' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Tanker arrived' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'All decantations ›' })).toBeNull();
    expect(screen.queryByText(/No decantations/i)).toBeNull();
  });
});
