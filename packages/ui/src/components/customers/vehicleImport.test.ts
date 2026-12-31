import { describe, expect, it } from 'vite-plus/test';
import {
  normalizeVehicleType,
  parseVehicleCsv,
  type VehicleImportCustomer,
  type VehicleImportProduct,
} from './vehicleImport.js';

const customers: VehicleImportCustomer[] = [
  { id: 'c-rtc', name: 'RTC Depot', customerType: 'Fleet', fleetCode: 'RTC01', isActive: true },
  { id: 'c-hp', name: 'Hotel Paramount', customerType: 'Credit', fleetCode: null, isActive: true },
  {
    id: 'c-dup1',
    name: 'Metro Transport',
    customerType: 'Fleet',
    fleetCode: 'MT1',
    isActive: true,
  },
  {
    id: 'c-dup2',
    name: 'Metro Transport',
    customerType: 'Credit',
    fleetCode: 'MT2',
    isActive: true,
  },
  {
    id: 'c-inactive',
    name: 'Old Logistics',
    customerType: 'Fleet',
    fleetCode: 'OLD',
    isActive: false,
  },
  { id: 'c-reg', name: 'Walk In', customerType: 'Regular', fleetCode: null, isActive: true },
];

const products: VehicleImportProduct[] = [
  { id: 'p-hsd', name: 'Diesel', code: 'HSD', productType: 'FUEL', isActive: true },
  { id: 'p-ms', name: 'Petrol', code: 'MS', productType: 'FUEL', isActive: true },
  { id: 'p-old', name: 'Old Fuel', code: 'OF', productType: 'FUEL', isActive: false },
  { id: 'p-oil', name: 'Engine Oil', code: 'LUB1', productType: 'LUBRICANT', isActive: true },
];

describe('normalizeVehicleType', () => {
  it('maps common synonyms and falls back to Other for blank or invalid lengths', () => {
    expect(normalizeVehicleType('lorry')).toEqual({
      value: 'Truck',
      warning: 'vehicleType "lorry" mapped to "Truck"',
    });
    expect(normalizeVehicleType('2W')).toEqual({
      value: 'Two-wheeler',
      warning: 'vehicleType "2W" mapped to "Two-wheeler"',
    });
    expect(normalizeVehicleType('Truck')).toEqual({ value: 'Truck' });
    expect(normalizeVehicleType('Tanker')).toEqual({ value: 'Tanker' });
    expect(normalizeVehicleType('')).toEqual({
      value: 'Other',
      warning: 'vehicleType missing — set to "Other"; you can edit it later',
    });
    expect(normalizeVehicleType('X')).toEqual({
      value: 'Other',
      warning: 'vehicleType "X" must be 2–50 characters — set to "Other"; you can edit it later',
    });
  });
});

