import React from 'react';
import { StyleSheet, Text, View } from '@react-pdf/renderer';
import type { LedgerReportData, LedgerSection } from '@pump/shared';
import {
  C,
  KpiStrip,
  PTable,
  ReportDoc,
  SectionTitle,
  rs0,
  s,
  type PCol,
  type ReportDocContext,
} from './reportDocKit.js';
import { ledgerClosing, ledgerRows, sum } from './ledgerReportDocModel.js';

const ledgerStyles = StyleSheet.create({
  caption: { color: C.faint },
  spacer: { height: 8 },
});

const colsOf = (l: LedgerSection): PCol[] => [
  { header: 'Date', flex: 0.8 },
  { header: 'Voucher no', flex: 1.15, mono: true },
  { header: 'Particulars', flex: 3.3 },
  { header: `${l.columns.debit} (₹)`, flex: 1.3, align: 'right', mono: true },
  ...(l.columns.credit
    ? [{ header: `${l.columns.credit} (₹)`, flex: 1.3, align: 'right' as const, mono: true }]
    : []),
  { header: `${l.columns.balance} (₹)`, flex: 1.45, align: 'right', mono: true, strong: true },
];

const LedgerPage = ({ l }: { l: LedgerSection }) => {
  const debit = l.totals?.debit ?? sum(l.rows, (r) => r.debit ?? 0);
  const credit = l.totals?.credit ?? sum(l.rows, (r) => r.credit ?? 0);
  return (
    <>
      <SectionTitle>{`${l.kind} ledger — ${l.name}`}</SectionTitle>
      <Text style={s.sub}>
        {`${l.descriptor} · ${l.period}  `}
        <Text style={ledgerStyles.caption}>{l.caption}</Text>
      </Text>
      <KpiStrip
        items={[
          { l: l.openingLabel, v: rs0(l.opening) },
          { l: l.columns.debit, v: rs0(debit) },
          ...(l.columns.credit ? [{ l: l.columns.credit, v: rs0(credit) }] : []),
          { l: `Closing · ${l.columns.balance}`, v: rs0(ledgerClosing(l)) },
        ]}
      />
      <View style={ledgerStyles.spacer} />
      <PTable cols={colsOf(l)} rows={ledgerRows(l)} />
    </>
  );
};

export const LedgerReportDoc = ({
  data,
  ctx,
}: {
  data: LedgerReportData;
  ctx: ReportDocContext;
}) => {
  const f = data.filters;
  return (
    <ReportDoc
      frame={{
        ...ctx,
        title: 'LEDGER REPORT',
        subtitle:
          'Every entry on one ledger with its running balance: a money account, a customer or supplier, or an expense / income head.',
        filters: [
          { label: 'Ledger type', value: f.ledgerType },
          { label: 'Ledger', value: f.ledger },
          { label: 'Period', value: f.period },
        ],
        notes: [
          {
            text: 'Money accounts (Cash in Hand, Petty Cash, Bank, Merchant Clearing, OMC Wallet, Owner) list the Ledger Entries of that Financial Account; In raises the balance, Out lowers it, as in the Cash Book.',
          },
          {
            text: 'Party ledgers read customer_transactions / supplier_transactions: customer Debit = credit sale or adjustment, Credit = collection; supplier Credit = purchase, Debit = payment. Single-entry: no contra account is posted.',
          },
          {
            text: 'An expense or income head has no account of its own: its ledger is the period’s Expenses (or Income) of that head, with a running total from the start of the financial year (01 Apr).',
          },
          { text: 'Voucher no prints the document number when the source records one.' },
        ],
      }}
      pages={data.ledgers.map((l) => (
        <LedgerPage key={l.name} l={l} />
      ))}
    />
  );
};
