import React from 'react';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vite-plus/test';
import { Font, pdf } from '@react-pdf/renderer';
import type { StockStatementReport } from '@pump/shared';
import {
  StockStatementDoc,
  stockStatementCategoryRows,
  stockStatementRows,
} from './stockStatementDoc.js';

async function streamToBuffer(stream: any): Promise<Buffer> {
  if (Buffer.isBuffer(stream)) return stream;
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function makeReport(): StockStatementReport {
  return {
    stationId: '22222222-2222-4222-8222-222222222222',
    from: '2026-10-01',
    to: '2026-10-03',
    generatedAt: '2026-10-04T10:00:00Z',
    filters: { category: null, productId: null, lowStockOnly: false },
    previewDates: ['2026-10-03'],
    kpis: {
      totalStockValue: 678450,
      fuelStockValue: 676950,
      productStockValue: 1500,
      lossOverToleranceCount: 1,
      belowReorderCount: 1,
    },
    lines: [
      {
        productId: 'p-ms',
        product: 'Motor Spirit (MS)',
        code: 'MS',
        category: 'Fuel',
        type: 'Fuel',
        unit: 'L',
        opening: 5000,
        inQty: 2000,
        outQty: 3000,
        adjustedQty: 0,
        expectedClosing: 4000,
        closing: 3975,
        variance: -25,
        tolerancePct: 0.5,
        remark: 'Loss',
        reason: 'Leakage',
        rate: 90,
        stockValue: 357750,
        reorderLevel: null,
        isLow: false,
      },
      {
        productId: 'p-hsd',
        product: 'High Speed Diesel (HSD)',
        code: 'HSD',
        category: 'Fuel',
        type: 'Fuel',
        unit: 'L',
        opening: 8000,
        inQty: 0,
        outQty: 4000,
        adjustedQty: 0,
        expectedClosing: 4000,
        closing: 3990,
        variance: -10,
        tolerancePct: 0.5,
        remark: 'Evaporation Loss',
        reason: 'Evaporation',
        rate: 80,
        stockValue: 319200,
        reorderLevel: null,
        isLow: false,
      },
      {
        productId: 'p-oil',
        product: '2T Engine Oil 1L',
        code: 'OIL-2T',
        category: 'Engine oil',
        type: 'Product',
        unit: 'Nos',
        opening: 12,
        inQty: 0,
        outQty: 6,
        adjustedQty: 0,
        expectedClosing: 6,
        closing: 6,
        variance: 0,
        tolerancePct: 0.5,
        remark: 'OK',
        reason: null,
        rate: 250,
        stockValue: 1500,
        reorderLevel: 10,
        isLow: true,
      },
    ],
    categoryBreakdown: [
      {
        category: 'Fuel',
        itemCount: 2,
        closingQty: 7965,
        unit: 'L',
        stockValue: 676950,
        sharePct: 99.8,
        belowReorderCount: 0,
      },
      {
        category: 'Engine oil',
        itemCount: 1,
        closingQty: 6,
        unit: 'Nos',
        stockValue: 1500,
        sharePct: 0.2,
        belowReorderCount: 1,
      },
    ],
    belowReorder: [
      {
        productId: 'p-oil',
        product: '2T Engine Oil 1L',
        category: 'Engine oil',
        unit: 'Nos',
        closing: 6,
        reorderLevel: 10,
        belowBy: 4,
        daysLeft: 3,
      },
    ],
    variationGraph: {
      productId: 'p-ms',
      label: 'Motor Spirit (MS)',
      unit: 'L',
      tolerancePct: 0.5,
      points: [
        { date: '2026-10-01', variance: -3, abnormal: false },
        { date: '2026-10-02', variance: -18, abnormal: true },
        { date: '2026-10-03', variance: -4, abnormal: false },
      ],
    },
    availableFilters: {
      categories: ['Fuel', 'Engine oil'],
      products: [],
    },
  };
}

describe('StockStatementDoc', () => {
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

  it('groups fuel then products with subtotals and grand total', () => {
    const rows = stockStatementRows(makeReport().lines);
    const labels = rows.map((r) => (r.kind === 'group' ? r.label : r.cells[0]));
    expect(labels).toEqual([
      'Fuel',
      { text: 'Motor Spirit (MS)', detail: 'Fuel' },
      { text: 'High Speed Diesel (HSD)', detail: 'Fuel' },
      'Fuel subtotal',
      'Product · Engine oil',
      { text: '2T Engine Oil 1L', detail: 'Engine oil' },
      'Products subtotal',
      'Total stock value',
    ]);
  });

  it('prints a zero category share total when stock value is zero', () => {
    const report = makeReport();
    report.kpis.totalStockValue = 0;
    report.categoryBreakdown = report.categoryBreakdown.map((row) => ({
      ...row,
      stockValue: 0,
      sharePct: 0,
    }));

    const totalRow = stockStatementCategoryRows(report).find((row) => row.kind === 'total');
    expect(totalRow?.kind).toBe('total');
    if (totalRow?.kind === 'total') expect(totalRow.cells[4]).toBe('0.0%');
  });

  it('renders a non-empty PDF buffer with StockVariationChart and tables', async () => {
    const doc = (
      <StockStatementDoc
        report={makeReport()}
        ctx={{
          stationName: 'Highway Fuel Station',
          generatedAt: '2026-10-04T10:00:00Z',
          showLogo: false,
        }}
      />
    );
    const buffer = await streamToBuffer(await pdf(doc).toBuffer());
    expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buffer.length).toBeGreaterThan(2000);
  });
});
