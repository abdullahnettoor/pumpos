import {
  PRODUCT_UNITS,
  isReservedProductCategory,
  RESERVED_FUEL_CATEGORY_ERROR,
  type ProductType,
} from '@pump/shared';

const aliases: Record<ProductType, string[]> = {
  FUEL: ['fuels', 'ms', 'hsd', 'petrol', 'diesel', 'cng'],
  LUBRICANT: [
    'lubricants',
    'lube',
    'lubes',
    'oil',
    'engine oil',
    'motor oil',
    'gear oil',
    'atf',
    'automatic transmission fluid',
    'transmission fluid',
    'brake fluid',
    'hydraulic fluid',
    'coolant',
    'radiator coolant',
    'grease',
    '2t oil',
    '4t oil',
  ],
  ADDITIVE: [
    'additives',
    'fuel additive',
    'diesel additive',
    'petrol additive',
    'adblue',
    'def',
    'diesel exhaust fluid',
  ],
  ACCESSORY: ['accessories', 'car care', 'air freshener', 'perfume', 'cloth', 'microfiber'],
  CONSUMABLE: [
    'consumables',
    'distilled water',
    'battery water',
    'demineralised water',
    'dm water',
    'wiper fluid',
    'windshield washer',
  ],
  SPARE_PART: [
    'spare parts',
    'spare',
    'spares',
    'part',
    'parts',
    'filter',
    'bulb',
    'fuse',
    'wiper',
  ],
  SERVICE: ['services', 'wash', 'car wash', 'air', 'nitrogen', 'puncture', 'labour', 'labor'],
  OTHER: [],
};
export const PRODUCT_TYPES = Object.keys(aliases) as ProductType[];
const typeKey = (text: string) =>
  text
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
const synonyms = new Map<string, ProductType>();
for (const type of PRODUCT_TYPES) {
  for (const alias of aliases[type]) synonyms.set(typeKey(alias), type);
}

export function normalizeProductType(raw: string): {
  value: ProductType;
  known: boolean;
  mapped: boolean;
} {
  const key = typeKey(raw);
  const canonical = PRODUCT_TYPES.find((type) => type === key);
  if (canonical) return { value: canonical, known: true, mapped: false };
  const value = synonyms.get(key);
  if (value) return { value, known: true, mapped: true };
  return { value: 'OTHER', known: false, mapped: false };
}
const TAX_CATEGORIES = ['FUEL_VAT', 'GST', 'EXEMPT', 'NON_TAXABLE'];

// Canonical units keyed by lowercase, so a case-only difference ('l' -> 'L')
// normalizes silently without a warning.
const UNIT_BY_LOWER = new Map(PRODUCT_UNITS.map((u) => [u.value.toLowerCase(), u.value] as const));
// Common free-text spellings mapped to a curated unit. Anything not here (and
// not a canonical unit) is imported as 'Nos' with a warning so the row is never
// silently wrong nor blocked.
const UNIT_SYNONYMS: Record<string, string> = {
  ltr: 'L',
  ltrs: 'L',
  liter: 'L',
  liters: 'L',
  litre: 'L',
  litres: 'L',
  kgs: 'kg',
  kilo: 'kg',
  kilos: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  milliliter: 'ml',
  millilitre: 'ml',
  milliliters: 'ml',
  millilitres: 'ml',
  no: 'Nos',
  'no.': 'Nos',
  'nos.': 'Nos',
  pc: 'Nos',
  pcs: 'Nos',
  pce: 'Nos',
  piece: 'Nos',
  pieces: 'Nos',
  unit: 'Nos',
  units: 'Nos',
  ea: 'Nos',
  each: 'Nos',
  qty: 'Nos',
  number: 'Nos',
  numbers: 'Nos',
  box: 'Nos',
  boxes: 'Nos',
  set: 'Nos',
  sets: 'Nos',
  pair: 'Nos',
  pairs: 'Nos',
  meter: 'Nos',
  metre: 'Nos',
  bottles: 'Bottle',
  btl: 'Bottle',
  btls: 'Bottle',
  cans: 'Can',
  tin: 'Can',
  tins: 'Can',
  packets: 'Packet',
  pkt: 'Packet',
  pkts: 'Packet',
  pouch: 'Packet',
  pouches: 'Packet',
  sachet: 'Packet',
  sachets: 'Packet',
  pack: 'Packet',
  packs: 'Packet',
  service: 'Service',
  services: 'Service',
  job: 'Service',
  jobs: 'Service',
  labour: 'Service',
  labor: 'Service',
  svc: 'Service',
};

/** Resolve a free-text unit to a curated one. `known` is false when we had to
 * fall back to the default (Nos) because nothing matched. */
function normalizeUnit(raw: string): { value: string; known: boolean } {
  const key = raw.trim().toLowerCase();
  const canonical = UNIT_BY_LOWER.get(key);
  if (canonical) return { value: canonical, known: true };
  const syn = UNIT_SYNONYMS[key];
  if (syn) return { value: syn, known: true };
  return { value: 'Nos', known: false };
}

// Header columns (case-insensitive). Order in the sample; parsing maps by name.
export const COLUMNS = [
  'name',
  'code',
  'productType',
  'unit',
  'taxCategory',
  'gstRate',
  'hsnCode',
  'brand',
  'category',
  'sellingPrice',
  'costPriceExGst',
  'openingStock',
];

