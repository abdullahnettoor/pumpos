/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { publishNavIntent, __resetNavIntentForTests } from '../nav-intent/store.js';
import { QueryObserver } from '@tanstack/react-query';
import { createTestQueryClient, renderWithProviders } from '../test/renderWithProviders.js';
import { queryKeys } from '../query/hooks.js';

const range = vi.hoisted(() => ({ data: [] as unknown[] }));
vi.mock('../query/hooks.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useDailyDssrRange: () => ({ data: range.data, isLoading: false, error: null }),
}));
const preview = vi.hoisted(() => ({
  fn: (() => new Promise(() => {})) as (stationId: string, date: string) => Promise<unknown>,
}));
vi.mock('../services/cloud.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/cloud.js')>();
  class CloudShiftService extends mod.CloudShiftService {
    getDailyDssrPreview(stationId: string, date: string) {
      return preview.fn(stationId, date) as any;
    }
    generateDailyDssr(...args: unknown[]) {
      gen.calls.push(args);
      if (gen.result) return Promise.resolve(gen.result);
      return Promise.reject(Object.assign(new Error('offline'), { code: 'NETWORK' }));
    }
  }
  return { ...mod, CloudShiftService };
});
const view = vi.hoisted(() => ({ opened: null as unknown }));
vi.mock('./DailyDssrView.js', () => ({
  DailyDssrView: ({ dailyDssr }: { dailyDssr: unknown }) => {
    view.opened = dailyDssr;
    return <div data-testid="dsr-screen" />;
  },
}));
const gen = vi.hoisted(() => ({ calls: [] as unknown[][], result: null as unknown }));

const { ReportsOverview } = await import('./ReportsOverview.js');

afterEach(() => {
  cleanup();
  __resetNavIntentForTests();
  range.data = [];
});

const station = { id: 'st-1', name: 'Station', settings: {} };

const navText = () => screen.getByRole('navigation', { name: 'Reports' }).textContent!;
const item = (name: string | RegExp) => screen.queryByRole('button', { name });

describe('Reports sub-navigation (#540, #797)', () => {
  it('groups the reports for an Owner: Sales · Stock & inventory · Finance · Tax & registers', () => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Owner" />);
    expect(navText()).toBe(
      [
        'Sales',
        'DSR',
        'Product-wise sales',
        'Product-wise purchases',
        'Attendant handovers',
        'Shift cash variance',
        'POS reconciliation',
        'Decantations',
        'Stock & inventory',
        'Stock statement',
        'Tank variation',
        'Finance',
        'Cash Book',
        'Day Book',
        'Ledgers',
        'Profit & loss',
        'Sundry debtors',
        'Sundry creditors',
        'Debtors & payables',
        'Invoices',
        'Tax & registers',
        'GSTR-1',
        'GSTR-3B',
        'Expense Report',
        'Income Report',
      ].join(''),
    );
  });

  it('opens on the DSR', () => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Owner" />);
    expect(item('DSR')!.getAttribute('aria-current')).toBe('page');
  });

  it('no longer lists retired surfaces (Templates, Cash & bank, Tax register, GST working tab, Expense register)', () => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Owner" />);
    expect(navText()).not.toMatch(
      /Templates|Cash & bank|Tax register|Expense register|Ledger Report/i,
    );
    expect(item(/^GST$/)).toBeNull();
  });

  it.each(['Manager', 'Accountant'] as const)('hides Profit & loss from %s', (role) => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole={role} />);
    expect(item('Profit & loss')).toBeNull();
    expect(item('Ledgers')).toBeTruthy();
  });

  it('opens Ledgers (R11) at #/reports/ledger', () => {
    const onRouteChange = vi.fn();
    renderWithProviders(
      <ReportsOverview
        selectedStation={station}
        userRole="Owner"
        route="/reports/ledger"
        onRouteChange={onRouteChange}
      />,
    );
    expect(item('Ledgers')!.getAttribute('aria-current')).toBe('page');
    expect(onRouteChange).not.toHaveBeenCalled();
  });
});

