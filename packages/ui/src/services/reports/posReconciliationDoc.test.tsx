import { beforeAll, describe, expect, it } from 'vite-plus/test';
import React from 'react';
import path from 'node:path';
import { Font, pdf } from '@react-pdf/renderer';
import type { PosReconciliationReport } from '@pump/shared';
import { PosReconciliationDoc } from './posReconciliationDoc.js';

async function streamToBuffer(stream: any): Promise<Buffer> {
  if (Buffer.isBuffer(stream)) return stream;
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function makeReport(): PosReconciliationReport {
  return {
    stationId: '22222222-2222-4222-8222-222222222222',
    from: '2026-04-01',
    to: '2026-04-02',
    settledTo: '2026-04-02',
    generatedAt: '2026-04-03T12:00:00.000Z',
    filters: { settledTo: '2026-04-02' },
    summary: {
      cardUpiSales: 7000,
      settledToBank: 4955,
      bankCharges: 45,
      unsettled: 2000,
      totalRecorded: 17000,
      totalDeclared: 17000,
      totalSettled: 4955,
      totalCharges: 45,
      totalUnsettled: 2000,
    },
    dayTotals: {
      '2026-04-01': 7000,
    },
    modeTotals: [
      {
        mode: 'Cash',
        settlesInto: 'Cash in Hand (Shift close)',
        recorded: 10000,
        declared: 10000,
        settled: null,
        charges: null,
        difference: 0,
      },
      {
        mode: 'Card',
        settlesInto: 'Merchant Clearing → Bank',
        recorded: 5000,
        declared: 5000,
        settled: 4955,
        charges: 45,
        difference: 0,
      },
      {
        mode: 'UPI',
        settlesInto: 'Merchant Clearing → Bank',
        recorded: 2000,
        declared: 2000,
        settled: 0,
        charges: 0,
        difference: 2000,
      },
      {
        mode: 'Credit',
        settlesInto: 'Customer ledger',
        recorded: 0,
        declared: null,
        settled: null,
        charges: null,
        difference: null,
      },
      {
        mode: 'OMC card',
        settlesInto: 'OMC Wallet (CMS)',
        recorded: 0,
        declared: null,
        settled: null,
        charges: null,
        difference: null,
      },
    ],
    lines: [
      {
        date: '2026-04-01',
        mode: 'Card',
        terminalId: 't-1',
        terminal: 'HDFC POS 1 · B-101',
        remark: 'Settled 2026-04-02',
        recorded: 5000,
        declared: 5000,
        settled: 4955,
        charges: 45,
        difference: 0,
      },
      {
        date: '2026-04-01',
        mode: 'UPI',
        terminalId: 't-2',
        terminal: 'Paytm QR · QR-201',
        remark: 'Awaiting settlement',
        status: 'pending',
        recorded: 2000,
        declared: 2000,
        settled: 0,
        charges: 0,
        difference: 2000,
      },
    ],
    terminals: [
      { id: 't-1', label: 'HDFC POS 1' },
      { id: 't-2', label: 'Paytm QR' },
    ],
  };
}

describe('PosReconciliationDoc', () => {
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

  it('renders a valid PDF with mode totals and daily terminal lines', async () => {
    const doc = (
      <PosReconciliationDoc
        report={makeReport()}
        filters={{
          period: '01 Apr – 02 Apr 2026',
          settledTo: '02 Apr 2026',
          mode: 'All modes',
          terminal: 'All terminals',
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