export const SAMPLE_CSV = [
  COLUMNS.join(','),
  'Engine Oil 20W40,LUB-2040,LUBRICANT,Bottle,GST,18,27101980,Servo,Lubricants,520,410,24',
  'Coolant 1L,LUB-COOL,LUBRICANT,Can,GST,18,38200000,,Lubricants,240,180,10',
  'Air Freshener,ACC-AF,ACCESSORY,Nos,GST,18,33074900,,Accessories,120,70,0',
].join('\n');

export interface ParsedRow {
  productType: ProductType;
  raw: Record<string, string>;
  rowNumber: number;
  errors: string[];
  warnings: string[];
  payload: Record<string, unknown> | null;
}

/** Split a single CSV line, honoring double-quoted fields (with "" escapes). */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

export function parseProductCsv(
  text: string,
  existingCodes: ReadonlySet<string>,
  stationId?: string,
): { error: 'empty' | 'columns' | null; rows: ParsedRow[] } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 2) {
    return { error: 'empty', rows: [] };
  }
  const header = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const colIndex: Record<string, number> = {};
  COLUMNS.forEach((c) => {
    colIndex[c] = header.indexOf(c.toLowerCase());
  });
  if (colIndex['name'] < 0 || colIndex['code'] < 0 || colIndex['unit'] < 0) {
    return { error: 'columns', rows: [] };
  }

  const seenCodes = new Set<string>();
  const parsed: ParsedRow[] = lines.slice(1).map((line, i) => {
    const cells = splitCsvLine(line);
    const get = (c: string) => {
      const idx = colIndex[c];
      return idx >= 0 ? (cells[idx] ?? '').trim() : '';
    };
    const raw: Record<string, string> = {};
    COLUMNS.forEach((c) => {
      raw[c] = get(c);
    });

    const errors: string[] = [];
    const warnings: string[] = [];
    const name = raw.name;
    const code = raw.code.toUpperCase();
    const { value: productType, known, mapped } = normalizeProductType(raw.productType);
    const taxCategoryRaw = raw.taxCategory.toUpperCase();

    if (!name) errors.push('name is required');
    if (!code) errors.push('code is required');
    else if (seenCodes.has(code)) errors.push(`duplicate code "${code}" in file`);
    else if (existingCodes.has(code)) errors.push(`code "${code}" already exists`);
    if (code) seenCodes.add(code);
    if (!known) {
      warnings.push(
        raw.productType
          ? `unrecognized productType "${raw.productType}" — set to "OTHER"`
          : 'productType missing — set to "OTHER"',
      );
    } else if (mapped) {
      warnings.push(`productType "${raw.productType}" mapped to "${productType}"`);
    }
    let category = raw.category || null;
    if (!category && !known && raw.productType && !isReservedProductCategory(raw.productType)) {
      // CreateProduct limits categories to 100 characters. Never silently truncate a dealer label.
      if (raw.productType.length > 100) {
        warnings.push('category left blank because the label exceeds 100 characters');
      } else {
        category = raw.productType;
      }
    }
    if (productType !== 'FUEL' && isReservedProductCategory(category)) {
      errors.push(RESERVED_FUEL_CATEGORY_ERROR);
    }
    // Unit: required, then normalized to a curated value. Synonyms map silently
    // (with a note); unrecognized free text imports as 'Nos' with a warning.
    let unit = '';
    if (!raw.unit) {
      errors.push('unit is required');
    } else {
      const norm = normalizeUnit(raw.unit);
      unit = norm.value;
      if (norm.value.toLowerCase() !== raw.unit.trim().toLowerCase()) {
        warnings.push(
          norm.known
            ? `unit "${raw.unit}" mapped to "${norm.value}"`
            : `unrecognized unit "${raw.unit}" — set to "${norm.value}"; adjust the product after import if needed`,
        );
      }
    }
    const taxCategory = taxCategoryRaw || (productType === 'FUEL' ? 'FUEL_VAT' : 'GST');
    if (taxCategoryRaw && !TAX_CATEGORIES.includes(taxCategoryRaw))
      errors.push(`invalid taxCategory "${raw.taxCategory}"`);

    const num = (v: string, label: string): number | null => {
      if (v === '') return null;
      const n = Number(v);
      if (Number.isNaN(n) || n < 0) {
        errors.push(`${label} must be a non-negative number`);
        return null;
      }
      return n;
    };
    const gstRate = num(raw.gstRate, 'gstRate');
    const sellingPrice = num(raw.sellingPrice, 'sellingPrice');
    const costPrice = num(raw.costPriceExGst, 'costPriceExGst');
    const openingStock = num(raw.openingStock, 'openingStock');

    let payload: ParsedRow['payload'] = null;
    if (errors.length === 0) {
      payload = {
        name,
        code,
        productType,
        unit,
        taxCategory,
        brand: raw.brand || null,
        category,
        sellingPrice: sellingPrice,
        taxConfig: {
          gst_rate: gstRate ?? (taxCategory === 'GST' ? 18 : 0),
          vat_rate: 0,
          hsn_code: raw.hsnCode || '',
          price_inclusive: true,
        },
      };
      if (costPrice != null) payload.costBasis = costPrice;
      if (openingStock != null && openingStock > 0 && productType !== 'FUEL') {
        payload.openingStock = openingStock;
        payload.stationId = stationId;
      }
    }
    return { raw, productType, rowNumber: i + 2, errors, warnings, payload };
  });
  return { error: null, rows: parsed };
}