describe('Attendant handovers role access (#796)', () => {
  it.each(['Owner', 'Manager', 'Accountant'] as const)(
    'shows Attendant handovers unlocked to %s on every plan',
    (role) => {
      renderWithProviders(<ReportsOverview selectedStation={station} userRole={role} />);
      expect(screen.getByRole('button', { name: /Attendant handovers/ })).toBeTruthy();
      expect(screen.queryByRole('img', { name: 'Locked' })).toBeNull();
    },
  );

  it('keeps Attendant handovers hidden from Staff', () => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Staff" />);
    expect(screen.queryByRole('button', { name: /Attendant handovers/ })).toBeNull();
  });
});

describe('Reports → DSR deep link (review #545)', () => {
  const deferred = () => {
    let reject!: (e: unknown) => void;
    const promise = new Promise((_, rej) => (reject = rej));
    return { promise, reject };
  };

  it('switching report while the day loads does not snap back to the DSR', async () => {
    const load = deferred();
    preview.fn = () => load.promise;
    act(() => publishNavIntent({ openDssrDate: '2026-10-01' }));
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Owner" />);
    expect(item('DSR')!.getAttribute('aria-current')).toBe('page');

    fireEvent.click(item('Ledgers')!);
    await act(async () => {
      load.reject(new Error('no snapshot'));
      await load.promise.catch(() => {});
    });

    expect(item('Ledgers')!.getAttribute('aria-current')).toBe('page');
    expect(item('DSR')!.getAttribute('aria-current')).toBeNull();
  });

  it('a deep link left alone settles on the DSR and releases the intent', async () => {
    const load = deferred();
    preview.fn = () => load.promise;
    act(() => publishNavIntent({ openDssrDate: '2026-10-01' }));
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Owner" />);
    await act(async () => {
      load.reject(new Error('no snapshot'));
      await load.promise.catch(() => {});
    });
    expect(item('DSR')!.getAttribute('aria-current')).toBe('page');
    fireEvent.click(item('Ledgers')!);
    expect(item('Ledgers')!.getAttribute('aria-current')).toBe('page');
  });
});

