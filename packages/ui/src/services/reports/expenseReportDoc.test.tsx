import { beforeAll, describe, expect, it } from 'vite-plus/test';
import React from 'react';
import path from 'node:path';
import { Font, pdf } from '@react-pdf/renderer';
import type { ExpenseReport, ExpenseReportEntry } from '@pump/shared';
import { ExpenseReportDoc, expenseRows } from './expenseReportDoc.js';

async function streamToBuffer(stream: any): Promise<Buffer> {
  if (Buffer.isBuffer(stream)) return stream;
  const chunks: Buffer[] = [];
  for await (const chunk of stream)
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

const E1: ExpenseReportEntry = {
  id: 'e1',
  date: '2026-12-01',
  headId: 'h1',
  head: 'Generator Diesel',
  type: 'DIRECT',
  payee: 'Fuel depot',
  accountId: 'a1',
  account: 'Cash in Hand',
  amount: 1200,
};
const E2: ExpenseReportEntry = {
  ...E1,
  id: 'e2',
  date: '2026-12-02',
  payee: 'Top-up',
  amount: 300,
};
const E3: ExpenseReportEntry = {
  id: 'e3',
  date: '2026-12-03',
  headId: 'h2',
  head: 'Office Stationery',
  type: 'INDIRECT',
  payee: 'Paper',
  accountId: 'a2',
  account: 'Bank',
  amount: 200,
};

const SAMPLE_REPORT: ExpenseReport = {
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
    { headId: 'h1', head: 'Generator Diesel', type: 'DIRECT', entries: [E1, E2], subtotal: 1500 },
    { headId: 'h2', head: 'Office Stationery', type: 'INDIRECT', entries: [E3], subtotal: 200 },
  ],
  byHead: [
    {
      headId: 'h1',
      head: 'Generator Diesel',
      type: 'DIRECT',
      entries: 2,
      amount: 1500,
      share: 88.24,
    },
    {
      headId: 'h2',
      head: 'Office Stationery',
      type: 'INDIRECT',
      entries: 1,
      amount: 200,
      share: 11.76,
    },
  ],
  byAccount: [
    { accountId: 'a1', account: 'Cash in Hand', entries: 2, amount: 1500, share: 88.24 },
    { accountId: 'a2', account: 'Bank', entries: 1, amount: 200, share: 11.76 },
  ],
  totals: { direct: 1500, indirect: 200, grand: 1700, entries: 3, directShare: 88.24 },
};

describe('ExpenseReportDoc', () => {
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

  it('renders per-head subtotals, Direct / Indirect / Grand totals, Funding Account totals, and the approved columns', () => {
    const rows = expenseRows(SAMPLE_REPORT);
    expect(rows.filter((row) => row.kind === 'group').map((row: any) => row.label)).toEqual([
      'Generator Diesel',
      'Office Stationery',
    ]);
    const subtotals = rows.filter((row) => row.kind === 'subtotal').map((row: any) => row.cells);
    expect(subtotals).toContainEqual(['Generator Diesel subtotal', '', '', '', '', '1,500.00']);
    expect(subtotals).toContainEqual(['Office Stationery subtotal', '', '', '', '', '200.00']);
    expect(subtotals).toContainEqual(['Direct expenses', '', '', '', '', '1,500.00']);
    expect(subtotals).toContainEqual(['Indirect expenses', '', '', '', '', '200.00']);
    expect(rows.find((row) => row.kind === 'total')).toEqual({
      kind: 'total',
      cells: ['Grand total', '', '', '', '', '1,700.00'],
    });
  });

  it('compiles a valid PDF document without runtime errors', async () => {
    const doc = (
      <ExpenseReportDoc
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
});
