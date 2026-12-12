import React from 'react';
import { HEAD_NATURE_LABEL, type IncomeReport } from '@pump/shared';
import {
  Column,
  Columns,
  KpiStrip,
  PTable,
  ReportDoc,
  SectionTitle,
  amt,
  dShort,
  pct,
  rs0,
  type PCol,
  type PRow,
  type ReportDocContext,
} from './reportDocKit.js';

const COLS: PCol[] = [
  { header: 'Date', flex: 0.6 },
  { header: 'Head', flex: 1.9 },
  { header: 'Type', flex: 0.7 },
  { header: 'Payer', flex: 3 },
  { header: 'Funding Account', flex: 1.3 },
  { header: 'Taxable (₹)', flex: 1.2, align: 'right', mono: true },
  { header: 'GST (₹)', flex: 1, align: 'right', mono: true },
  { header: 'Amount (₹)', flex: 1.2, align: 'right', mono: true, strong: true },
];

const HEAD_COLS: PCol[] = [
  { header: 'Head', flex: 2.4, strong: true },
  { header: 'Type', flex: 0.9 },
  { header: 'Entries', flex: 0.7, align: 'right', mono: true },
  { header: 'Taxable (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'GST (₹)', flex: 1.1, align: 'right', mono: true },
  { header: 'Amount (₹)', flex: 1.3, align: 'right', mono: true },
];

const ACCOUNT_COLS: PCol[] = [
  { header: 'Funding Account', flex: 1.8, strong: true },
  { header: 'Entries', flex: 0.7, align: 'right', mono: true },
  { header: 'Amount (₹)', flex: 1.4, align: 'right', mono: true },
  { header: 'Share', flex: 0.8, align: 'right', mono: true },
];

const ZERO = { taxable: 0, gst: 0, amount: 0 };

/** The register: a band per head (Direct first), each with a subtotal; then Direct, Indirect, Grand. */
export function incomeRows(data: IncomeReport): PRow[] {
  const rows: PRow[] = [];
  for (const group of data.registerGroups) {
    const rates = [...new Set(group.entries.map((entry) => entry.gstRate))];
    const firstRate = group.entries[0]?.gstRate ?? 0;
    const rateDetail =
      rates.length > 1 ? 'mixed GST rates' : firstRate ? `GST ${firstRate}%` : 'no GST';
    rows.push({
      kind: 'group',
      label: group.head,
      detail: `${HEAD_NATURE_LABEL[group.type]} · ${rateDetail}`,
    });
    rows.push(
      ...group.entries.map((entry) => ({
        cells: [
          dShort(entry.date),
          entry.head,
          HEAD_NATURE_LABEL[entry.type],
          entry.payer || '—',
          entry.account || '—',
          amt(entry.taxable),
          entry.gst ? amt(entry.gst) : '—',
          amt(entry.amount),
        ],
      })),
    );
    rows.push({
      kind: 'subtotal',
      cells: [
        `${group.head} subtotal`,
        '',
        '',
        '',
        '',
        amt(group.taxable),
        amt(group.gst),
        amt(group.amount),
      ],
    });
  }
  const direct = data.totals.direct ?? ZERO;
  const indirect = data.totals.indirect ?? ZERO;
  const grand = data.totals.grand ?? ZERO;
  rows.push({
    kind: 'subtotal',
    cells: [
      'Direct income',
      '',
      '',
      '',
      '',
      amt(direct.taxable),
      amt(direct.gst),
      amt(direct.amount),
    ],
  });
  rows.push({
    kind: 'subtotal',
    cells: [
      'Indirect income',
      '',
      '',
      '',
      '',
      amt(indirect.taxable),
      amt(indirect.gst),
      amt(indirect.amount),
    ],
  });
  rows.push({
    kind: 'total',
    cells: ['Grand total', '', '', '', '', amt(grand.taxable), amt(grand.gst), amt(grand.amount)],
  });
  return rows;
}

export const IncomeReportDoc = ({ data, ctx }: { data: IncomeReport; ctx: ReportDocContext }) => {
  const filters = data.filters;
  const totals = data.totals;
  const totalShare = totals.grand.amount > 0 ? 100 : 0;
  return (
    <ReportDoc
      orientation="landscape"
      frame={{
        ...ctx,
        title: 'INCOME REPORT',
        subtitle:
          'Money the station earned outside fuel and product sales: by head, payer and Funding Account, with GST.',
        filters: [
          { label: 'Period', value: filters.period },
          { label: 'Head', value: filters.head },
          { label: 'Type', value: filters.type },
          { label: 'Funding Account', value: filters.account },
        ],
        notes: [
          {
            text: 'Rows are Income Office Records, dated by their Entry Date (station calendar date); no Shift or Business Day. Customer Collections are not income and are left out.',
          },
          {
            text: 'Taxable and GST are the split frozen when the Income was captured; CGST + SGST + IGST + Cess are summed into GST. Amount is total Income received.',
          },
          {
            text: 'Payer prints the record’s payer; when no payer was recorded, it prints the record’s description.',
          },
          {
            text: 'VOIDED Income is excluded. Head type is read live; re-classifying a head re-classifies past entries.',
          },
        ],
      }}
      pages={[
        <React.Fragment key="p1">
          <KpiStrip
            items={[
              { l: 'Total income', v: rs0(totals.grand.amount) },
              { l: 'Direct', v: rs0(totals.direct.amount) },
              { l: 'Indirect', v: rs0(totals.indirect.amount) },
              { l: 'Taxable at 18% GST', v: rs0(totals.taxableGst) },
              { l: 'GST collected', v: rs0(totals.grand.gst) },
            ]}
          />
          <SectionTitle>Head-wise register</SectionTitle>
          <PTable cols={COLS} rows={incomeRows(data)} />
          <Columns>
            <Column flex={1.6}>
              <SectionTitle>Summary by head</SectionTitle>
              <PTable
                cols={HEAD_COLS}
                rows={[
                  ...data.byHead.map((head) => ({
                    cells: [
                      head.head,
                      HEAD_NATURE_LABEL[head.type],
                      String(head.entries),
                      amt(head.taxable),
                      amt(head.gst),
                      amt(head.amount),
                    ],
                  })),
                  {
                    kind: 'total' as const,
                    cells: [
                      'Total',
                      '',
                      String(totals.entries),
                      amt(totals.grand.taxable),
                      amt(totals.grand.gst),
                      amt(totals.grand.amount),
                    ],
                  },
                ]}
              />
            </Column>
            <Column>
              <SectionTitle>By Funding Account</SectionTitle>
              <PTable
                cols={ACCOUNT_COLS}
                rows={[
                  ...data.byAccount.map((account) => ({
                    cells: [
                      account.account,
                      String(account.entries),
                      amt(account.amount),
                      pct(account.share),
                    ],
                  })),
                  {
                    kind: 'total' as const,
                    cells: [
                      'Total',
                      String(totals.entries),
                      amt(totals.grand.amount),
                      pct(totalShare),
                    ],
                  },
                ]}
              />
            </Column>
          </Columns>
        </React.Fragment>,
      ]}
    />
  );
};
