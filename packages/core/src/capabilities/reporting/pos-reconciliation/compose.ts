import {
  POS_MODES,
  isTwoLevelVarianceSnapshot,
  num,
  round2,
  settlesToAccount,
  type PosMode,
  type PosReconciliationFilters,
  type PosReconciliationLine,
  type PosReconciliationModeTotal,
  type PosReconciliationReport,
  type PosReconciliationSummary,
} from '@pump/shared';
import type { PosReconciliationSource } from './ports.js';

const EPSILON = 0.005;

const SETTLES_INTO: Record<PosMode, string> = {
  Cash: 'Cash in Hand (Shift close)',
  Card: 'Merchant Clearing → Bank',
  UPI: 'Merchant Clearing → Bank',
  Credit: 'Customer ledger',
  'OMC card': 'OMC Wallet (CMS)',
};

interface SettlementTranche {
  entryDate: string;
  settled: number;
  charges: number;
}

function addToTranches(
  tranchesByAccount: Map<string, Map<string, SettlementTranche>>,
  accountId: string,
  entryDate: string,
  settledDelta: number,
  chargesDelta: number,
): void {
  let byDate = tranchesByAccount.get(accountId);
  if (!byDate) {
    byDate = new Map();
    tranchesByAccount.set(accountId, byDate);
  }
  const cur = byDate.get(entryDate) ?? { entryDate, settled: 0, charges: 0 };
  cur.settled = round2(cur.settled + settledDelta);
  cur.charges = round2(cur.charges + chargesDelta);
  byDate.set(entryDate, cur);
}

function allocateFromTranches(
  tranches: SettlementTranche[],
  lineDate: string,
  targetGross: number,
  includeCharges: boolean,
): { settled: number; charges: number; settledDate: string | null } {
  if (tranches.length === 0 || targetGross <= EPSILON) {
    return { settled: 0, charges: 0, settledDate: null };
  }

  let remainingNeeded = targetGross;
  let totalSettled = 0;
  let totalCharges = 0;
  let settledDate: string | null = null;

  for (const tranche of tranches) {
    if (tranche.entryDate < lineDate) continue;
    const availCharges = includeCharges ? tranche.charges : 0;
    const availGross = round2(tranche.settled + availCharges);
    if (availGross <= EPSILON) continue;

    if (availGross <= remainingNeeded + EPSILON) {
      totalSettled = round2(totalSettled + tranche.settled);
      totalCharges = round2(totalCharges + availCharges);
      remainingNeeded = round2(remainingNeeded - availGross);
      tranche.settled = 0;
      if (includeCharges) tranche.charges = 0;
      settledDate = tranche.entryDate;
      if (remainingNeeded <= EPSILON) break;
    } else {
      const takeCharges = includeCharges ? Math.min(tranche.charges, remainingNeeded) : 0;
      const takeSettled = Math.min(tranche.settled, round2(remainingNeeded - takeCharges));
      tranche.charges = round2(tranche.charges - takeCharges);
      tranche.settled = round2(tranche.settled - takeSettled);
      totalSettled = round2(totalSettled + takeSettled);
      totalCharges = round2(totalCharges + takeCharges);
      settledDate = tranche.entryDate;
      break;
    }
  }

  return { settled: totalSettled, charges: totalCharges, settledDate };
}

function sumOrNull(values: (number | null)[]): number | null {
  if (values.every((v) => v === null)) return null;
  return round2(values.reduce<number>((acc, v) => acc + (v ?? 0), 0));
}

interface DayTerminalAgg {
  terminalId: string;
  terminalLabel: string;
  clearingAccountId: string | null;
  cardAmount: number;
  upiAmount: number;
  batchRefs: string[];
}

function resolveClearingTranches(
  clearingAccountId: string | null,
  tranchesByAccount: Map<string, SettlementTranche[]>,
  fallbackClearingAccountIds: string[],
): SettlementTranche[] {
  if (clearingAccountId) {
    return tranchesByAccount.get(clearingAccountId) ?? [];
  }
  for (const id of fallbackClearingAccountIds) {
    const tranches = tranchesByAccount.get(id);
    if (tranches && tranches.some((t) => t.settled > EPSILON || t.charges > EPSILON)) {
      return tranches;
    }
  }
  return [];
}

