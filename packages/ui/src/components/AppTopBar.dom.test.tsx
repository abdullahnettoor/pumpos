// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Station } from '@pump/shared';
import { renderWithProviders } from '../test/renderWithProviders.js';
import { PRODUCT_SALES_ROUTE, ROUTES, accountRoute } from '../nav-intent/routes.js';

/**
 * Global search's supplier results (#575): supplier figures are per Station, so
 * search reads the selected Station's list. The "due" beside a supplier is what
 * this Station owes, and every result is one the Suppliers page lists, so the
 * deep link always finds it.
 */

const idle = { data: undefined, isLoading: false, isError: false };
const stationSuppliers = vi.fn((_stationId?: string | null) => ({
  ...idle,
  // At this Station BPCL is owed 60,000 (the organization owes it 1,60,000).
  data: [{ id: 'bpcl', name: 'BPCL Kochi', currentBalance: '60000', metadata: {} }],
}));
const orgSuppliers = vi.fn(() => ({
  ...idle,
  data: [{ id: 'bpcl', name: 'BPCL Kochi', currentBalance: '160000', metadata: {} }],
}));

const financialAccounts = vi.fn(() => ({
  ...idle,
  data: [{ id: 'acct-cash', name: 'Cash in Hand', accountType: 'CASH', currentBalance: '184000' }],
}));

vi.mock('../query/hooks.js', () => ({
  useCustomers: () => ({ ...idle, data: [] }),
  useProducts: () => ({ ...idle, data: [] }),
  useSuppliers: () => orgSuppliers(),
  useStationSuppliers: (stationId?: string | null) => stationSuppliers(stationId),
  useFinancialAccounts: () => financialAccounts(),
}));
vi.mock('../query/useStationAlerts.js', () => ({ useStationAlerts: () => [] }));

const { AppTopBar } = await import('./AppTopBar.js');

const STATION = { id: 'st-highway', name: 'Highway Fuels', settings: {} } as unknown as Station;

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  // cmdk measures its list; jsdom has no ResizeObserver.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  stationSuppliers.mockClear();
});

describe('AppTopBar global search: suppliers (#575)', () => {
  it("lists the selected Station's suppliers with what this Station owes, and opens its statement", async () => {
    const onNavigate = vi.fn();
    renderWithProviders(
      <AppTopBar
        selectedStation={STATION}
        navItems={[]}
        userRole="Owner"
        userName="Owner"
        syncStatus="online"
        onNavigate={onNavigate}
        onLogout={() => {}}
      />,
    );
    act(() => {
      fireEvent.keyDown(document, { key: 'k', metaKey: true });
    });
    expect(stationSuppliers).toHaveBeenCalledWith('st-highway');
    expect(orgSuppliers).not.toHaveBeenCalled();
    expect(screen.getByText('₹60,000.00 due')).toBeTruthy();
    expect(screen.queryByText('₹1,60,000.00 due')).toBeNull();
    fireEvent.click(screen.getByText('BPCL Kochi'));
    // The palette closes first and navigates on the next frame.
    await waitFor(() =>
      expect(onNavigate).toHaveBeenCalledWith(ROUTES.suppliers, {
        focusSupplierId: 'bpcl',
        open: 'supplier-statement',
      }),
    );
  });

  it('includes reports, inventory/account sub-views, and financial accounts in quick search', async () => {
    const onNavigate = vi.fn();
    renderWithProviders(
      <AppTopBar
        selectedStation={STATION}
        navItems={[]}
        userRole="Owner"
        userName="Owner"
        syncStatus="online"
        onNavigate={onNavigate}
        onLogout={() => {}}
      />,
    );
    act(() => {
      fireEvent.keyDown(document, { key: 'k', metaKey: true });
    });

    // Sub-view deep link (Inventory → Decantations)
    fireEvent.click(screen.getByText('Decantations'));
    await waitFor(() =>
      expect(onNavigate).toHaveBeenCalledWith(ROUTES.inventory, {
        focusInventoryTab: 'decantations',
      }),
    );

    // Reopen and pick a report sub-route
    act(() => {
      fireEvent.keyDown(document, { key: 'k', metaKey: true });
    });
    fireEvent.click(screen.getByText('Product-wise sales'));
    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith(PRODUCT_SALES_ROUTE));

    // Reopen and pick a Financial Account
    act(() => {
      fireEvent.keyDown(document, { key: 'k', metaKey: true });
    });
    fireEvent.click(screen.getByText('Cash in Hand'));
    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith(accountRoute('acct-cash')));
  });

  it('hides restricted reports from roles without those permissions', () => {
    renderWithProviders(
      <AppTopBar
        selectedStation={STATION}
        navItems={[]}
        userRole="Staff"
        userName="Staff"
        syncStatus="online"
        onNavigate={() => {}}
        onLogout={() => {}}
      />,
    );
    act(() => {
      fireEvent.keyDown(document, { key: 'k', metaKey: true });
    });
    expect(screen.queryByText('Profit & Loss')).toBeNull();
    expect(screen.queryByText('GSTR-3B')).toBeNull();
    expect(screen.queryByText('Product-wise sales')).toBeNull();
  });
});
