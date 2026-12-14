import { describe, expect, it } from 'vite-plus/test';
import { CASH_VARIANCE_MODEL_TWO_LEVEL } from '@pump/shared';
import { FixedClock, SequentialIdGenerator, type ExecutionContext } from '../../../kernel/index.js';
import { composePosReconciliationReport } from './compose.js';
import { GetPosReconciliation } from './get-pos-reconciliation.js';
import type { PosReconciliationReader, PosReconciliationSource } from './ports.js';

const STATION = '22222222-2222-4222-8222-222222222222';
const TERM_1 = '33333333-3333-4333-8333-333333333301';
const TERM_2 = '33333333-3333-4333-8333-333333333302';
const CLR_1 = '55555555-5555-4555-8555-555555555501';
const CLR_2 = '55555555-5555-4555-8555-555555555502';

function sampleSource(): PosReconciliationSource {
  return {
    terminals: [
      { id: TERM_1, label: 'HDFC POS 1', clearingAccountId: CLR_1 },
      { id: TERM_2, label: 'Paytm QR', clearingAccountId: CLR_2 },
    ],
    shifts: [
      {
        shiftId: 'sh-1',
        businessDate: '2026-04-01',
        snapshot: {
          cashVarianceModel: CASH_VARIANCE_MODEL_TWO_LEVEL,
          payments: { cash: 10000, card: 5000, upi: 2000, credit: 3000, omcCard: 1500 },
          drawers: [
            { openingFloat: 1000, cashDrops: 2000, closeCashDrops: 0, cashHandedOver: 8800 },
          ],
        },
      },
      {
        shiftId: 'sh-2',
        businessDate: '2026-04-02',
        snapshot: {
          cashVarianceModel: CASH_VARIANCE_MODEL_TWO_LEVEL,
          payments: { cash: 6000, card: 4000, upi: 0, credit: 0, omcCard: 0 },
          drawers: [{ openingFloat: 1000, cashDrops: 0, closeCashDrops: 0, cashHandedOver: 7000 }],
        },
      },
    ],
    terminalEntries: [
      {
        businessDate: '2026-04-01',
        terminalId: TERM_1,
        terminalLabel: 'HDFC POS 1',
        clearingAccountId: CLR_1,
        cardAmount: 5000,
        upiAmount: 0,
        batchRef: 'B-101',
      },
      {
        businessDate: '2026-04-01',
        terminalId: TERM_2,
        terminalLabel: 'Paytm QR',
        clearingAccountId: CLR_2,
        cardAmount: 0,
        upiAmount: 2000,
        batchRef: 'QR-201',
      },
      {
        businessDate: '2026-04-02',
        terminalId: TERM_1,
        terminalLabel: 'HDFC POS 1',
        clearingAccountId: CLR_1,
        cardAmount: 4000,
        upiAmount: 0,
        batchRef: 'B-102',
      },
    ],
    settlements: [
      {
        entryDate: '2026-04-02',
        accountId: CLR_1,
        accountType: 'MERCHANT_CLEARING',
        terminalId: null,
        sourceType: 'SETTLEMENT',
        amount: 4955,
        notes: 'HDFC batch',
      },
      {
        entryDate: '2026-04-02',
        accountId: CLR_1,
        accountType: 'MERCHANT_CLEARING',
        terminalId: null,
        sourceType: 'BANK_CHARGE',
        amount: 45,
        notes: 'MDR 0.9%',
      },
      {
        entryDate: '2026-04-02',
        accountId: CLR_2,
        accountType: 'MERCHANT_CLEARING',
        terminalId: null,
        sourceType: 'SETTLEMENT',
        amount: 2000,
        notes: 'Paytm auto',
      },
      {
        entryDate: '2026-04-01',
        accountId: 'cms-1',
        accountType: 'CMS',
        terminalId: null,
        sourceType: 'SALE_OMC',
        amount: 1500,
        notes: 'OMC card',
      },
    ],
  };
}

