import { describe, it, expect, beforeAll } from 'vite-plus/test';
import React from 'react';
import path from 'node:path';
import { Font, pdf } from '@react-pdf/renderer';
import type { ProductSalesReport } from '@pump/shared';
import { ProductSalesDoc, productSalesRows } from './productSalesDoc.js';

async function streamToBuffer(stream: any): Promise<Buffer> {
  if (Buffer.isBuffer(stream)) return stream;
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

const SAMPLE_REPORT: ProductSalesReport = {
  stationId: 'st-1',
  from: '2026-10-01',
  to: '2026-10-31',
  generatedAt: '2026-11-01T06:00:00.000Z',
  filters: {
    category: null,
    productId: null,
    shiftId: null,
    nozzleId: null,
    attendantId: null,
  },
  previewDates: ['2026-10-31'],
  kpis: {
    totalSales: 26600,
    fuelVolume: 250,
    fuelUnit: 'L',
    productSales: 1600,
    gstTotal: 244.07,
    vatTotal: 4850,
  },
  lines: [
    {
      productId: 'p-ms',
      product: 'Petrol (MS)',
      code: 'MS',
      category: 'Fuel',
      type: 'Fuel',
      unit: 'L',
      qty: 200,
      avgRate: 102.5,
      minRate: 100,
      maxRate: 105,
      taxable: 16400,
      cgst: 0,
      sgst: 0,
      igst: 0,
      cess: 0,
      vat: 4100,
      total: 20500,
    },
    {
      productId: 'p-hsd',
      product: 'Diesel (HSD)',
      code: 'HSD',
      category: 'Fuel',
      type: 'Fuel',
      unit: 'L',
      qty: 50,
      avgRate: 90,
      minRate: 90,
      maxRate: 90,
      taxable: 3750,
      cgst: 0,
      sgst: 0,
      igst: 0,
      cess: 0,
      vat: 750,
      total: 4500,
    },
    {
      productId: 'p-oil',
      product: 'Servo 4T 1L',
      code: 'SV4T',
      category: 'Engine oil',
      type: 'Product',
      unit: 'Nos',
      qty: 3,
      avgRate: 400,
      minRate: 400,
      maxRate: 400,
      taxable: 1016.95,
      cgst: 91.53,
      sgst: 91.52,
      igst: 0,
      cess: 0,
      vat: 0,
      total: 1200,
    },
    {
      productId: 'p-misc',
      product: 'Coolant 1L',
      code: 'CLT',
      category: 'Coolant',
      type: 'Product',
      unit: 'L',
      qty: 2,
      avgRate: 200,
      minRate: 200,
      maxRate: 200,
      taxable: 338.98,
      cgst: 30.51,
      sgst: 30.51,
      igst: 0,
      cess: 0,
      vat: 0,
      total: 400,
    },
  ],
  fuelDetail: [
    {
      date: '2026-10-01',
      shiftId: 's-1',
      shiftLabel: '20261001-1',
      shiftTemplateName: 'Morning',
      nozzleId: 'n-1',
      nozzle: 'N1',
      du: 'DU-1',
      productId: 'p-ms',
      product: 'Petrol (MS)',
      attendantId: 'a-1',
      attendant: 'Ravi',
      opening: 1000,
      closing: 1120,
      testing: 20,
      netL: 100,
      unit: 'L',
      rate: 100,
      value: 10000,
    },
  ],
  fuelColumns: [
    { productId: 'p-ms', name: 'Petrol (MS)', code: 'MS', unit: 'L' },
    { productId: 'p-hsd', name: 'Diesel (HSD)', code: 'HSD', unit: 'L' },
  ],
  daily: [
    {
      date: '2026-10-01',
      isPreview: false,
      fuelL: 150,
      ratesByProduct: { 'p-ms': 100, 'p-hsd': 90 },
      fuelValue: 14500,
      productValue: 1200,
      total: 15700,
    },
    {
      date: '2026-10-31',
      isPreview: true,
      fuelL: 100,
      ratesByProduct: { 'p-ms': 105, 'p-hsd': null },
      fuelValue: 10500,
      productValue: 400,
      total: 10900,
    },
  ],
  previous: {
    from: '2026-08-31',
    to: '2026-09-30',
    label: '31 Aug – 30 Sep 2026',
    total: 24000,
    fuelL: 230,
    productValue: 1500,
  },
  availableFilters: {
    categories: ['Fuel', 'Coolant', 'Engine oil'],
    products: [],
    shifts: [],
    nozzles: [],
    attendants: [],
  },
};

describe('ProductSalesDoc', () => {
  beforeAll(() => {
    Font.clear();
    const fontsDir = path.resolve(__dirname, '../../../../../apps/desktop/public/fonts');
    Font.register({
      family: 'Plus Jakarta Sans',
      fonts: [
        { src: path.join(fontsDir, 'PlusJakartaSans-Regular.ttf') },
        { src: path.join(fontsDir, 'PlusJakartaSans-Bold.ttf'), fontWeight: 700 },
      ],
    });
    Font.register({
      family: 'Geist Mono',
      fonts: [
        { src: path.join(fontsDir, 'GeistMono-Regular.ttf') },
        { src: path.join(fontsDir, 'GeistMono-Medium.ttf'), fontWeight: 700 },
      ],
    });
  });

  it('builds grouped Fuel and Product category rows with separate VAT and GST subtotals', () => {
    const rows = productSalesRows(SAMPLE_REPORT.lines);
    const groupLabels = rows.filter((r) => r.kind === 'group').map((r) => (r as any).label);
    expect(groupLabels).toEqual(['Fuel', 'Product · Engine oil', 'Product · Coolant']);

    const subtotalLabels = rows
      .filter((r) => r.kind === 'subtotal')
      .map((r) => (r as any).cells[0]);
    expect(subtotalLabels).toEqual([
      'Fuel total',
      'Engine oil subtotal',
      'Coolant subtotal',
      'Product total',
    ]);

    const grand = rows.find((r) => r.kind === 'total') as any;
    expect(grand.cells[0]).toBe('Grand total');
    expect(grand.cells[11]).toBe('26,600.00');
  });

  it('compiles a valid PDF document without runtime errors', async () => {
    const doc = (
      <ProductSalesDoc
        report={SAMPLE_REPORT}
        ctx={{
          stationName: 'Sree Lakshmi Fuels',
          generatedAt: SAMPLE_REPORT.generatedAt,
          showLogo: false,
        }}
      />
    );
    const buf = await streamToBuffer(await pdf(doc).toBuffer());
    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(2000);
  });

  it('compiles a valid PDF when previous is null (shift filter) and fuel units are mixed', async () => {
    const mixedReport: ProductSalesReport = {
      ...SAMPLE_REPORT,
      kpis: { ...SAMPLE_REPORT.kpis, fuelUnit: null },
      previous: null,
      fuelDetail: [
        ...SAMPLE_REPORT.fuelDetail,
        {
          ...SAMPLE_REPORT.fuelDetail[0],
          nozzleId: 'n-2',
          nozzle: 'N2',
          productId: 'p-cng',
          product: 'CNG',
          unit: 'kg',
          netL: 50,
          value: 4500,
        },
      ],
      daily: SAMPLE_REPORT.daily.map((d) => ({ ...d, fuelL: null })),
    };
    const doc = (
      <ProductSalesDoc
        report={mixedReport}
        filterLabels={{ shift: '20261001-1' }}
        ctx={{
          stationName: 'Sree Lakshmi Fuels',
          generatedAt: mixedReport.generatedAt,
          showLogo: false,
        }}
      />
    );
    const buf = await streamToBuffer(await pdf(doc).toBuffer());
    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(2000);
  });
});