describe('Reports → DSR missing report and Generate (review #579)', () => {
  it('a deep link to a closed day with no report opens the DSR screen on Report missing', async () => {
    preview.fn = () =>
      Promise.reject(Object.assign(new Error('no snapshot'), { code: 'CONFLICT' }));
    act(() => publishNavIntent({ openDssrDate: '2026-10-01' }));
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Owner" />);
    expect(await screen.findByTestId('dsr-screen')).toBeTruthy();
    expect(view.opened).toEqual({ businessDate: '2026-10-01', snapshotData: null });
  });

  it('Generate sends one Idempotency-Key, kept when the outcome is unknown', async () => {
    gen.calls = [];
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Owner" />);
    const button = screen.getByRole('button', { name: /Generate DSR/ });
    await act(async () => fireEvent.click(button));
    await act(async () => fireEvent.click(button));
    expect(gen.calls).toHaveLength(2);
    const key = (c: unknown[]) => (c[2] as { idempotencyKey: string }).idempotencyKey;
    expect(key(gen.calls[0])).toBeTruthy();
    expect(key(gen.calls[1])).toBe(key(gen.calls[0]));
  });

  it('a generated DSR opens from the response while every DSR view refreshes in the background', async () => {
    gen.calls = [];
    gen.result = { businessDate: '2026-10-14', snapshotData: { shiftsIncluded: 2 } };
    const qc = createTestQueryClient();
    const dayKey = queryKeys.dssr('st-1', '2026-10-14');
    const dayListKey = queryKeys.businessDayList('st-1');
    qc.setQueryData(dayListKey, []);
    // Shifts › Business Day is watching that day; its refetch never answers.
    const watcher = new QueryObserver(qc, {
      queryKey: dayKey,
      queryFn: () => new Promise(() => {}),
      initialData: { stale: true },
      staleTime: Infinity,
    });
    const stop = watcher.subscribe(() => {});
    // The calendar opens on today's month: pin today to 15 Oct.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-15T08:00:00Z'));
    try {
      renderWithProviders(<ReportsOverview selectedStation={station} userRole="Owner" />, {
        queryClient: qc,
      });
      fireEvent.click(screen.getByRole('button', { name: /^Business date to generate: / }));
      fireEvent.click(screen.getByRole('button', { name: 'Wed 14 Oct 2026' }));
      await act(async () => fireEvent.click(screen.getByRole('button', { name: /Generate DSR/ })));
      // Generate settled and opened the response while the refetch is still out.
      expect(await screen.findByTestId('dsr-screen')).toBeTruthy();
      expect(view.opened).toBe(gen.result);
      expect(qc.getQueryState(dayKey)?.fetchStatus).toBe('fetching');
      expect(qc.getQueryState(dayKey)?.isInvalidated).toBe(true);
      expect(qc.getQueryState(dayListKey)?.isInvalidated).toBe(true);
      // The day just written holds the write's answer.
      expect(qc.getQueryData(queryKeys.dssrPreview('st-1', '2026-10-14'))).toBe(gen.result);
    } finally {
      vi.useRealTimers();
      stop();
      gen.result = null;
    }
  });

  // Review (#603): the generate picker stops at the station's business date.
  it("caps the generate date at the station's business date, not the calendar day", () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 05:30 in Kochi on 15 Oct: before the 06:00 Day Start, so still 14 Oct's business day.
    vi.setSystemTime(new Date('2026-10-15T00:00:00Z'));
    try {
      const kochi = {
        ...station,
        settings: { timezone: 'Asia/Kolkata', business_day_starts_at: '06:00' },
      };
      renderWithProviders(<ReportsOverview selectedStation={kochi} userRole="Owner" />);
      const picker = screen.getByRole('button', { name: /^Business date to generate: / });
      expect(picker.textContent).toBe('Wed 14 Oct 2026');
      fireEvent.click(picker);
      expect(screen.getByRole('button', { name: 'Wed 14 Oct 2026' }).hasAttribute('disabled')).toBe(
        false,
      );
      expect(screen.getByRole('button', { name: 'Thu 15 Oct 2026' }).hasAttribute('disabled')).toBe(
        true,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows Generate only to Roles the API lets generate', () => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Staff" />);
    expect(screen.queryByRole('button', { name: /Generate DSR/ })).toBeNull();
  });
});

describe('Reports → Decantations (#473)', () => {
  it.each(['Owner', 'Manager', 'Accountant'] as const)('is shown to %s', (role) => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole={role} />);
    expect(item(/Decantations/)).toBeTruthy();
  });

  it('is hidden from Staff', () => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Staff" />);
    expect(item(/Decantations/)).toBeNull();
  });
});

