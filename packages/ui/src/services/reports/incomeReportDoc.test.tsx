import { beforeAll, describe, expect, it } from 'vite-plus/test';
import React from 'react';
import path from 'node:path';
import { Font, pdf } from '@react-pdf/renderer';
import type { IncomeReport, IncomeReportEntry } from '@pump/shared';
import { IncomeReportDoc, incomeRows } from './incomeReportDoc.js';

async function streamToBuffer(stream: any): Promise<Buffer> {
  if (Buffer.isBuffer(stream)) return stream;
  const chunks: Buffer[] = [];
  for await (const chunk of stream)
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function pdfText(buf: Buffer): Promise<string> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const document = await getDocument({ data: new Uint8Array(buf) }).promise;
  const pages: string[] = [];
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '));
  }
  return pages.join(' ');
}

const E1: IncomeReportEntry = {
  id: 'i1',
  date: '2026-12-01',
  headId: 'h1',
  head: 'Commission',
  type: 'DIRECT',
  payer: 'IOCL',
  accountId: 'a1',
  account: 'Bank',
  taxable: 1000,
  gstRate: 18,
  gst: 180,
  amount: 1180,
};
const E2: IncomeReportEntry = {
  ...E1,
  id: 'i2',
  date: '2026-12-02',
  payer: 'Pump',
  accountId: 'a2',
  account: 'Cash in Hand',
  taxable: 500,
  gst: 90,
  amount: 590,
};
const E3: IncomeReportEntry = {
  id: 'i3',
  date: '2026-12-03',
  headId: 'h2',
  head: 'Rent from ATM',
  type: 'INDIRECT',
  payer: 'Fresh Mart',
  accountId: 'a2',
  account: 'Cash in Hand',
  taxable: 2000,
  gstRate: 18,
  gst: 360,
  amount: 2360,
};

const SAMPLE_REPORT: IncomeReport = {
  stationId: 'st-1',
  from: '2026-12-01',
  to: '2026-12-31',
  generatedAt: '2026-12-31T06:00:00.000Z',
  filters: {
    period: 'Dec 2026',
    head: 'All heads',
    type: 'All types',
    account: 'All Funding Accounts',
  },
  entries: [E1, E2, E3],
  registerGroups: [
    {
      headId: 'h1',
      head: 'Commission',
      type: 'DIRECT',
      entries: [E1, E2],
      taxable: 1500,
      gst: 270,
      amount: 1770,
      gstRateSummary: 'GST 18%',
    },
    {
      headId: 'h2',
      head: 'Rent from ATM',
      type: 'INDIRECT',
      entries: [E3],
      taxable: 2000,
      gst: 360,
      amount: 2360,
      gstRateSummary: 'GST 18%',
    },
  ],
  byHead: [
    {
      headId: 'h1',
      head: 'Commission',
      type: 'DIRECT',
      entries: 2,
      taxable: 1500,
      gst: 270,
      amount: 1770,
      share: 42.85,
    },
    {
      headId: 'h2',
      head: 'Rent from ATM',
      type: 'INDIRECT',
      entries: 1,
      taxable: 2000,
      gst: 360,
      amount: 2360,
      share: 57.15,
    },
  ],
  byAccount: [
    { accountId: 'a2', account: 'Cash in Hand', entries: 2, amount: 2950, share: 71.38 },
    { accountId: 'a1', account: 'Bank', entries: 1, amount: 1180, share: 28.57 },
  ],
  totals: {
    direct: { taxable: 1500, gst: 270, amount: 1770 },
    indirect: { taxable: 2000, gst: 360, amount: 2360 },
    grand: { taxable: 3500, gst: 630, amount: 4130 },
    taxableAt18Gst: 3500,
    entries: 3,
  },
};

