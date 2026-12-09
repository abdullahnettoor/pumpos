import { describe, expect, it, beforeAll } from 'vite-plus/test';
import React from 'react';
import path from 'node:path';
import { Font, pdf } from '@react-pdf/renderer';
import type { TankVariationReport } from '@pump/shared';
import { TankVariationDoc } from './tankVariationDoc.js';

async function streamToBuffer(stream: any): Promise<Buffer> {
  if (Buffer.isBuffer(stream)) return stream;
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function makeReport(overrides: Partial<TankVariationReport> = {}): TankVariationReport {
  return {
    stationId: '22222222-2222-4222-8222-222222222222',
    from: '2026-10-01',
    to: '2026-10-02',
    generatedAt: '2026-10-02T12:00:00.000Z',
    filters: { tankId: null, productId: null },
    previewDates: [],
    uniformTolerancePct: 0.5,
    totals: {
      opening: 10000,
      receipts: 5000,
      sales: 4000,
      bookClosing: 11000,
      dipClosing: 10960,
      netVariancePct: -1,
      abnormalNetL: -40,
    },
    kpis: {
      totalExcessL: 0,
      totalLossL: -40,
      netVarianceL: -40,
      netVarianceValue: -3700,
      abnormalDays: 1,
    },
    tanks: [
      {
        tankId: 't1',
        tankName: 'T1',
        productId: 'p1',
        productName: 'Motor Spirit',
        productCode: 'MS',
        capacity: 20000,
        unit: 'L',
        tolerancePct: 0.5,
        costPrice: 92.5,
        opening: 10000,
        receipts: 5000,
        loads: 1,
        sales: 4000,
        adjusted: 0,
        bookClosing: 11000,
        dipClosing: 10960,
        gainL: 0,
        lossL: -40,
        netL: -40,
        netValue: -3700,
        variancePct: -1,
        daysWithDip: 1,
        daysOver: 1,
      },
    ],
    days: [
      {
        date: '2026-10-01',
        isPreview: false,
        tankId: 't1',
        tankName: 'T1',
        productId: 'p1',
        productName: 'Motor Spirit',
        productCode: 'MS',
        unit: 'L',
        tolerancePct: 0.5,
        openingBook: 10000,
        receipts: 5000,
        sales: 4000,
        adjusted: 0,
        bookClosing: 11000,
        dipClosing: 10960,
        varianceL: -40,
        variancePct: -1,
        overLimit: true,
        remark: 'Loss',
        reason: 'Leakage',
        note: null,
      },
    ],
    abnormalRows: [
      {
        date: '2026-10-01',
        isPreview: false,
        tankId: 't1',
        tankName: 'T1',
        productId: 'p1',
        productName: 'Motor Spirit',
        productCode: 'MS',
        unit: 'L',
        tolerancePct: 0.5,
        openingBook: 10000,
        receipts: 5000,
        sales: 4000,
        adjusted: 0,
        bookClosing: 11000,
        dipClosing: 10960,
        varianceL: -40,
        variancePct: -1,
        overLimit: true,
        remark: 'Loss',
        reason: 'Leakage',
        note: null,
      },
    ],
    availableFilters: {
      tanks: [
        { id: 't1', name: 'T1', productId: 'p1', productName: 'Motor Spirit', productCode: 'MS' },
      ],
      fuels: [{ id: 'p1', name: 'Motor Spirit', code: 'MS' }],
    },
    ...overrides,
  };
}

describe('TankVariationDoc', () => {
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

  it('compiles a valid PDF document with chart, summary, and daily register', async () => {
    const report = makeReport();
    const doc = (
      <TankVariationDoc
        report={report}
        ctx={{
          stationName: 'Highway Fuel Station',
          generatedAt: report.generatedAt,
          showLogo: false,
        }}
      />
    );
    const buf = await streamToBuffer(await pdf(doc).toBuffer());
    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(2000);
  });

  it('compiles a valid PDF when cost figures are redacted and open days are previewed', async () => {
    const base = makeReport();
    const report = makeReport({
      previewDates: ['2026-10-02'],
      uniformTolerancePct: null,
      kpis: {
        ...base.kpis,
        netVarianceValue: null,
      },
      tanks: [
        {
          ...base.tanks[0],
          costPrice: null,
          netValue: null,
        },
      ],
    });
    const doc = (
      <TankVariationDoc
        report={report}
        filterLabels={{ tank: 'T1', fuel: 'Motor Spirit' }}
        ctx={{
          stationName: 'Highway Fuel Station',
          generatedAt: report.generatedAt,
          showLogo: false,
        }}
      />
    );
    const buf = await streamToBuffer(await pdf(doc).toBuffer());
    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(2000);
  });
});
