import {
  isTwoLevelVarianceSnapshot,
  num,
  round2,
  type PosMode,
  type PosReconciliationFilters,
  type PosReconciliationLine,
  type PosReconciliationModeTotal,
  type PosReconciliationReport,
  type PosReconciliationSummary,
} from '@pump/shared';
import type { PosReconciliationSource } from './ports.js';

const EPSILON = 0.005;

const MODES: readonly PosMode[] = ['Cash', 'Card', 'UPI', 'Credit', 'OMC card'];

const SETTLES_INTO: Record<PosMode, string> = {
  Cash: 'Cash in Hand (Shift close)',
  Card: 'Merchant Clearing → Bank',
  UPI: 'Merchant Clearing → Bank',
  Credit: 'Customer ledger',
  'OMC card': 'OMC Wallet (CMS)',
};

const settlesToAccount = (m: PosMode) => m === 'Card' || m === 'UPI' || m === 'OMC card';

interface SettlementPool {
  settled: number;
  charges: number;
  latestDate: string | null;
}

function allocateFromPool(
  pool: SettlementPool | undefined,
  targetGross: number,
): { settled: number; charges: number; settledDate: string | null } {
  if (!pool || (pool.settled <= EPSILON && pool.charges <= EPSILON) || targetGross <= EPSILON) {
    return { settled: 0, charges: 0, settledDate: null };
  }
  const availableGross = round2(pool.settled + pool.charges);
  if (availableGross <= targetGross + EPSILON) {
    const settled = round2(pool.settled);
    const charges = round2(pool.charges);
    pool.settled = 0;
    pool.charges = 0;
    return { settled, charges, settledDate: pool.latestDate };
  }
  const chargeRatio = pool.charges / availableGross;
  const charges = Math.min(pool.charges, round2(targetGross * chargeRatio));
  const settled = Math.min(pool.settled, round2(targetGross - charges));
  pool.charges = round2(pool.charges - charges);
  pool.settled = round2(pool.settled - settled);
  return { settled, charges, settledDate: pool.latestDate };
}

