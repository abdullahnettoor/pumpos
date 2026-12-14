import {
  HEAD_NATURE_LABEL,
  round2,
  type HeadNature,
  type IncomeReport,
  type IncomeReportAccountTotal,
  type IncomeReportEntry,
  type IncomeReportHeadTotal,
  type IncomeReportMoneyTotal,
  type IncomeReportQuery,
  type IncomeReportRegisterGroup,
} from '@pump/shared';
import type { IncomeReportSource, IncomeReportSourceLine } from './ports.js';

export interface IncomeReportFilterDisplay {
  period?: string;
  headName?: string;
  typeName?: string;
  accountName?: string;
}

const money = (n: number): number => round2(Number.isFinite(n) ? n : 0);
const share = (amount: number, total: number): number =>
  total > 0 ? round2((amount / total) * 100) : 0;
const typeRank = (type: HeadNature): number => (type === 'DIRECT' ? 0 : 1);

function sourceLineOf(line: IncomeReportSourceLine): IncomeReportEntry {
  return {
    ...line,
    payer: line.payer ?? '',
    taxable: money(line.taxable),
    gstRate: money(line.gstRate),
    gst: money(line.gst),
    amount: money(line.amount),
  };
}

function matches(line: IncomeReportEntry, query: IncomeReportQuery): boolean {
  if (query.headId && line.headId !== query.headId) return false;
  if (query.type && line.type !== query.type) return false;
  if (query.fundingAccountId && line.accountId !== query.fundingAccountId) return false;
  return true;
}

function sumField(entries: IncomeReportEntry[], field: 'taxable' | 'gst' | 'amount'): number {
  return money(entries.reduce((total, entry) => total + entry[field], 0));
}

function moneyTotals(entries: IncomeReportEntry[]): IncomeReportMoneyTotal {
  return {
    taxable: sumField(entries, 'taxable'),
    gst: sumField(entries, 'gst'),
    amount: sumField(entries, 'amount'),
  };
}

function gstRateSummary(entries: IncomeReportEntry[]): string {
  const rates = [...new Set(entries.map((entry) => entry.gstRate))];
  if (rates.length > 1) return 'mixed GST rates';
  const rate = rates[0] ?? 0;
  if (rate > 0) return `GST ${rate}%`;
  return entries.some((entry) => entry.gst > 0) ? 'GST output · no GST rate' : 'no GST';
}

function groupRegister(entries: IncomeReportEntry[]): IncomeReportRegisterGroup[] {
  const groups = new Map<string, IncomeReportRegisterGroup>();
  for (const entry of entries) {
    let group = groups.get(entry.headId);
    if (!group) {
      group = {
        headId: entry.headId,
        head: entry.head,
        type: entry.type,
        entries: [],
        taxable: 0,
        gst: 0,
        amount: 0,
        gstRateSummary: 'no GST',
      };
      groups.set(entry.headId, group);
    }
    group.entries.push(entry);
  }
  for (const group of groups.values()) {
    group.entries.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    Object.assign(group, moneyTotals(group.entries));
    group.gstRateSummary = gstRateSummary(group.entries);
  }
  return [...groups.values()].sort(
    (a, b) =>
      typeRank(a.type) - typeRank(b.type) ||
      a.head.localeCompare(b.head) ||
      a.headId.localeCompare(b.headId),
  );
}

function headTotals(groups: IncomeReportRegisterGroup[], total: number): IncomeReportHeadTotal[] {
  return groups.map((group) => ({
    headId: group.headId,
    head: group.head,
    type: group.type,
    entries: group.entries.length,
    taxable: group.taxable,
    gst: group.gst,
    amount: group.amount,
    share: share(group.amount, total),
  }));
}

function accountTotals(entries: IncomeReportEntry[], total: number): IncomeReportAccountTotal[] {
  const accounts = new Map<string, { account: string; entries: IncomeReportEntry[] }>();
  for (const entry of entries) {
    let account = accounts.get(entry.accountId);
    if (!account) {
      account = { account: entry.account, entries: [] };
      accounts.set(entry.accountId, account);
    }
    account.entries.push(entry);
  }
  return [...accounts.entries()]
    .map(([accountId, account]) => {
      const amount = sumField(account.entries, 'amount');
      return {
        accountId,
        account: account.account,
        entries: account.entries.length,
        amount,
        share: share(amount, total),
      };
    })
    .sort(
      (a, b) =>
        b.amount - a.amount ||
        a.account.localeCompare(b.account) ||
        a.accountId.localeCompare(b.accountId),
    );
}

function filtersFor(
  query: IncomeReportQuery,
  entries: IncomeReportEntry[],
  display: IncomeReportFilterDisplay,
): IncomeReport['filters'] {
  const selectedHead = query.headId
    ? entries.find((entry) => entry.headId === query.headId)?.head
    : undefined;
  const selectedAccount = query.fundingAccountId
    ? entries.find((entry) => entry.accountId === query.fundingAccountId)?.account
    : undefined;
  return {
    period: display.period ?? `${query.from} to ${query.to}`,
    head: display.headName ?? selectedHead ?? (query.headId ? 'Selected head' : 'All heads'),
    type: display.typeName ?? (query.type ? HEAD_NATURE_LABEL[query.type] : 'All types'),
    account:
      display.accountName ??
      selectedAccount ??
      (query.fundingAccountId ? 'Selected Funding Account' : 'All Funding Accounts'),
  };
}

/** Pure R13 read model: filtered Income, per-head subtotals, Direct / Indirect / Grand totals, Funding Account totals. */
export function composeIncomeReport(
  source: IncomeReportSource | IncomeReportSourceLine[],
  query: IncomeReportQuery,
  generatedAt: string,
  filterDisplay: IncomeReportFilterDisplay = {},
): IncomeReport {
  const sourceEntries = (Array.isArray(source) ? source : source.entries).map(sourceLineOf);
  const periodEntries = sourceEntries.filter(
    (entry) => entry.date >= query.from && entry.date <= query.to,
  );
  const filteredEntries = periodEntries.filter((entry) => matches(entry, query));
  const filteredSorted = [...filteredEntries].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
  const registerGroups = groupRegister(filteredSorted);
  const grandTotals = moneyTotals(filteredSorted);
  const directTotals = moneyTotals(filteredSorted.filter((entry) => entry.type === 'DIRECT'));
  const indirectTotals = moneyTotals(filteredSorted.filter((entry) => entry.type === 'INDIRECT'));
  const taxableAt18Gst = sumField(
    filteredSorted.filter((entry) => entry.gstRate === 18),
    'taxable',
  );
  const byHead = headTotals(registerGroups, grandTotals.amount);
  const byAccount = accountTotals(filteredSorted, grandTotals.amount);

  return {
    stationId: query.stationId,
    from: query.from,
    to: query.to,
    generatedAt,
    filters: filtersFor(query, periodEntries, filterDisplay),
    entries: filteredSorted,
    registerGroups,
    byHead,
    byAccount,
    totals: {
      direct: directTotals,
      indirect: indirectTotals,
      grand: grandTotals,
      taxableAt18Gst,
      entries: filteredSorted.length,
    },
  };
}
