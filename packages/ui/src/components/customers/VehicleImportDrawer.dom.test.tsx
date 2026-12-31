/**
 * @vitest-environment jsdom
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithProviders } from '../../test/renderWithProviders.js';
import { VehicleImportDrawer } from './VehicleImportDrawer.js';
import type { VehicleImportCustomer, VehicleImportProduct } from './vehicleImport.js';

const CUSTOMERS: VehicleImportCustomer[] = [
  { id: 'c-1', name: 'RTC Depot', customerType: 'Fleet', fleetCode: 'RTC01', isActive: true },
  { id: 'c-2', name: 'Hotel Paramount', customerType: 'Credit', fleetCode: null, isActive: true },
  { id: 'c-3', name: 'Old Fleet', customerType: 'Fleet', fleetCode: 'OLD', isActive: false },
];

const PRODUCTS: VehicleImportProduct[] = [
  { id: 'p-1', name: 'Diesel', code: 'HSD', productType: 'FUEL', isActive: true },
  { id: 'p-2', name: 'Petrol', code: 'MS', productType: 'FUEL', isActive: true },
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubImportFetch(response: unknown) {
  const fetchMock = vi.fn(
    async () =>
      new Response(JSON.stringify({ success: true, data: response }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function uploadCsv(name: string, content: string) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File([content], name, { type: 'text/csv' });
  Object.defineProperty(file, 'text', { value: async () => content });
  fireEvent.change(input, { target: { files: [file] } });
}

describe('VehicleImportDrawer', () => {
  it('validates CSV rows, filters errors and warnings, submits with idempotency key, and reports failed rows', async () => {
    const fetchMock = stubImportFetch({
      total: 2,
      createdCount: 1,
      created: [{ id: 'v-1', customerId: 'c-1', registrationNumber: 'KL07AB1234' }],
      failed: [
        { rowNumber: 3, registrationNumber: 'KL01CD5678', error: 'Registration already exists' },
      ],
    });
    const onImported = vi.fn();

    renderWithProviders(
      <VehicleImportDrawer
        isOpen
        onClose={vi.fn()}
        customers={CUSTOMERS}
        products={PRODUCTS}
        existingVehicles={[{ registrationNumber: 'KL-99-AA-0001' }]}
        onImported={onImported}
      />,
    );

    uploadCsv(
      'vehicles.csv',
      [
        'customer,registrationNumber,vehicleType,defaultProduct',
        'rtc01,kl-07-ab-1234,lorry,HSD',
        'Hotel Paramount,KL01CD5678,,UnknownFuel',
        'Nobody,KL02EF9012,Car,Petrol',
        'RTC Depot,KL99AA0001,Bus,Diesel',
      ].join('\n'),
    );

    const table = await screen.findByRole('table');
    within(table).getByText('KL07AB1234');
    screen.getByText('2 valid');
    screen.getByText('2 with warnings');
    screen.getByText('2 with errors');

    const chips = screen.getByRole('radiogroup', { name: 'Filter import preview' });
    fireEvent.click(within(chips).getByRole('radio', { name: 'Errors, 2' }));
    expect(within(table).queryByText('KL07AB1234')).toBeNull();
    within(table).getByText('KL02EF9012');
    within(table).getByText('KL99AA0001');

    fireEvent.click(within(chips).getByRole('radio', { name: 'Warnings, 2' }));
    within(table).getByText('KL07AB1234');
    within(table).getByText('KL01CD5678');
    expect(within(table).queryByText('KL02EF9012')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Import 2 vehicles' }));

    await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
    screen.getByText('Imported 1 of 2 submitted rows.');
    screen.getByText(/Row 3 · KL01CD5678: Registration already exists/);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/transactions/vehicles/import');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(
      headers['Idempotency-Key'] || new Headers(init.headers).get('Idempotency-Key'),
    ).toBeTruthy();
    expect(JSON.parse(String(init.body))).toEqual({
      vehicles: [
        {
          rowNumber: 2,
          customerId: 'c-1',
          registrationNumber: 'KL07AB1234',
          vehicleType: 'Truck',
          defaultProductId: 'p-1',
        },
        {
          rowNumber: 3,
          customerId: 'c-2',
          registrationNumber: 'KL01CD5678',
          vehicleType: 'Other',
          defaultProductId: null,
        },
      ],
    });
  });

  it('supports locked single-customer mode without a customer column', async () => {
    const fetchMock = stubImportFetch({
      total: 1,
      createdCount: 1,
      created: [{ id: 'v-1', customerId: 'c-2', registrationNumber: 'KL05XY7777' }],
      failed: [],
    });
    const onImported = vi.fn();

    renderWithProviders(
      <VehicleImportDrawer
        isOpen
        onClose={vi.fn()}
        customers={CUSTOMERS}
        products={PRODUCTS}
        existingVehicles={[]}
        lockedCustomer={CUSTOMERS[1]}
        onImported={onImported}
      />,
    );

    expect(screen.getByText(/Hotel Paramount/)).toBeTruthy();
    uploadCsv('fleet.csv', 'registrationNumber,vehicleType,defaultProduct\nKL-05-XY-7777,Car,MS');

    expect(await screen.findByText('KL05XY7777')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Import 1 vehicle' }));

    await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      vehicles: [
        {
          rowNumber: 2,
          customerId: 'c-2',
          registrationNumber: 'KL05XY7777',
          vehicleType: 'Car',
          defaultProductId: 'p-2',
        },
      ],
    });
  });

  it('blocks import while existing vehicles are loading and re-checks duplicates when they arrive', async () => {
    const props = {
      isOpen: true,
      onClose: vi.fn(),
      customers: CUSTOMERS,
      products: PRODUCTS,
      lockedCustomer: CUSTOMERS[1],
      onImported: vi.fn(),
    };
    const { rerender } = renderWithProviders(
      <VehicleImportDrawer {...props} existingVehicles={[]} existingVehiclesPending />,
    );

    screen.getByText(/Loading existing vehicles for duplicate detection/);
    uploadCsv('fleet.csv', 'registrationNumber,vehicleType\nKL05XY7777,Car');

    const table = await screen.findByRole('table');
    within(table).getByText('OK');
    expect(
      (screen.getByRole('button', { name: 'Import 1 vehicle' }) as HTMLButtonElement).disabled,
    ).toBe(true);

    rerender(
      <VehicleImportDrawer
        {...props}
        existingVehicles={[{ registrationNumber: 'KL-05-XY-7777' }]}
        existingVehiclesPending={false}
      />,
    );
    within(table).getByText(/already exists/);
    expect(
      (screen.getByRole('button', { name: 'Import 0 vehicles' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('blocks import while products are loading, resolves fuel once loaded, and shows header errors inline', async () => {
    const props = {
      isOpen: true,
      onClose: vi.fn(),
      customers: CUSTOMERS,
      existingVehicles: [],
      onImported: vi.fn(),
    };
    const { rerender } = renderWithProviders(
      <VehicleImportDrawer {...props} products={[]} productsPending />,
    );

    screen.getByText('Loading fuel products…');
    uploadCsv('vehicles.csv', 'registrationNumber,vehicleType\nKL05XY7777,Car');
    await screen.findByText(/The CSV must include customer and registrationNumber/);

    uploadCsv(
      'vehicles.csv',
      'customer,registrationNumber,vehicleType,defaultProduct\nRTC Depot,KL05XY7777,Truck,HSD',
    );
    const table = await screen.findByRole('table');
    expect(
      (screen.getByRole('button', { name: 'Import 1 vehicle' }) as HTMLButtonElement).disabled,
    ).toBe(true);

    rerender(<VehicleImportDrawer {...props} products={PRODUCTS} productsPending={false} />);
    within(table).getByText('Diesel');
    expect(
      (screen.getByRole('button', { name: 'Import 1 vehicle' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });
});