describe('composePosReconciliationReport', () => {
  it('reconciles recorded sales, handover terminal entries, settlements, MDR, and unsettled balances', () => {
    const report = composePosReconciliationReport(sampleSource(), {
      stationId: STATION,
      from: '2026-04-01',
      to: '2026-04-02',
      settledTo: '2026-04-02',
      generatedAt: '2026-04-03T00:00:00.000Z',
    });

    expect(report.summary).toEqual({
      cardUpiSales: 11000,
      settledToBank: 6955,
      bankCharges: 45,
      unsettled: 4000,
      totalRecorded: 31500,
      totalDeclared: 26800,
      totalSettled: 8455,
      totalCharges: 45,
      totalUnsettled: 4000,
    });
    expect(report.dayTotals).toEqual({
      '2026-04-01': 21500,
      '2026-04-02': 10000,
    });

    // OMC card on 2026-04-01 settled to CMS account
    const omcDay1 = report.lines.find((l) => l.date === '2026-04-01' && l.mode === 'OMC card');
    expect(omcDay1).toMatchObject({
      recorded: 1500,
      settled: 1500,
      charges: 0,
      difference: 0,
      remark: 'Credited to CMS 2026-04-01',
    });

    // Cash on 2026-04-01: recorded 10000, declared = 8800 + 2000 - 1000 = 9800, diff = -200
    const cashDay1 = report.lines.find((l) => l.date === '2026-04-01' && l.mode === 'Cash');
    expect(cashDay1).toMatchObject({
      recorded: 10000,
      declared: 9800,
      settled: null,
      charges: null,
      difference: -200,
    });

    // Card on 2026-04-01 (HDFC POS 1): settled 4955 + charges 45 = 5000, diff = 0
    const cardDay1 = report.lines.find(
      (l) => l.date === '2026-04-01' && l.mode === 'Card' && l.terminalId === TERM_1,
    );
    expect(cardDay1).toMatchObject({
      recorded: 5000,
      declared: 5000,
      settled: 4955,
      charges: 45,
      difference: 0,
      status: undefined,
    });

    // Card on 2026-04-02 (HDFC POS 1): unsettled 4000 -> status 'pending'
    const cardDay2 = report.lines.find(
      (l) => l.date === '2026-04-02' && l.mode === 'Card' && l.terminalId === TERM_1,
    );
    expect(cardDay2).toMatchObject({
      recorded: 4000,
      declared: 4000,
      settled: 0,
      charges: 0,
      difference: 4000,
      status: 'pending',
    });
  });

  it('filters by mode and terminalId', () => {
    const byMode = composePosReconciliationReport(
      sampleSource(),
      {
        stationId: STATION,
        from: '2026-04-01',
        to: '2026-04-02',
        settledTo: '2026-04-02',
        generatedAt: '2026-04-03T00:00:00.000Z',
      },
      { mode: 'UPI' },
    );
    expect(byMode.lines).toHaveLength(1);
    expect(byMode.lines[0].mode).toBe('UPI');
    expect(byMode.summary.settledToBank).toBe(2000);

    const byTerm = composePosReconciliationReport(
      sampleSource(),
      {
        stationId: STATION,
        from: '2026-04-01',
        to: '2026-04-02',
        settledTo: '2026-04-02',
        generatedAt: '2026-04-03T00:00:00.000Z',
      },
      { terminalId: TERM_1 },
    );
    expect(byTerm.lines.every((l) => l.terminalId === TERM_1)).toBe(true);
    expect(byTerm.lines).toHaveLength(2);
  });

  it('does not smear Card MDR onto UPI when both share one clearing account', () => {
    const report = composePosReconciliationReport(
      {
        terminals: [{ id: TERM_1, label: 'Combo POS', clearingAccountId: CLR_1 }],
        shifts: [
          {
            shiftId: 'sh-1',
            businessDate: '2026-04-01',
            snapshot: {
              cashVarianceModel: CASH_VARIANCE_MODEL_TWO_LEVEL,
              payments: { cash: 0, card: 5000, upi: 2000, credit: 0, omcCard: 0 },
              drawers: [],
            },
          },
        ],
        terminalEntries: [
          {
            businessDate: '2026-04-01',
            terminalId: TERM_1,
            terminalLabel: 'Combo POS',
            clearingAccountId: CLR_1,
            cardAmount: 5000,
            upiAmount: 2000,
            batchRef: 'B-1',
          },
        ],
        settlements: [
          {
            entryDate: '2026-04-02',
            accountId: CLR_1,
            accountType: 'MERCHANT_CLEARING',
            terminalId: null,
            sourceType: 'SETTLEMENT',
            amount: 6955,
            notes: null,
          },
          {
            entryDate: '2026-04-02',
            accountId: CLR_1,
            accountType: 'MERCHANT_CLEARING',
            terminalId: null,
            sourceType: 'BANK_CHARGE',
            amount: 45,
            notes: null,
          },
        ],
      },
      {
        stationId: STATION,
        from: '2026-04-01',
        to: '2026-04-01',
        settledTo: '2026-04-02',
        generatedAt: '2026-04-03T00:00:00.000Z',
      },
    );

    const card = report.lines.find((l) => l.mode === 'Card');
    const upi = report.lines.find((l) => l.mode === 'UPI');
    expect(card).toMatchObject({ settled: 4955, charges: 45, difference: 0 });
    expect(upi).toMatchObject({ settled: 2000, charges: 0, difference: 0 });
  });
});

describe('GetPosReconciliation', () => {
  it('validates dates and enforces station scope', async () => {
    const reader: PosReconciliationReader = {
      read: async () => ({ shifts: [], terminalEntries: [], settlements: [], terminals: [] }),
    };
    const uc = new GetPosReconciliation({ reader });
    const ctx: ExecutionContext = {
      organizationId: 'org-1',
      stationId: STATION,
      businessDayId: null,
      actorId: 'user-1',
      correlationId: 'corr-1',
      clock: new FixedClock(new Date('2026-04-03T10:00:00.000Z')),
      ids: new SequentialIdGenerator(),
    };

    const badDate = await uc.execute(
      { stationId: STATION, from: '2026-04-05', to: '2026-04-01' },
      ctx,
    );
    expect(badDate.success).toBe(false);

    const wrongStation = await uc.execute(
      {
        stationId: '99999999-9999-4999-8999-999999999999',
        from: '2026-04-01',
        to: '2026-04-02',
      },
      ctx,
    );
    expect(wrongStation.success).toBe(false);
    if (!wrongStation.success) expect(wrongStation.error.code).toBe('FORBIDDEN');

    const okRes = await uc.execute(
      { stationId: STATION, from: '2026-04-01', to: '2026-04-02' },
      ctx,
    );
    expect(okRes.success).toBe(true);
    if (okRes.success) {
      expect(okRes.data.settledTo).toBe('2026-04-02');
      expect(okRes.data.lines).toEqual([]);
    }
  });
});