describe('Reports → Daily DSR KPI strip (#516)', () => {
  /** Closed days as `composeDssr` freezes them. */
  const day = (businessDate: string, snapshotData: Record<string, unknown>) => ({
    id: businessDate,
    businessDate,
    snapshotData,
  });
  const fuel = (diesel: number, petrol: number) => ({
    totalVolume: diesel + petrol + 20,
    totalNetVolume: diesel + petrol,
    byProduct: [
      { productName: 'Diesel', unit: 'L', netVolume: diesel, salesValue: diesel * 90 },
      { productName: 'Petrol', unit: 'L', netVolume: petrol, salesValue: petrol * 103 },
    ],
  });
  const tile = (label: string) =>
    // The KPI tile reads "Net volume sold"; the table header below it is "Net Volume Sold".
    (screen.getAllByText(label)[0].parentElement as HTMLElement).parentElement as HTMLElement;

  it('shows the net volume and cash sales of the closed days in range', () => {
    range.data = [
      day('2026-10-09', { shiftsIncluded: 2, fuel: fuel(1120, 1060), cashSales: 71275 }),
      day('2026-10-10', { shiftsIncluded: 2, fuel: fuel(1000, 900), cashSales: 64275.5 }),
    ];
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Owner" />);
    expect(tile('Net volume sold').textContent).toContain('4,080 L');
    expect(tile('Cash sales').textContent).toContain('1,35,550.50');
    expect(screen.queryByText('Cash Collected')).toBeNull();
  });

  it('still reads volume from a snapshot frozen before the net roll-up and cash sales', () => {
    range.data = [day('2026-09-01', { totalVolumeSold: 500 })];
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Owner" />);
    expect(tile('Net volume sold').textContent).toContain('500 L');
    expect(tile('Cash sales').textContent).toContain('—');
  });

  it('lists each day\'s cash sales so the tile is traceable, "—" for days without it', () => {
    range.data = [
      day('2026-10-09', { shiftsIncluded: 2, fuel: fuel(1120, 1060), cashSales: 71275 }),
      day('2026-09-01', { totalVolumeSold: 500 }),
    ];
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Owner" />);
    expect(screen.getByRole('columnheader', { name: /Cash sales/ })).toBeTruthy();
    // Body rows only: the total row closes the table.
    const rows = Array.from(document.querySelectorAll('tbody tr')) as HTMLElement[];
    const cashCell = (r: HTMLElement) => {
      const headers = screen.getAllByRole('columnheader');
      const i = headers.findIndex((h) => /Cash sales/.test(h.textContent ?? ''));
      return r.querySelectorAll('td')[i].textContent;
    };
    expect(rows.map(cashCell)).toEqual(['₹71,275.00', '—']);
  });
});

describe('Reports → Product-wise sales (R01, #735)', () => {
  it.each(['Owner', 'Manager', 'Accountant'] as const)('shows Product-wise sales to %s', (role) => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole={role} />);
    expect(item(/Product-wise sales/)).toBeTruthy();
  });

  it('keeps Product-wise sales hidden from Staff and redirects bookmarked routes', () => {
    const onRouteChange = vi.fn();
    renderWithProviders(
      <ReportsOverview
        selectedStation={station}
        userRole="Staff"
        route="/reports/product-sales?category=Fuel"
        onRouteChange={onRouteChange}
      />,
    );
    expect(item(/Product-wise sales/)).toBeNull();
    expect(onRouteChange).toHaveBeenCalledWith('/reports', { replace: true });
  });

  it('opens Product-wise sales directly from a bookmarked route', () => {
    renderWithProviders(
      <ReportsOverview selectedStation={station} userRole="Owner" route="/reports/product-sales" />,
    );
    expect(item(/Product-wise sales/)!.getAttribute('aria-current')).toBe('page');
    expect(screen.getByLabelText('Filter by category')).toBeTruthy();
  });
});

describe('Reports → Stock statement (R03, #737)', () => {
  it.each(['Owner', 'Manager', 'Accountant'] as const)('shows Stock statement to %s', (role) => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole={role} />);
    expect(item(/Stock statement/)).toBeTruthy();
  });

  it('keeps Stock statement hidden from Staff', () => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Staff" />);
    expect(item(/Stock statement/)).toBeNull();
  });

  it('opens Stock statement directly from a bookmarked route', () => {
    renderWithProviders(
      <ReportsOverview
        selectedStation={station}
        userRole="Owner"
        route="/reports/stock-statement"
      />,
    );
    expect(item(/Stock statement/)!.getAttribute('aria-current')).toBe('page');
    expect(screen.getByLabelText('Low stock only')).toBeTruthy();
  });
});

describe('Reports → Tank variation (R04, #736)', () => {
  it.each(['Owner', 'Manager', 'Accountant'] as const)('shows Tank variation to %s', (role) => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole={role} />);
    expect(item(/Tank variation/)).toBeTruthy();
  });

  it('keeps Tank variation hidden from Staff', () => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Staff" />);
    expect(item(/Tank variation/)).toBeNull();
  });

  it('opens Tank variation directly from a bookmarked route', () => {
    renderWithProviders(
      <ReportsOverview
        selectedStation={station}
        userRole="Owner"
        route="/reports/tank-variation"
      />,
    );
    expect(item(/Tank variation/)!.getAttribute('aria-current')).toBe('page');
    expect(screen.getByLabelText('Filter by tank')).toBeTruthy();
  });
});

