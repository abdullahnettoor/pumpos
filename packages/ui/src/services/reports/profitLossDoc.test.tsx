import React from 'react';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vite-plus/test';
import { Font, pdf } from '@react-pdf/renderer';
import type { ProfitLossLine, ProfitLossStatementReport } from '@pump/shared';
import { ProfitLossDoc, profitLossRows, tradingRows } from './profitLossDoc.js';

async function streamToBuffer(stream: any): Promise<Buffer> {
  if (Buffer.isBuffer(stream)) return stream;
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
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

const mk = (
  id: string,
  label: string,
  now: number,
  prev: number,
  detail?: string,
): ProfitLossLine => {
  const change = Math.round((now - prev) * 100) / 100;
  const changePct = prev !== 0 ? Math.round((change / Math.abs(prev)) * 10000) / 100 : null;
  return detail
    ? { id, label, detail, now, prev, change, changePct }
    : {
        id,
        label,
        now,
        prev,
        change,
        changePct,
      };
};

const SAMPLE_REPORT: ProfitLossStatementReport = {
  stationId: '22222222-2222-4222-8222-222222222222',
  stationName: 'Sree Lakshmi Fuels',
  from: '2026-10-01',
  to: '2026-10-31',
  previousFrom: '2026-09-01',
  previousTo: '2026-09-30',
  periods: { now: 'Oct 2026', prev: 'Sep 2026' },
  filters: {
    period: '1–31 Oct 2026',
    compare: '1–30 Sep 2026',
    station: 'Sree Lakshmi Fuels',
  },
  hasPreview: false,
  previewDates: [],
  revenue: {
    fuel: [mk('rev:ms', 'Petrol (MS)', 100000, 80000, '1,000 L')],
    products: [mk('rev:oil', 'Engine Oil 1L', 10000, 5000, '20 Nos')],
  },
  costOfSales: {
    fuel: [mk('cogs:ms', 'Petrol (MS)', 96000, 76800)],
    products: [mk('cogs:oil', 'Engine Oil 1L', 8000, 4000)],
  },
  otherIncome: [mk('inc:rent', 'Shop Rent', 15000, 12000)],
  directExpenses: [mk('dir:power', 'Generator Diesel', 2000, 1500)],
  indirectExpenses: [mk('ind:salary', 'Staff Salary', 5000, 5000)],
  totals: {
    fuelRev: mk('t:fr', 'Fuel sales', 100000, 80000),
    prodRev: mk('t:pr', 'Product sales', 10000, 5000),
    revenue: mk('t:r', 'Total revenue', 110000, 85000),
    fuelCost: mk('t:fc', 'Fuel cost of sales', 96000, 76800),
    prodCost: mk('t:pc', 'Product cost of sales', 8000, 4000),
    cost: mk('t:c', 'Total cost of sales', 104000, 80800),
    gross: mk('t:g', 'Gross profit', 6000, 4200),
    income: mk('t:i', 'Total other income', 15000, 12000),
    direct: mk('t:d', 'Direct expenses', 2000, 1500),
    indirect: mk('t:in', 'Indirect expenses', 5000, 5000),
    expenses: mk('t:e', 'Total expenses', 7000, 6500),
    net: mk('t:n', 'Net profit', 14000, 9700),
    grossMargin: { label: 'Gross margin %', nowPct: 5.45, prevPct: 4.94, ptsChange: 0.51 },
    netMargin: {
      label: 'Net profit % (of revenue)',
      nowPct: 12.73,
      prevPct: 11.41,
      ptsChange: 1.32,
    },
  },
  generatedAt: '2026-10-31T18:00:00.000Z',
};

describe('ProfitLossDoc (R16)', () => {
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

  it('builds Trading and Gross-to-Net rows with exact totals and margins', () => {
    const trading = tradingRows(SAMPLE_REPORT);
    expect(trading.find((r) => r.kind === 'group' && r.label === 'Revenue')).toBeTruthy();
    expect(trading.find((r) => r.kind === 'group' && r.label === 'Cost of sales')).toBeTruthy();
    expect(trading[trading.length - 1]).toMatchObject({
      highlight: 'muted',
      cells: ['Gross margin %', '5.45%', '4.94%', { text: '+0.51 pts' }, ''],
    });

    const pnl = profitLossRows(SAMPLE_REPORT);
    expect(pnl[0]).toMatchObject({ kind: 'lead' });
    expect(pnl.find((r) => r.kind === 'group' && r.label === 'Direct expenses')).toBeTruthy();
    expect(pnl.find((r) => r.kind === 'group' && r.label === 'Indirect expenses')).toBeTruthy();
    expect(pnl[pnl.length - 1]).toMatchObject({
      highlight: 'muted',
      cells: ['Net profit % (of revenue)', '12.73%', '11.41%', { text: '+1.32 pts' }, ''],
    });
  });

  it('compiles a valid PDF with approved title, KPIs, sections, and preview note when open days exist', async () => {
    const withPreview: ProfitLossStatementReport = {
      ...SAMPLE_REPORT,
      hasPreview: true,
      previewDates: ['2026-10-31'],
    };
    const doc = (
      <ProfitLossDoc
        data={withPreview}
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

    const text = (await pdfText(buf)).toUpperCase();
    expect(text).toContain('PROFIT');
    expect(text).toContain('TRADING');
    expect(text).toContain('GROSS PROFIT TO NET PROFIT');
    expect(text).toContain('DIRECT EXPENSES');
    expect(text).toContain('INDIRECT EXPENSES');
    expect(text).toContain('PREVIEW');
  });
});