function buildDigitalModeLines(params: {
  date: string;
  mode: 'Card' | 'UPI';
  recorded: number;
  terms: DayTerminalAgg[];
  getAmount: (t: DayTerminalAgg) => number;
  includeCharges: boolean;
  tranchesByAccount: Map<string, SettlementTranche[]>;
  fallbackClearingAccountIds: string[];
}): PosReconciliationLine[] {
  const {
    date,
    mode,
    recorded,
    terms,
    getAmount,
    includeCharges,
    tranchesByAccount,
    fallbackClearingAccountIds,
  } = params;

  const activeTerms = terms.filter((t) => getAmount(t) > EPSILON);
  const out: PosReconciliationLine[] = [];

  if (activeTerms.length > 0) {
    const totalDeclared = activeTerms.reduce((s, t) => s + getAmount(t), 0);
    let remainingRecorded = recorded;
    activeTerms.forEach((t, idx) => {
      const amount = getAmount(t);
      const rec =
        idx === activeTerms.length - 1
          ? round2(remainingRecorded)
          : totalDeclared > 0
            ? round2((recorded * amount) / totalDeclared)
            : 0;
      remainingRecorded = round2(remainingRecorded - rec);
      const tranches = resolveClearingTranches(
        t.clearingAccountId,
        tranchesByAccount,
        fallbackClearingAccountIds,
      );
      const alloc = allocateFromTranches(tranches, date, amount, includeCharges);
      const diff = round2(amount - alloc.settled - alloc.charges);
      const batchNote = t.batchRefs.length > 0 ? ` · ${t.batchRefs.join(', ')}` : '';
      out.push({
        date,
        mode,
        terminalId: t.terminalId,
        terminal: `${t.terminalLabel}${batchNote}`,
        remark:
          diff < EPSILON
            ? alloc.settledDate
              ? `Settled ${alloc.settledDate}`
              : 'Settled'
            : alloc.settled > EPSILON
              ? 'Partially settled'
              : 'Awaiting settlement',
        status: diff >= EPSILON ? (alloc.settled > EPSILON ? 'difference' : 'pending') : undefined,
        recorded: rec,
        declared: amount,
        settled: alloc.settled,
        charges: alloc.charges,
        difference: diff,
      });
    });
    return out;
  }

  if (recorded > EPSILON) {
    const tranches = resolveClearingTranches(null, tranchesByAccount, fallbackClearingAccountIds);
    const alloc = allocateFromTranches(tranches, date, recorded, includeCharges);
    const diff = round2(recorded - alloc.settled - alloc.charges);
    out.push({
      date,
      mode,
      terminalId: null,
      terminal: 'Unassigned terminal',
      remark:
        diff < EPSILON
          ? alloc.settledDate
            ? `Settled ${alloc.settledDate}`
            : 'Settled'
          : alloc.settled > EPSILON
            ? 'Partially settled'
            : 'No terminal handover entry',
      status: diff >= EPSILON ? (alloc.settled > EPSILON ? 'difference' : 'pending') : undefined,
      recorded,
      declared: null,
      settled: alloc.settled,
      charges: alloc.charges,
      difference: diff,
    });
  }

  return out;
}

