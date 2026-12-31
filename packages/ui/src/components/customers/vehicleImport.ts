import {
  isValidVehicleRegistration,
  isVehicleEligibleCustomer,
  normalizeVehicleRegistration,
} from '@pump/shared';
import { splitCsvLine, stripUtf8Bom } from '../../utils/csvImport.js';

export const VEHICLE_IMPORT_COLUMNS = [
  'customer',
  'registrationNumber',
  'vehicleType',
  'defaultProduct',
] as const;

export const VEHICLE_IMPORT_SINGLE_COLUMNS = [
  'registrationNumber',
  'vehicleType',
  'defaultProduct',
] as const;

export const VEHICLE_SAMPLE_CSV = [
  VEHICLE_IMPORT_COLUMNS.join(','),
  'RTC Depot,KL-07-AB-1234,Truck,Diesel',
  'RTC Depot,KL07CD5678,Bus,HSD',
  'Hotel Paramount,KL01EF9012,Car,Petrol',
].join('\n');

export const VEHICLE_SINGLE_SAMPLE_CSV = [
  VEHICLE_IMPORT_SINGLE_COLUMNS.join(','),
  'KL-07-AB-1234,Truck,Diesel',
  'KL07CD5678,Bus,HSD',
].join('\n');

const VEHICLE_TYPE_ALIASES: Record<string, string[]> = {
  Truck: ['truck', 'trucks', 'lorry', 'lorries', 'hgv', 'tipper', 'trailer', 'container', 'dumper'],
  Bus: ['bus', 'buses', 'coach', 'minibus'],
  Car: ['car', 'cars', 'suv', 'sedan', 'hatchback', '4w', 'four wheeler', 'jeep', 'cab', 'taxi'],
  'Two-wheeler': [
    'two wheeler',
    'twowheeler',
    '2w',
    'bike',
    'bikes',
    'motorcycle',
    'scooter',
    'moped',
    'scooty',
  ],
  'Three-wheeler': [
    'three wheeler',
    'threewheeler',
    '3w',
    'auto',
    'autorickshaw',
    'auto rickshaw',
    'rickshaw',
  ],
  LCV: [
    'lcv',
    'van',
    'vans',
    'pickup',
    'pick up',
    'tempo',
    'mini truck',
    'minitruck',
    'goods carrier',
  ],
  Tractor: ['tractor', 'tractors'],
  Generator: ['generator', 'gen', 'genset', 'dg', 'dg set'],
};

const typeKey = (raw: string) =>
  raw
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');

const CANONICAL_BY_KEY = new Map<string, string>();
const ALIAS_BY_KEY = new Map<string, string>();
for (const [canonical, aliases] of Object.entries(VEHICLE_TYPE_ALIASES)) {
  CANONICAL_BY_KEY.set(typeKey(canonical), canonical);
  for (const alias of aliases) {
    const key = typeKey(alias);
    if (key !== typeKey(canonical)) ALIAS_BY_KEY.set(key, canonical);
  }
}

export function normalizeVehicleType(raw: string): { value: string; warning?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      value: 'Other',
      warning: 'vehicleType missing — set to "Other"; you can edit it later',
    };
  }
  const key = typeKey(trimmed);
  const canonical = CANONICAL_BY_KEY.get(key);
  if (canonical) return { value: canonical };
  const mapped = ALIAS_BY_KEY.get(key);
  if (mapped) {
    return { value: mapped, warning: `vehicleType "${trimmed}" mapped to "${mapped}"` };
  }
  if (trimmed.length < 2 || trimmed.length > 50) {
    return {
      value: 'Other',
      warning: `vehicleType "${trimmed}" must be 2–50 characters — set to "Other"; you can edit it later`,
    };
  }
  return { value: trimmed };
}

export interface VehicleImportCustomer {
  id: string;
  name: string;
  customerType: string;
  fleetCode?: string | null;
  isActive: boolean;
}

export interface VehicleImportProduct {
  id: string;
  name: string;
  code: string;
  productType: string;
  isActive: boolean;
}