describe('Reports → Expense Report (R12, #747)', () => {
  it.each(['Owner', 'Manager', 'Accountant'] as const)('shows Expense Report to %s', (role) => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole={role} />);
    expect(item(/Expense Report/)).toBeTruthy();
  });

  it('keeps Expense Report hidden from Staff', () => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Staff" />);
    expect(item(/Expense Report/)).toBeNull();
    expect(item(/Expense register/i)).toBeNull();
  });

  it('opens Expense Report directly from a bookmarked route', () => {
    renderWithProviders(
      <ReportsOverview selectedStation={station} userRole="Owner" route="/reports/expense" />,
    );
    expect(item(/Expense Report/)!.getAttribute('aria-current')).toBe('page');
    expect(screen.getByLabelText('Head')).toBeTruthy();
    expect(screen.getByLabelText('Type')).toBeTruthy();
    expect(screen.getByLabelText('Funding account')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Report period/ })).toBeTruthy();
  });
});

describe('Reports → Income Report (R13, #748)', () => {
  it.each(['Owner', 'Manager', 'Accountant'] as const)('shows Income Report to %s', (role) => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole={role} />);
    expect(item(/Income Report/)).toBeTruthy();
  });

  it('keeps Income Report hidden from Staff', () => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Staff" />);
    expect(item(/Income Report/)).toBeNull();
  });

  it('opens Income Report directly from a bookmarked route', () => {
    renderWithProviders(
      <ReportsOverview selectedStation={station} userRole="Owner" route="/reports/income" />,
    );
    expect(item(/Income Report/)!.getAttribute('aria-current')).toBe('page');
    expect(screen.getByLabelText('Head')).toBeTruthy();
    expect(screen.getByLabelText('Type')).toBeTruthy();
    expect(screen.getByLabelText('Funding Account')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Report period/ })).toBeTruthy();
  });
});

describe('Reports → Profit & Loss report (R16, #749)', () => {
  it('opens Profit & Loss report from /reports/profit-loss for Owner', () => {
    renderWithProviders(
      <ReportsOverview selectedStation={station} userRole="Owner" route="/reports/profit-loss" />,
    );
    expect(item(/Profit & loss/)!.getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('button', { name: /Report period/ })).toBeTruthy();
  });

  it('redirects /reports/profit-loss for non-Owner roles', () => {
    const onRouteChange = vi.fn();
    renderWithProviders(
      <ReportsOverview
        selectedStation={station}
        userRole="Manager"
        route="/reports/profit-loss"
        onRouteChange={onRouteChange}
      />,
    );
    expect(item(/Profit & loss/)).toBeNull();
    expect(onRouteChange).toHaveBeenCalledWith('/reports', { replace: true });
  });
});

describe('Reports role visibility & fallback (#800)', () => {
  it('shows only Staff-permitted tabs to Staff', () => {
    renderWithProviders(<ReportsOverview selectedStation={station} userRole="Staff" />);
    expect(item('DSR')).toBeTruthy();
    expect(item('Sundry debtors')).toBeTruthy();
    expect(item('Sundry creditors')).toBeTruthy();
    expect(item('Invoices')).toBeTruthy();
    expect(item('Product-wise purchases')).toBeNull();
    expect(item('GSTR-3B')).toBeNull();
    expect(item('Debtors & payables')).toBeNull();
    expect(item('Profit & loss')).toBeNull();
    expect(item('Attendant handovers')).toBeNull();
  });

  it('falls back to DSR when role drops access to the active tab', () => {
    const { rerender } = renderWithProviders(
      <ReportsOverview selectedStation={station} userRole="Owner" />,
    );
    fireEvent.click(item('Decantations')!);
    expect(item('Decantations')!.getAttribute('aria-current')).toBe('page');

    rerender(<ReportsOverview selectedStation={station} userRole="Staff" />);
    expect(item('DSR')!.getAttribute('aria-current')).toBe('page');
  });
});
