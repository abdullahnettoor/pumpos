import { expect, it } from 'vite-plus/test';
import { RESERVED_FUEL_CATEGORY_ERROR } from '@pump/shared';
import { normalizeProductType, parseProductCsv } from './productImport.js';

it('warns instead of sending an oversized inferred category', () => {
  const label = 'x'.repeat(100);
  const { rows } = parseProductCsv(
    `name,code,unit,productType\nWax,W,Nos,${label}\nPolish,P,Nos,${label}x`,
    new Set(),
  );
  expect(rows[0].payload).toMatchObject({ category: label });
  expect(rows[1]).toMatchObject({ errors: [], payload: { productType: 'OTHER', category: null } });
  expect(rows[1].warnings.join(' ')).toContain('category left blank');
});

it.each(['code,unit', 'name,unit', 'name,code'])('rejects incomplete headers: %s', (header) => {
  expect(parseProductCsv(`${header}\nWax,W`, new Set())).toEqual({ error: 'columns', rows: [] });
});

it('keeps an unknown dealer label only when the category is empty', () => {
  const { rows } = parseProductCsv(
    'name,code,unit,productType,category\nWax,W,Nos,"Wax, Premium",\nPolish,P,Nos,Detailing,Car care',
    new Set(),
  );
  expect(rows).toMatchObject([
    {
      errors: [],
      warnings: ['unrecognized productType "Wax, Premium" — set to "OTHER"'],
      payload: { productType: 'OTHER', category: 'Wax, Premium' },
    },
    { errors: [], payload: { productType: 'OTHER', category: 'Car care' } },
  ]);
});

it('reserves Fuel for tank fuels and uses the resolved type for tax and opening stock', () => {
  const { rows } = parseProductCsv(
    'name,code,unit,productType,category,openingStock\nWax,W,Nos,, fUel ,0\nDiesel,D,L,HSD,Fuel,10\nCleaner,C,L,FUEL ADDITIVE,,5',
    new Set(),
    'station',
  );
  expect(rows[0]).toMatchObject({ errors: [RESERVED_FUEL_CATEGORY_ERROR], payload: null });
  expect(rows[1]).toMatchObject({
    errors: [],
    productType: 'FUEL',
    payload: { productType: 'FUEL', taxCategory: 'FUEL_VAT' },
  });
  expect(rows[1].payload).not.toHaveProperty('openingStock');
  expect(rows[2]).toMatchObject({
    errors: [],
    warnings: ['productType "FUEL ADDITIVE" mapped to "ADDITIVE"'],
    productType: 'ADDITIVE',
    payload: {
      productType: 'ADDITIVE',
      taxCategory: 'GST',
      category: null,
      openingStock: 5,
      stationId: 'station',
    },
  });
});

it.each(['name,code,unit\nWax,W,Nos', 'name,code,unit,productType\nWax,W,Nos,'])(
  'imports a missing type as OTHER: %s',
  (csv) => {
    expect(parseProductCsv(csv, new Set()).rows).toMatchObject([
      {
        errors: [],
        warnings: ['productType missing — set to "OTHER"'],
        payload: { productType: 'OTHER', category: null },
      },
    ]);
  },
);

it.each(['SPARE_PART', 'Spare Part', 'spare-part'])('accepts %s silently', (label) => {
  expect(normalizeProductType(label)).toEqual({ value: 'SPARE_PART', known: true, mapped: false });
});

it.each([
  ['Diesel Exhaust Fluid', 'ADDITIVE'],
  ['FUEL ADDITIVE', 'ADDITIVE'],
  ['DISTILLED WATER', 'CONSUMABLE'],
  ['HYDRAULIC FLUID', 'LUBRICANT'],
  ['ENGINE OIL', 'LUBRICANT'],
  ['AUTOMATIC TRANSMISSION FLUID', 'LUBRICANT'],
  ['COOLANT', 'LUBRICANT'],
  ['car-wash', 'SERVICE'],
  ['filter', 'SPARE_PART'],
  ['car care', 'ACCESSORY'],
  ['HSD', 'FUEL'],
])('maps %s to %s for preview', (label, value) => {
  expect(normalizeProductType(label)).toEqual({ value, known: true, mapped: true });
});