describe('IncomeReportDoc', () => {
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

  it('renders per-head taxable, GST and total subtotals; Direct / Indirect / Grand totals; approved columns', () => {
    const rows = incomeRows(SAMPLE_REPORT);
    expect(rows.filter((row) => row.kind === 'group').map((row: any) => row.label)).toEqual([
      'Commission',
      'Rent from ATM',
    ]);
    const subtotals = rows.filter((row) => row.kind === 'subtotal').map((row: any) => row.cells);
    expect(subtotals).toContainEqual([
      'Commission subtotal',
      '',
      '',
      '',
      '',
      '1,500.00',
      '270.00',
      '1,770.00',
    ]);
    expect(subtotals).toContainEqual([
      'Rent from ATM subtotal',
      '',
      '',
      '',
      '',
      '2,000.00',
      '360.00',
      '2,360.00',
    ]);
    expect(subtotals).toContainEqual([
      'Direct income',
      '',
      '',
      '',
      '',
      '1,500.00',
      '270.00',
      '1,770.00',
    ]);
    expect(subtotals).toContainEqual([
      'Indirect income',
      '',
      '',
      '',
      '',
      '2,000.00',
      '360.00',
      '2,360.00',
    ]);
    expect(rows.find((row) => row.kind === 'total')).toEqual({
      kind: 'total',
      cells: ['Grand total', '', '', '', '', '3,500.00', '630.00', '4,130.00'],
    });
  });

  it('labels mixed-rate heads instead of inferring a rate from only the first entry', () => {
    const mixedRate: IncomeReport = {
      ...SAMPLE_REPORT,
      registerGroups: [
        {
          ...SAMPLE_REPORT.registerGroups[0]!,
          entries: [E1, { ...E2, gstRate: 5 }],
          gstRateSummary: 'mixed GST rates',
        },
      ],
    };
    const group = incomeRows(mixedRate).find((row) => row.kind === 'group');
    expect(group).toMatchObject({ kind: 'group', detail: 'Direct · mixed GST rates' });
  });

  it('compiles a valid PDF document without runtime errors', async () => {
    const doc = (
      <IncomeReportDoc
        data={SAMPLE_REPORT}
        ctx={{
          stationName: 'Sree Lakshmi Fuels',
          generatedAt: SAMPLE_REPORT.generatedAt,
          showLogo: false,
        }}
      />
    );
    const buf = await streamToBuffer(await pdf(doc).toBuffer());
    expect(buf.length).toBeGreaterThan(1000);
    expect(buf.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('prints approved title, filters, KPIs, Summary by head, Funding Account totals, and print-ready empty totals', async () => {
    const render = async (data: IncomeReport): Promise<string> => {
      const doc = (
        <IncomeReportDoc
          data={data}
          ctx={{
            stationName: 'Sree Lakshmi Fuels',
            generatedAt: SAMPLE_REPORT.generatedAt,
            showLogo: false,
          }}
        />
      );
      const buf = await streamToBuffer(await pdf(doc).toBuffer());
      return (await pdfText(buf)).toUpperCase();
    };

    const text = await render(SAMPLE_REPORT);
    expect(text.replace(/\s+/g, '')).toContain('INCOMEREPORT');
    expect(text).toContain('PERIOD');
    expect(text).toContain('DEC 2026');
    expect(text).toContain('HEAD');
    expect(text).toContain('TYPE');
    expect(text).toContain('FUNDING ACCOUNT');
    expect(text).toContain('TOTAL INCOME');
    expect(text).toContain('DIRECT');
    expect(text).toContain('INDIRECT');
    expect(text).toContain('TAXABLE AT 18% GST');
    expect(text).toContain('GST COLLECTED');
    expect(text).toContain('SUMMARY BY HEAD');
    expect(text).toContain('BY FUNDING ACCOUNT');
    expect(text).toContain('CASH IN HAND');
    expect(text).toContain('BANK');

    const emptyText = await render({
      ...SAMPLE_REPORT,
      entries: [],
      registerGroups: [],
      byHead: [],
      byAccount: [],
      totals: {
        direct: { taxable: 0, gst: 0, amount: 0 },
        indirect: { taxable: 0, gst: 0, amount: 0 },
        grand: { taxable: 0, gst: 0, amount: 0 },
        taxableAt18Gst: 0,
        entries: 0,
      },
    });
    expect(emptyText).not.toContain('100.0%');
  });
});