describe('parseVehicleCsv', () => {
  it('rejects empty files and missing required headers', () => {
    expect(
      parseVehicleCsv('customer,registrationNumber', {
        customers,
        products,
        existingRegistrations: new Set(),
      }),
    ).toEqual({
      error: 'empty',
      rows: [],
    });
    expect(
      parseVehicleCsv('registrationNumber,vehicleType\nKL07AB1234,Truck', {
        customers,
        products,
        existingRegistrations: new Set(),
      }),
    ).toEqual({
      error: 'columns',
      rows: [],
    });
  });

  it('handles UTF-8 BOM, flexible headers, hyphen normalization, customer matching by name/fleetCode, and product fallbacks', () => {
    const csv = [
      '\uFEFFCustomer,Registration Number,Vehicle Type,Default Product',
      'rtc01,kl-07 ab 1234,lorry,HSD',
      'Hotel Paramount,KL.01/EF-9012,,UnknownFuel',
      'Old Logistics,KL02AA1111,Truck,Diesel',
      'Walk In,KL02AA2222,Car,Petrol',
      'Metro Transport,KL02AA3333,Truck,Diesel',
      'Nobody,KL02AA4444,Truck,Diesel',
      'MT2,KL02AA5555,Truck,Engine Oil',
    ].join('\n');

    const { error, rows } = parseVehicleCsv(csv, {
      customers,
      products,
      existingRegistrations: new Set(['KL02AA9999']),
    });

    expect(error).toBeNull();
    expect(rows[0]).toMatchObject({
      rowNumber: 2,
      customerName: 'RTC Depot',
      registrationNumber: 'KL07AB1234',
      vehicleType: 'Truck',
      defaultProductName: 'Diesel',
      errors: [],
      warnings: [
        'registration "kl-07 ab 1234" normalized to "KL07AB1234"',
        'vehicleType "lorry" mapped to "Truck"',
      ],
      payload: {
        rowNumber: 2,
        customerId: 'c-rtc',
        registrationNumber: 'KL07AB1234',
        vehicleType: 'Truck',
        defaultProductId: 'p-hsd',
      },
    });
    expect(rows[1]).toMatchObject({
      errors: [],
      vehicleType: 'Other',
      defaultProductName: '',
      payload: {
        customerId: 'c-hp',
        registrationNumber: 'KL01EF9012',
        vehicleType: 'Other',
        defaultProductId: null,
      },
    });
    expect(rows[1].warnings.join(' ')).toContain('UnknownFuel');
    expect(rows[2].errors[0]).toMatch(/inactive/i);
    expect(rows[3].errors[0]).toMatch(/Credit or Fleet/i);
    expect(rows[4].errors[0]).toMatch(/ambiguous/i);
    expect(rows[5].errors[0]).toMatch(/not found/i);
    // Lubricant is not an active FUEL product, so it imports blank with warning.
    expect(rows[6]).toMatchObject({
      errors: [],
      payload: { customerId: 'c-dup2', defaultProductId: null },
    });
    expect(rows[6].warnings.join(' ')).toContain('Engine Oil');
  });

  it('detects in-file and existing duplicates after normalization', () => {
    const csv = [
      'customer,registrationNumber,vehicleType',
      'RTC Depot,KL-07-AB-1234,Truck',
      'RTC Depot,kl07ab1234,Truck',
      'RTC Depot,KL-09-ZZ-0001,Bus',
      'RTC Depot,KL@09#0002,Bus',
    ].join('\n');

    const { rows } = parseVehicleCsv(csv, {
      customers,
      products,
      existingRegistrations: new Set(['KL09ZZ0001']),
    });
    expect(rows[0].errors).toEqual([]);
    expect(rows[1].errors[0]).toMatch(/duplicate registration "KL07AB1234" in file/i);
    expect(rows[2].errors[0]).toMatch(/already exists/i);
    expect(rows[3].errors[0]).toMatch(/invalid registration/i);
  });

  it('preserves CSV row numbers across blank lines, lets a later valid row use a failed row plate, and flags fleetCode/name collisions', () => {
    const collidingCustomers: VehicleImportCustomer[] = [
      { id: 'c-1', name: 'Alpha', customerType: 'Fleet', fleetCode: 'SHARED', isActive: true },
      { id: 'c-2', name: 'SHARED', customerType: 'Credit', fleetCode: null, isActive: true },
    ];
    const csv = [
      'customer,registrationNumber,vehicleType',
      '',
      'Nobody,KL07AB1234,Truck',
      'Alpha,KL07AB1234,Truck',
      'SHARED,KL07CD5678,Bus',
    ].join('\n');

    const { rows } = parseVehicleCsv(csv, {
      customers: collidingCustomers,
      products,
      existingRegistrations: new Set(),
    });
    expect(rows.map((r) => r.rowNumber)).toEqual([3, 4, 5]);
    expect(rows[0].errors[0]).toMatch(/not found/i);
    expect(rows[1].errors).toEqual([]);
    expect(rows[2].errors[0]).toMatch(/ambiguous/i);
  });

  it('allows omitting the customer column in single-customer mode and ignores it if present', () => {
    const csv = 'registrationNumber,vehicleType,defaultProduct\nKL07AB1234,Bus,Diesel';
    const res = parseVehicleCsv(csv, {
      customers,
      products,
      existingRegistrations: new Set(),
      lockedCustomer: customers[0],
    });
    expect(res.error).toBeNull();
    expect(res.rows[0]).toMatchObject({
      customerName: 'RTC Depot',
      errors: [],
      payload: {
        customerId: 'c-rtc',
        registrationNumber: 'KL07AB1234',
        vehicleType: 'Bus',
        defaultProductId: 'p-hsd',
      },
    });

    const withCustomerCol = 'customer,registrationNumber,vehicleType\nIgnored Name,KL07CD5678,Car';
    const res2 = parseVehicleCsv(withCustomerCol, {
      customers,
      products,
      existingRegistrations: new Set(),
      lockedCustomer: customers[1],
    });
    expect(res2.rows[0]).toMatchObject({
      customerName: 'Hotel Paramount',
      errors: [],
      payload: { customerId: 'c-hp', registrationNumber: 'KL07CD5678' },
    });
  });
});
