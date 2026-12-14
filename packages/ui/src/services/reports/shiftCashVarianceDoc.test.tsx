import { beforeAll, describe, expect, it } from 'vite-plus/test';
import React from 'react';
import path from 'node:path';
import { Font, pdf } from '@react-pdf/renderer';
import type { ShiftCashVarianceReport } from '@pump/shared';
import { ShiftCashVarianceDoc } from './shiftCashVarianceDoc.js';

async function streamToBuffer(stream: any): Promise<Buffer> {
  if (Buffer.isBuffer(stream)) return stream;
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function makeReport(overrides: Partial<ShiftCashVarianceReport> = {}): ShiftCashVarianceReport {
  return {
    stationId: '22222222-2222-4222-8222-222222222222',
    from: '2026-04-01',
    to: '2026-04-02',
    generatedAt: '2026-04-03T12:00:00.000Z',
    filters: { varianceOnly: false },
    summary: {
      shiftCount: 2,
      drawerCount: 2,
      attendantVariance: -400,
      officeVariance: -50,
      netVariance: -450,
      shiftsWithVariance: 1,
      largestShort: {
        amount: -400,
        attendantName: 'Ravi',
        shiftLabel: '20260401-1',
        date: '2026-04-01',
      },
    },
    shifts: [
      {
        shiftId: 'sh-1',
        date: '2026-04-01',
        shiftLabel: '20260401-1',
        shiftTemplateName: 'Morning',
        shiftSequence: 1,
        closedAt: '2026-04-01T14:00:00.000Z',
        twoLevel: true,
        drawers: [
          {
            attendantId: 'att-1',
            attendantName: 'Ravi',
            duId: 'du-1',
            duName: 'DU 1',
            openingFloat: 1000,
            cashSales: 10000,
            cashDrops: 2000,
            expected: 9000,
            declared: 8600,
            variance: -400,
            remark: 'Short at Handover',
          },
        ],
        unnamedCloseDrops: 0,
        officeExpected: 8600,
        officeCounted: 8550,
        officeVariance: -50,
        officeRemark: 'Office count variance',
        attendantVariance: -400,
        denominations: {
          shiftId: 'sh-1',
          shiftLabel: '20260401-1',
          date: '2026-04-01',
          counted: 8550,
          lines: [
            { denomination: 500, label: '₹500', count: 17, value: 8500 },
            { denomination: 50, label: '₹50', count: 1, value: 50 },
          ],
        },
      },
    ],
    days: [
      {
        date: '2026-04-01',
        shifts: 1,
        openingFloat: 1000,
        cashSales: 10000,
        cashDrops: 2000,
        expected: 9000,
        declared: 8600,
        attendantVariance: -400,
        officeVariance: -50,
        totalVariance: -450,
      },
      {
        date: '2026-04-02',
        shifts: 1,
        openingFloat: 0,
        cashSales: 0,
        cashDrops: 0,
        expected: 0,
        declared: 0,
        attendantVariance: 0,
        officeVariance: 0,
        totalVariance: 0,
      },
    ],
    denominations: {
      shiftId: 'sh-1',
      shiftLabel: '20260401-1',
      date: '2026-04-01',
      counted: 8550,
      lines: [
        { denomination: 500, label: '₹500', count: 17, value: 8500 },
        { denomination: 50, label: '₹50', count: 1, value: 50 },
      ],
    },
    ...overrides,
  };
}

describe('ShiftCashVarianceDoc', () => {
  beforeAll(() => {
    Font.clear();
    const fontsDir = path.resolve(__dirname, '../../../../../apps/desktop/public/fonts');
    Font.register({
      family: 'Plus Jakarta Sans',
      fonts: [
        { src: path.join(fontsDir, 'PlusJakartaSans-Regular.ttf') },
        { src: path.join(fontsDir, 'PlusJakartaSans-SemiBold.ttf'), fontWeight: 600 },
        { src: path.join(fontsDir, 'PlusJakartaSans-Bold.ttf'), fontWeight: 700 },
      ],
    });
    Font.register({
      family: 'Geist Mono',
      fonts: [
        { src: path.join(fontsDir, 'GeistMono-Regular.ttf') },
        { src: path.join(fontsDir, 'GeistMono-Medium.ttf'), fontWeight: 500 },
      ],
    });
  });

  it('renders a valid PDF with drawer variance, office count, and denominations', async () => {
    const doc = (
      <ShiftCashVarianceDoc
        report={makeReport()}
        filters={{
          period: '01 Apr – 02 Apr 2026',
          shift: 'All shifts',
          attendant: 'All attendants',
          du: 'All DUs',
          varianceOnly: 'No',
        }}
        ctx={{
          stationName: 'Highway Fuel Station',
          paper: 'A4',
          showLogo: false,
          generatedAt: '2026-04-03T12:00:00.000Z',
        }}
      />
    );
    const stream = await pdf(doc).toBuffer();
    const buf = await streamToBuffer(stream);
    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(1000);
  });
});