export function composePosReconciliationReport(
  source: PosReconciliationSource,
  meta: {
    stationId: string;
    from: string;
    to: string;
    settledTo: string;
    generatedAt: string;
  },
  filters: PosReconciliationFilters = {},
): PosReconciliationReport {
  // 1. Aggregate shift sales by mode per business date.
  const daySales = new Map<
    string,
    {
      cashRecorded: number;
      cashDeclared: number | null;
      cardRecorded: number;
      upiRecorded: number;
      creditRecorded: number;
      omcRecorded: number;
    }
  >();

  for (const s of source.shifts) {
    const snap = s.snapshot ?? {};
    const cur = daySales.get(s.businessDate) ?? {
      cashRecorded: 0,
      cashDeclared: null,
      cardRecorded: 0,
      upiRecorded: 0,
      creditRecorded: 0,
      omcRecorded: 0,
    };
    const cash = num(snap.payments?.cash ?? snap.reconciliation?.cashSales);
    const card = num(snap.payments?.card);
    const upi = num(snap.payments?.upi);
    const credit = num(snap.payments?.credit ?? snap.creditSalesTotal);
    const omc = num(snap.payments?.omcCard);

    cur.cashRecorded = round2(cur.cashRecorded + cash);
    cur.cardRecorded = round2(cur.cardRecorded + card);
    cur.upiRecorded = round2(cur.upiRecorded + upi);
    cur.creditRecorded = round2(cur.creditRecorded + credit);
    cur.omcRecorded = round2(cur.omcRecorded + omc);

    if (
      isTwoLevelVarianceSnapshot(snap) &&
      Array.isArray(snap.drawers) &&
      snap.drawers.length > 0
    ) {
      let shiftCashDeclared = 0;
      for (const d of snap.drawers) {
        shiftCashDeclared = round2(
          shiftCashDeclared +
            num(d.cashHandedOver) +
            num(d.cashDrops) +
            num(d.closeCashDrops) -
            num(d.openingFloat),
        );
      }
      cur.cashDeclared = round2((cur.cashDeclared ?? 0) + shiftCashDeclared);
    }

    daySales.set(s.businessDate, cur);
  }

  // 2. Aggregate handover terminal entries per (date, terminalId).
  const dayTerminals = new Map<string, Map<string, DayTerminalAgg>>();

  for (const e of source.terminalEntries) {
    let byTerm = dayTerminals.get(e.businessDate);
    if (!byTerm) {
      byTerm = new Map();
      dayTerminals.set(e.businessDate, byTerm);
    }
    const existing = byTerm.get(e.terminalId) ?? {
      terminalId: e.terminalId,
      terminalLabel: e.terminalLabel,
      clearingAccountId: e.clearingAccountId,
      cardAmount: 0,
      upiAmount: 0,
      batchRefs: [],
    };
    existing.cardAmount = round2(existing.cardAmount + num(e.cardAmount));
    existing.upiAmount = round2(existing.upiAmount + num(e.upiAmount));
    if (e.batchRef && !existing.batchRefs.includes(e.batchRef)) {
      existing.batchRefs.push(e.batchRef);
    }
    byTerm.set(e.terminalId, existing);
  }

  // 3. Build chronological settlement tranches per MERCHANT_CLEARING account and CMS (OMC Wallet).
  const clearingTranchesMap = new Map<string, Map<string, SettlementTranche>>();
  const cmsTranchesMap = new Map<string, SettlementTranche>();

  for (const st of source.settlements) {
    if (st.entryDate < meta.from || st.entryDate > meta.settledTo) continue;
    if (st.accountType === 'CMS' && st.sourceType === 'SALE_OMC') {
      const cur = cmsTranchesMap.get(st.entryDate) ?? {
        entryDate: st.entryDate,
        settled: 0,
        charges: 0,
      };
      cur.settled = round2(cur.settled + num(st.amount));
      cmsTranchesMap.set(st.entryDate, cur);
      continue;
    }
    if (st.accountType === 'MERCHANT_CLEARING') {
      if (st.sourceType === 'SETTLEMENT') {
        addToTranches(clearingTranchesMap, st.accountId, st.entryDate, num(st.amount), 0);
      } else if (st.sourceType === 'BANK_CHARGE') {
        addToTranches(clearingTranchesMap, st.accountId, st.entryDate, 0, num(st.amount));
      }
    }
  }

  const tranchesByAccount = new Map<string, SettlementTranche[]>();
  for (const [accountId, byDate] of clearingTranchesMap.entries()) {
    tranchesByAccount.set(
      accountId,
      [...byDate.values()].sort((a, b) => a.entryDate.localeCompare(b.entryDate)),
    );
  }
  const cmsTranches = [...cmsTranchesMap.values()].sort((a, b) =>
    a.entryDate.localeCompare(b.entryDate),
  );
  const fallbackClearingAccountIds = [...tranchesByAccount.keys()];

  // 4. Build lines per date in chronological order so FIFO settlement allocation is deterministic.
  const allDates = [...new Set([...daySales.keys(), ...dayTerminals.keys()])].sort();
  const rawLines: PosReconciliationLine[] = [];

  for (const date of allDates) {
    const sales = daySales.get(date) ?? {
      cashRecorded: 0,
      cashDeclared: null,
      cardRecorded: 0,
      upiRecorded: 0,
      creditRecorded: 0,
      omcRecorded: 0,
    };
    const terms = [...(dayTerminals.get(date)?.values() ?? [])].sort((a, b) =>
      a.terminalLabel.localeCompare(b.terminalLabel),
    );

    if (sales.cashRecorded > EPSILON || sales.cashDeclared !== null) {
      const cashDiff =
        sales.cashDeclared !== null ? round2(sales.cashDeclared - sales.cashRecorded) : null;
      rawLines.push({
        date,
        mode: 'Cash',
        terminalId: null,
        terminal: 'Shift drawers',
        remark:
          cashDiff === null
            ? undefined
            : Math.abs(cashDiff) < EPSILON
              ? 'Tallied at Handover'
              : cashDiff < 0
                ? 'Short at Handover'
                : 'Excess at Handover',
        status: cashDiff !== null && Math.abs(cashDiff) >= EPSILON ? 'difference' : undefined,
        recorded: sales.cashRecorded,
        declared: sales.cashDeclared,
        settled: null,
        charges: null,
        difference: cashDiff,
      });
    }

    rawLines.push(
      ...buildDigitalModeLines({
        date,
        mode: 'Card',
        recorded: sales.cardRecorded,
        terms,
        getAmount: (t) => t.cardAmount,
        includeCharges: true,
        tranchesByAccount,
        fallbackClearingAccountIds,
      }),
    );

    rawLines.push(
      ...buildDigitalModeLines({
        date,
        mode: 'UPI',
        recorded: sales.upiRecorded,
        terms,
        getAmount: (t) => t.upiAmount,
        includeCharges: false,
        tranchesByAccount,
        fallbackClearingAccountIds,
      }),
    );

    if (sales.creditRecorded > EPSILON) {
      rawLines.push({
        date,
        mode: 'Credit',
        terminalId: null,
        terminal: 'Customer ledger',
        remark: 'Receivable (Sundry Debtors)',
        recorded: sales.creditRecorded,
        declared: null,
        settled: null,
        charges: null,
        difference: null,
      });
    }

    if (sales.omcRecorded > EPSILON) {
      const alloc = allocateFromTranches(cmsTranches, date, sales.omcRecorded, false);
      const diff = round2(sales.omcRecorded - alloc.settled - alloc.charges);
      rawLines.push({
        date,
        mode: 'OMC card',
        terminalId: null,
        terminal: 'OMC Wallet (CMS)',
        remark:
          diff < EPSILON
            ? alloc.settledDate
              ? `Credited to CMS ${alloc.settledDate}`
              : 'Credited to CMS'
            : 'Awaiting OMC settlement',
        status: diff >= EPSILON ? (alloc.settled > EPSILON ? 'difference' : 'pending') : undefined,
        recorded: sales.omcRecorded,
        declared: null,
        settled: alloc.settled,
        charges: alloc.charges,
        difference: diff,
      });
    }
  }

  // 5. Apply mode and terminalId filters.
  const lines = rawLines.filter((l) => {
    if (filters.mode && l.mode !== filters.mode) return false;
    if (filters.terminalId && l.terminalId !== filters.terminalId) return false;
    return true;
  });

  // 6. Compute dayTotals, modeTotals, and KPI summary over filtered lines.
  const dayTotals: Record<string, number> = {};
  for (const l of lines) {
    dayTotals[l.date] = round2((dayTotals[l.date] ?? 0) + l.recorded);
  }

  const modeTotals: PosReconciliationModeTotal[] = POS_MODES.map((mode) => {
    const ls = lines.filter((l) => l.mode === mode);
    return {
      mode,
      settlesInto: SETTLES_INTO[mode],
      recorded: round2(ls.reduce((s, l) => s + l.recorded, 0)),
      declared: sumOrNull(ls.map((l) => l.declared)),
      settled: sumOrNull(ls.map((l) => l.settled)),
      charges: sumOrNull(ls.map((l) => l.charges)),
      difference: sumOrNull(ls.map((l) => l.difference)),
    };
  });

  const digital = lines.filter((l) => l.mode === 'Card' || l.mode === 'UPI');
  const settling = lines.filter((l) => settlesToAccount(l.mode));

  const summary: PosReconciliationSummary = {
    cardUpiSales: round2(digital.reduce((s, l) => s + l.recorded, 0)),
    settledToBank: round2(digital.reduce((s, l) => s + (l.settled ?? 0), 0)),
    bankCharges: round2(digital.reduce((s, l) => s + (l.charges ?? 0), 0)),
    unsettled: round2(digital.reduce((s, l) => s + (l.difference ?? 0), 0)),
    totalRecorded: round2(lines.reduce((s, l) => s + l.recorded, 0)),
    totalDeclared: round2(lines.reduce((s, l) => s + (l.declared ?? 0), 0)),
    totalSettled: round2(lines.reduce((s, l) => s + (l.settled ?? 0), 0)),
    totalCharges: round2(lines.reduce((s, l) => s + (l.charges ?? 0), 0)),
    totalUnsettled: round2(settling.reduce((s, l) => s + (l.difference ?? 0), 0)),
  };

  return {
    stationId: meta.stationId,
    from: meta.from,
    to: meta.to,
    settledTo: meta.settledTo,
    generatedAt: meta.generatedAt,
    filters: {
      settledTo: meta.settledTo,
      mode: filters.mode,
      terminalId: filters.terminalId,
    },
    summary,
    modeTotals,
    dayTotals,
    lines,
    terminals: [...source.terminals]
      .sort((a, b) => a.label.localeCompare(b.label))
      .map((t) => ({ id: t.id, label: t.label })),
  };
}
