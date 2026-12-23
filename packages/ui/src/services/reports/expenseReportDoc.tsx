import React from 'react';
import { HEAD_NATURE_LABEL, type ExpenseReport } from '@pump/shared';
import { expenseAccountLabel } from './expenseAccountLabel.js';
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
  { header: 'Date', flex: 0.8 },
  { header: 'Head', flex: 2.1 },
  { header: 'Type', flex: 0.9 },
  { header: 'Payee / description', flex: 3.6 },
  { header: 'Funding account', flex: 1.5 },
  { header: 'Amount (₹)', flex: 1.3, align: 'right', mono: true, strong: true },
];

const HEAD_COLS: PCol[] = [
  { header: 'Head', flex: 2.4, strong: true },
  { header: 'Type', flex: 0.9 },
  { header: 'Entries', flex: 0.7, align: 'right', mono: true },
  { header: 'Amount (₹)', flex: 1.4, align: 'right', mono: true },
  { header: 'Share', flex: 0.8, align: 'right', mono: true },
];

const ACCOUNT_COLS: PCol[] = [
  { header: 'Funding account', flex: 1.8, strong: true },
  { header: 'Entries', flex: 0.7, align: 'right', mono: true },
  { header: 'Amount (₹)', flex: 1.4, align: 'right', mono: true },
  { header: 'Share', flex: 0.8, align: 'right', mono: true },
];

/** The register: a band per head (Direct first), each with a subtotal; then Direct, Indirect, Grand. */
export function expenseRows(data: ExpenseReport): PRow[] {
  const rows: PRow[] = [];
  for (const group of data.registerGroups) {
    rows.push({
      kind: 'group',
      label: group.head,
      detail: `${HEAD_NATURE_LABEL[group.type]} · ${group.entries.length} ${
        group.entries.length === 1 ? 'entry' : 'entries'
      }`,
    });
    rows.push(
      ...group.entries.map((entry) => ({
        cells: [
          dShort(entry.date),
          entry.head,
          HEAD_NATURE_LABEL[entry.type],
          entry.payee || '—',
          expenseAccountLabel(entry) || '—',
          amt(entry.amount),
        ],
      })),
    );
    rows.push({
      kind: 'subtotal',
      cells: [`${group.head} subtotal`, '', '', '', '', amt(group.subtotal)],
    });
  }
  rows.push({
    kind: 'subtotal',
    cells: ['Direct expenses', '', '', '', '', amt(data.totals.direct)],
  });
  rows.push({
    kind: 'subtotal',
    cells: ['Indirect expenses', '', '', '', '', amt(data.totals.indirect)],
  });
  rows.push({ kind: 'total', cells: ['Grand total', '', '', '', '', amt(data.totals.grand)] });
  return rows;
}

export const ExpenseReportDoc = ({ data, ctx }: { data: ExpenseReport; ctx: ReportDocContext }) => {
  const filters = data.filters;
  const totalShare = data.totals.grand > 0 ? 100 : 0;
  return (
    <ReportDoc
      frame={{
        ...ctx,
        title: 'EXPENSE REPORT',
        subtitle:
          'What the station spent, on which head, from which Funding Account; direct and indirect costs apart.',
        filters: [
          { label: 'Period', value: filters.period },
          { label: 'Head', value: filters.head },
          { label: 'Type', value: filters.type },
          { label: 'Funding account', value: filters.account },
        ],
        notes: [
          {
            text: 'Office Expenses use the Entry Date. Drawer expenses use the station’s calendar date at shift close. Non-cash own use follows the Business Date.',
          },
          {
            text: 'Payee / description prints the record’s description: Expenses have no payee field today.',
          },
          {
            text: 'Funding account is the Financial Account the money left (Cash in Hand, Petty Cash, bank). Amounts are as recorded; GST on expenses is not split out.',
          },
          {
            text: 'VOIDED Expenses are excluded. Head type is read live; re-classifying a head re-classifies past entries.',
          },
        ],
      }}
      pages={[
        <React.Fragment key="p1">
          <KpiStrip
            items={[
              { l: 'Total expenses', v: rs0(data.totals.grand) },
              { l: 'Direct', v: rs0(data.totals.direct) },
              { l: 'Indirect', v: rs0(data.totals.indirect) },
              { l: 'Direct share', v: pct(data.totals.directShare) },
            ]}
          />
          <SectionTitle>Head-wise register</SectionTitle>
          <PTable cols={COLS} rows={expenseRows(data)} />
          <Columns>
            <Column>
              <SectionTitle>Summary by head</SectionTitle>
              <PTable
                cols={HEAD_COLS}
                rows={[
                  ...data.byHead.map((head) => ({
                    cells: [
                      head.head,
                      HEAD_NATURE_LABEL[head.type],
                      String(head.entries),
                      amt(head.amount),
                      pct(head.share),
                    ],
                  })),
                  {
                    kind: 'subtotal' as const,
                    cells: [
                      'Direct',
                      '',
                      '',
                      amt(data.totals.direct),
                      pct(data.totals.directShare),
                    ],
                  },
                  {
                    kind: 'subtotal' as const,
                    cells: [
                      'Indirect',
                      '',
                      '',
                      amt(data.totals.indirect),
                      pct(data.totals.indirectShare),
                    ],
                  },
                  {
                    kind: 'total' as const,
                    cells: [
                      'Total',
                      '',
                      String(data.totals.entries),
                      amt(data.totals.grand),
                      pct(totalShare),
                    ],
                  },
                ]}
              />
            </Column>
            <Column>
              <SectionTitle>Summary by funding account</SectionTitle>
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
                      String(data.totals.entries),
                      amt(data.totals.grand),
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