export interface VehicleImportPayload {
  rowNumber: number;
  customerId: string;
  registrationNumber: string;
  vehicleType: string;
  defaultProductId: string | null;
}

export interface ParsedVehicleRow {
  rowNumber: number;
  raw: {
    customer: string;
    registrationNumber: string;
    vehicleType: string;
    defaultProduct: string;
  };
  customerName: string;
  registrationNumber: string;
  vehicleType: string;
  defaultProductName: string;
  errors: string[];
  warnings: string[];
  payload: VehicleImportPayload | null;
}

export interface ParseVehicleCsvOptions {
  customers: VehicleImportCustomer[];
  products: VehicleImportProduct[];
  existingRegistrations: ReadonlySet<string>;
  lockedCustomer?: VehicleImportCustomer | null;
}

const headerKey = (raw: string) => raw.toLowerCase().replace(/[\s_-]+/g, '');

const HEADER_ALIASES: Record<(typeof VEHICLE_IMPORT_COLUMNS)[number], string[]> = {
  customer: ['customer', 'customername', 'fleetcode', 'party'],
  registrationNumber: [
    'registrationnumber',
    'registrationno',
    'regnumber',
    'regno',
    'vehiclenumber',
    'vehicleno',
    'plate',
  ],
  vehicleType: ['vehicletype', 'type'],
  defaultProduct: ['defaultproduct', 'defaultfuelproduct', 'fuelproduct', 'fuel', 'product'],
};

function matchCustomer(
  raw: string,
  customers: VehicleImportCustomer[],
): { customer: VehicleImportCustomer | null; error?: string } {
  const query = raw.trim().toLowerCase();
  if (!query) return { customer: null, error: 'customer is required' };

  const byFleetCode = customers.filter((c) => (c.fleetCode ?? '').trim().toLowerCase() === query);
  const byName = customers.filter((c) => c.name.trim().toLowerCase() === query);
  const allMatches = [...new Map([...byFleetCode, ...byName].map((c) => [c.id, c])).values()];
  if (allMatches.length === 0) {
    return { customer: null, error: `customer "${raw}" not found` };
  }

  const eligible = allMatches.filter(isVehicleEligibleCustomer);
  if (eligible.length === 1) return { customer: eligible[0] };
  if (eligible.length > 1) {
    return {
      customer: null,
      error: `ambiguous customer "${raw}" (${eligible.length} matches) — use fleet code or select a customer`,
    };
  }

  const inactive = allMatches.find((c) => !c.isActive);
  if (inactive) {
    return { customer: null, error: `customer "${inactive.name}" is inactive` };
  }
  const ineligible = allMatches[0];
  return {
    customer: null,
    error: `only Credit or Fleet customers can own vehicles ("${ineligible.name}" is ${ineligible.customerType})`,
  };
}

function matchFuelProduct(
  raw: string,
  fuelProducts: VehicleImportProduct[],
): { product: VehicleImportProduct | null; warning?: string } {
  const query = raw.trim().toLowerCase();
  if (!query) return { product: null };

  const byCode = fuelProducts.filter((p) => p.code.trim().toLowerCase() === query);
  if (byCode.length === 1) return { product: byCode[0] };

  const byName = fuelProducts.filter((p) => p.name.trim().toLowerCase() === query);
  if (byName.length === 1) return { product: byName[0] };

  const combined = [...new Map([...byCode, ...byName].map((p) => [p.id, p])).values()];
  if (combined.length > 1) {
    return {
      product: null,
      warning: `ambiguous fuel product "${raw}" — left blank`,
    };
  }
  return {
    product: null,
    warning: `fuel product "${raw}" not found among active fuels — left blank`,
  };
}

