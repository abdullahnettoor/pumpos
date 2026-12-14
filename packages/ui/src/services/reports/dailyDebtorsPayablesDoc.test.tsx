import { describe, it, expect, beforeAll } from 'vite-plus/test';
import React from 'react';
import path from 'node:path';
import { Font, pdf } from '@react-pdf/renderer';
import type { DailyDebtorsPayablesReport } from '@pump/shared';
import { DailyDebtorsPayablesDoc } from './dailyDebtorsPayablesDoc.js';

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  if (Buffer.isBuffer(stream)) return stream;
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

const SAMPLE_REPORT: DailyDebtorsPayablesReport = {
  from: '2026-12-01',
  to: '2026-12-09',
  asOf: '2026-12-09',
  summary: {
    totalDebtors: 55000,
    totalPayables: 40000,
    netPosition: 15000,
    yesterdayDebtors: 50000,
    yesterdayPayables: 40000,
    yesterdayNetPosition: 10000,
    changeFromYesterday: 5000,
  },
  dailyTrend: [
    { date: '2026-12-08', debtors: 50000, payables: 40000 },
    { date: '2026-12-09', debtors: 55000, payables: 40000 },
  ],
  debtors: [
    {
      customerId: 'c1',
      customerName: 'Apex Logistics',
      creditLimit: 50000,
      opening: 40000,
      creditSales: 20000,
      paymentsReceived: 5000,
      closing: 55000,
      ageing: { d0_30: 55000, d31_60: 0, d61_90: 0, d90_plus: 0, total: 55000 },
      overLimit: true,
      overdue: true,
    },
  ],
  payables: [
    {
      supplierId: 's1',
      supplierName: 'Bharat Lubricants',
      opening: 30000,
      purchases: 15000,
      paymentsMade: 5000,
      closing: 40000,
      dueDate: '2026-12-05',
      daysOverdue: 4,
    },
    {
      supplierId: 's2',
      supplierName: 'IndianOil Corp',
      opening: -10000,
      purchases: 5000,
      paymentsMade: 10000,
      closing: -15000,
      dueDate: null,
      daysOverdue: 0,
    },
  ],
};

describe('DailyDebtorsPayablesDoc', () => {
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

  it('renders a valid PDF buffer', async () => {
    const instance = pdf(
      <DailyDebtorsPayablesDoc
        report={SAMPLE_REPORT}
        filters={{
          period: '01 Dec – 09 Dec 2026',
          customer: 'All customers',
          supplier: 'All suppliers',
        }}
        ctx={{
          stationName: 'Highway Fuel Station',
          paper: 'A4',
          showLogo: false,
          generatedAt: '2026-12-09T12:00:00.000Z',
        }}
      />,
    );
    const stream = await instance.toBuffer();
    const buf = await streamToBuffer(stream as unknown as NodeJS.ReadableStream);
    expect(buf.subarray(0, 4).toString()).toBe('%PDF');
  });
});