function sumOrNull(values: (number | null)[]): number | null {
  if (values.every((v) => v === null)) return null;
  return round2(values.reduce<number>((acc, v) => acc + (v ?? 0), 0));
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
  const dayTerminals = new Map<
    string,
    Map<
      string,
      {
        terminalId: string;
        terminalLabel: string;
        clearingAccountId: string | null;
        cardAmount: number;
        upiAmount: number;
        batchRefs: string[];
      }
    >
  >();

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

  // 3. Build settlement pools per clearingAccountId (and OMC_WALLET) up to settledTo.
  const poolsByAccount = new Map<string, SettlementPool>();
  const omcPool: SettlementPool = { settled: 0, charges: 0, latestDate: null };

  for (const st of source.settlements) {
    if (st.entryDate < meta.from || st.entryDate > meta.settledTo) continue;
    if (st.accountType === 'OMC_WALLET') {
      if (st.sourceType === 'SETTLEMENT')
        omcPool.settled = round2(omcPool.settled + num(st.amount));
      else omcPool.charges = round2(omcPool.charges + num(st.amount));
      if (!omcPool.latestDate || st.entryDate > omcPool.latestDate)
        omcPool.latestDate = st.entryDate;
      continue;
    }
    const pool = poolsByAccount.get(st.accountId) ?? { settled: 0, charges: 0, latestDate: null };
    if (st.sourceType === 'SETTLEMENT') pool.settled = round2(pool.settled + num(st.amount));
    else pool.charges = round2(pool.charges + num(st.amount));
    if (!pool.latestDate || st.entryDate > pool.latestDate) pool.latestDate = st.entryDate;
    poolsByAccount.set(st.accountId, pool);
  }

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

    // Card lines per terminal (or aggregate fallback if no terminal entries recorded)
    const cardTerms = terms.filter((t) => t.cardAmount > EPSILON);
    if (cardTerms.length > 0) {
      const totalCardDeclared = cardTerms.reduce((s, t) => s + t.cardAmount, 0);
      let remainingRecorded = sales.cardRecorded;
      cardTerms.forEach((t, idx) => {
        const rec =
          idx === cardTerms.length - 1
            ? round2(remainingRecorded)
            : totalCardDeclared > 0
              ? round2((sales.cardRecorded * t.cardAmount) / totalCardDeclared)
              : 0;
        remainingRecorded = round2(remainingRecorded - rec);
        const pool = t.clearingAccountId ? poolsByAccount.get(t.clearingAccountId) : undefined;
        const alloc = allocateFromPool(pool, t.cardAmount);
        const diff = round2(t.cardAmount - alloc.settled - alloc.charges);
        const batchNote = t.batchRefs.length > 0 ? ` · ${t.batchRefs.join(', ')}` : '';
        rawLines.push({
          date,
          mode: 'Card',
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
          status:
            diff >= EPSILON ? (alloc.settled > EPSILON ? 'difference' : 'pending') : undefined,
          recorded: rec,
          declared: t.cardAmount,
          settled: alloc.settled,
          charges: alloc.charges,
          difference: diff,
        });
      });
    } else if (sales.cardRecorded > EPSILON) {
      rawLines.push({
        date,
        mode: 'Card',
        terminalId: null,
        terminal: 'Unassigned terminal',
        remark: 'No terminal handover entry',
        status: 'pending',
        recorded: sales.cardRecorded,
        declared: null,
        settled: 0,
        charges: 0,
        difference: sales.cardRecorded,
      });
    }

    // UPI lines per terminal (or aggregate fallback)
    const upiTerms = terms.filter((t) => t.upiAmount > EPSILON);
    if (upiTerms.length > 0) {
      const totalUpiDeclared = upiTerms.reduce((s, t) => s + t.upiAmount, 0);
      let remainingRecorded = sales.upiRecorded;
      upiTerms.forEach((t, idx) => {
        const rec =
          idx === upiTerms.length - 1
            ? round2(remainingRecorded)
            : totalUpiDeclared > 0
              ? round2((sales.upiRecorded * t.upiAmount) / totalUpiDeclared)
              : 0;
        remainingRecorded = round2(remainingRecorded - rec);
        const pool = t.clearingAccountId ? poolsByAccount.get(t.clearingAccountId) : undefined;
        const alloc = allocateFromPool(pool, t.upiAmount);
        const diff = round2(t.upiAmount - alloc.settled - alloc.charges);
        const batchNote = t.batchRefs.length > 0 ? ` · ${t.batchRefs.join(', ')}` : '';
        rawLines.push({
          date,
          mode: 'UPI',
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
          status:
            diff >= EPSILON ? (alloc.settled > EPSILON ? 'difference' : 'pending') : undefined,
          recorded: rec,
          declared: t.upiAmount,
          settled: alloc.settled,
          charges: alloc.charges,
          difference: diff,
        });
      });
    } else if (sales.upiRecorded > EPSILON) {
      rawLines.push({
        date,
        mode: 'UPI',
        terminalId: null,
        terminal: 'Unassigned terminal',
        remark: 'No terminal handover entry',
        status: 'pending',
        recorded: sales.upiRecorded,
        declared: null,
        settled: 0,
        charges: 0,
        difference: sales.upiRecorded,
      });
    }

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
      const alloc = allocateFromPool(omcPool, sales.omcRecorded);
      const diff = round2(sales.omcRecorded - alloc.settled - alloc.charges);
      rawLines.push({
        date,
        mode: 'OMC card',
        terminalId: null,
        terminal: 'OMC Wallet (CMS)',
        remark:
          diff < EPSILON
            ? alloc.settledDate
              ? `Settled ${alloc.settledDate}`
              : 'Settled'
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

  // 6. Compute mode totals and KPI summary over filtered lines.
  const modeTotals: PosReconciliationModeTotal[] = MODES.map((mode) => {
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
    lines,
    terminals: [...source.terminals]
      .sort((a, b) => a.label.localeCompare(b.label))
      .map((t) => ({ id: t.id, label: t.label })),
  };
}