export function parseVehicleCsv(
  text: string,
  options: ParseVehicleCsvOptions,
): { error: 'empty' | 'columns' | null; rows: ParsedVehicleRow[] } {
  const clean = stripUtf8Bom(text);
  const lines = clean
    .split(/\r?\n/)
    .map((line, index) => ({ line, rowNumber: index + 1 }))
    .filter(({ line }) => line.trim() !== '');
  if (lines.length < 2) return { error: 'empty', rows: [] };

  const header = splitCsvLine(lines[0].line).map(headerKey);
  const findCol = (field: (typeof VEHICLE_IMPORT_COLUMNS)[number]) =>
    header.findIndex((h) => HEADER_ALIASES[field].includes(h));

  const colIndex = {
    customer: findCol('customer'),
    registrationNumber: findCol('registrationNumber'),
    vehicleType: findCol('vehicleType'),
    defaultProduct: findCol('defaultProduct'),
  };

  const lockedCustomer = options.lockedCustomer ?? null;
  if (colIndex.registrationNumber < 0 || (!lockedCustomer && colIndex.customer < 0)) {
    return { error: 'columns', rows: [] };
  }

  const activeFuelProducts = options.products.filter((p) => p.productType === 'FUEL' && p.isActive);
  const seenRegs = new Set<string>();

  const rows: ParsedVehicleRow[] = lines.slice(1).map(({ line, rowNumber }) => {
    const cells = splitCsvLine(line);
    const get = (field: (typeof VEHICLE_IMPORT_COLUMNS)[number]) => {
      const idx = colIndex[field];
      return idx >= 0 ? (cells[idx] ?? '').trim() : '';
    };
    const raw = {
      customer: get('customer'),
      registrationNumber: get('registrationNumber'),
      vehicleType: get('vehicleType'),
      defaultProduct: get('defaultProduct'),
    };

    const errors: string[] = [];
    const warnings: string[] = [];

    let customer: VehicleImportCustomer | null = null;
    if (lockedCustomer) {
      if (!lockedCustomer.isActive) {
        errors.push(`customer "${lockedCustomer.name}" is inactive`);
      } else if (
        lockedCustomer.customerType !== 'Credit' &&
        lockedCustomer.customerType !== 'Fleet'
      ) {
        errors.push(
          `only Credit or Fleet customers can own vehicles ("${lockedCustomer.name}" is ${lockedCustomer.customerType})`,
        );
      } else {
        customer = lockedCustomer;
      }
    } else {
      const matched = matchCustomer(raw.customer, options.customers);
      customer = matched.customer;
      if (matched.error) errors.push(matched.error);
    }

    let registrationNumber = '';
    if (!raw.registrationNumber) {
      errors.push('registrationNumber is required');
    } else {
      registrationNumber = normalizeVehicleRegistration(raw.registrationNumber);
      if (!isValidVehicleRegistration(registrationNumber)) {
        errors.push(
          `invalid registration "${raw.registrationNumber}" (use 3–50 letters or digits)`,
        );
      } else {
        if (seenRegs.has(registrationNumber)) {
          errors.push(`duplicate registration "${registrationNumber}" in file`);
        } else if (options.existingRegistrations.has(registrationNumber)) {
          errors.push(`registration "${registrationNumber}" already exists`);
        }
        if (errors.length === 0) seenRegs.add(registrationNumber);
        if (registrationNumber !== raw.registrationNumber.trim().toUpperCase()) {
          warnings.push(
            `registration "${raw.registrationNumber}" normalized to "${registrationNumber}"`,
          );
        }
      }
    }

    const typeResult = normalizeVehicleType(raw.vehicleType);
    if (typeResult.warning) warnings.push(typeResult.warning);

    const productResult = matchFuelProduct(raw.defaultProduct, activeFuelProducts);
    if (productResult.warning) warnings.push(productResult.warning);

    const payload: VehicleImportPayload | null =
      errors.length === 0 && customer
        ? {
            rowNumber,
            customerId: customer.id,
            registrationNumber,
            vehicleType: typeResult.value,
            defaultProductId: productResult.product?.id ?? null,
          }
        : null;

    return {
      rowNumber,
      raw,
      customerName: customer?.name ?? raw.customer,
      registrationNumber: registrationNumber || raw.registrationNumber,
      vehicleType: typeResult.value,
      defaultProductName: productResult.product?.name ?? '',
      errors,
      warnings,
      payload,
    };
  });

  return { error: null, rows };
}
