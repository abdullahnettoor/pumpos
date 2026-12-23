import {
  HEAD_NATURE_LABEL,
  round2,
  type ExpenseReport,
  type ExpenseReportAccountTotal,
  type ExpenseReportEntry,
  type ExpenseReportHeadTotal,
  type ExpenseReportQuery,
  type ExpenseReportRegisterGroup,
  type HeadNature,
} from '@pump/shared';
import type { ExpenseReportSource, ExpenseReportSourceLine } from './ports.js';

export interface ExpenseReportFilterDisplay {
  period?: string;
  headName?: string;
  typeName?: string;
  accountName?: string;
}

const money = (n: number): number => round2(Number.isFinite(n) ? n : 0);
const share = (amount: number, total: number): number =>
  total > 0 ? round2((amount / total) * 100) : 0;
const typeRank = (type: HeadNature): number => (type === 'DIRECT' ? 0 : 1);

function sourceLineOf(line: ExpenseReportSourceLine): ExpenseReportEntry {
  if (line.mode === 'STOCK_OWN_USE')
    return {
      ...line,
      amount: money(line.amount),
      accountId: '',
      account: 'Internal consumption (non-cash)',
    };
  return { ...line, amount: money(line.amount), payee: line.payee ?? '' };
}

function matches(line: ExpenseReportEntry, query: ExpenseReportQuery): boolean {
  if (query.headId && line.headId !== query.headId) return false;
  if (query.type && line.type !== query.type) return false;
  if (query.fundingAccountId && line.accountId !== query.fundingAccountId) return false;
  return true;
}

function sumAmount(entries: ExpenseReportEntry[]): number {
  return money(entries.reduce((total, entry) => total + entry.amount, 0));
}

function groupRegister(entries: ExpenseReportEntry[]): ExpenseReportRegisterGroup[] {
  const groups = new Map<string, ExpenseReportRegisterGroup>();
  for (const entry of entries) {
    let group = groups.get(entry.headId);
    if (!group) {
      group = {
        headId: entry.headId,
        head: entry.head,
        type: entry.type,
        entries: [],
        subtotal: 0,
      };
      groups.set(entry.headId, group);
    }
    group.entries.push(entry);
  }
  for (const group of groups.values()) {
    group.entries.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    group.subtotal = sumAmount(group.entries);
  }
  return [...groups.values()].sort(
    (a, b) =>
      typeRank(a.type) - typeRank(b.type) ||
      a.head.localeCompare(b.head) ||
      a.headId.localeCompare(b.headId),
  );
}

function headTotals(groups: ExpenseReportRegisterGroup[], total: number): ExpenseReportHeadTotal[] {
  return groups.map((group) => ({
    headId: group.headId,
    head: group.head,
    type: group.type,
    entries: group.entries.length,
    amount: group.subtotal,
    share: share(group.subtotal, total),
  }));
}

function accountTotals(entries: ExpenseReportEntry[], total: number): ExpenseReportAccountTotal[] {
  const accounts = new Map<string, { account: string; entries: ExpenseReportEntry[] }>();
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
      const amount = sumAmount(account.entries);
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
  query: ExpenseReportQuery,
  entries: ExpenseReportEntry[],
  display: ExpenseReportFilterDisplay,
): ExpenseReport['filters'] {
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

/** Pure R12 read model: filtered Expenses, per-head subtotals, Direct / Indirect / Grand totals, and Funding Account totals. */
export function composeExpenseReport(
  source: ExpenseReportSource | ExpenseReportSourceLine[],
  query: ExpenseReportQuery,
  generatedAt: string,
  filterDisplay: ExpenseReportFilterDisplay = {},
): ExpenseReport {
  const sourceEntries = (Array.isArray(source) ? source : source.entries).map(sourceLineOf);
  const periodEntries = sourceEntries.filter(
    (entry) => entry.date >= query.from && entry.date <= query.to,
  );
  const filteredEntries = periodEntries.filter((entry) => matches(entry, query));
  const filteredSorted = [...filteredEntries].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
  const registerGroups = groupRegister(filteredSorted);
  const grand = sumAmount(filteredSorted);
  const direct = sumAmount(filteredSorted.filter((entry) => entry.type === 'DIRECT'));
  const indirect = sumAmount(filteredSorted.filter((entry) => entry.type === 'INDIRECT'));
  const byHead = headTotals(registerGroups, grand);
  const byAccount = accountTotals(filteredSorted, grand);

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
      direct,
      indirect,
      grand,
      entries: filteredSorted.length,
      directShare: share(direct, grand),
      indirectShare: share(indirect, grand),
    },
  };
}
