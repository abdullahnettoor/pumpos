import { describe, expect, it } from 'vite-plus/test';
import { FixedClock, SequentialIdGenerator, type ExecutionContext } from '../../../kernel/index.js';
import { composeLedgerSection } from './compose.js';
import { GetLedgerReport } from './get-ledger-report.js';
import type { LedgerReportReader } from './ports.js';
import type { LedgerSection } from '@pump/shared';

const baseSection = (over: Partial<LedgerSection> = {}): LedgerSection => ({
  kind: 'Account',
  name: 'HDFC Bank',
  descriptor: 'Financial Account · BANK',
  period: '',
  columns: { debit: 'In', credit: 'Out', balance: 'Balance' },
  raisedBy: 'debit',
  caption: 'In raises the balance, Out lowers it.',
  openingLabel: 'Opening balance',
  opening: 100,
  rows: [],
  ...over,
});

const ctx = (): ExecutionContext => ({
  organizationId: '11111111-1111-4111-8111-111111111111',
  stationId: '22222222-2222-4222-8222-222222222222',
  businessDayId: null,
  actorId: null,
  correlationId: 'test',
  groupingRole: 'primary',
  clock: new FixedClock(new Date('2026-12-11T10:00:00.000Z')),
  ids: new SequentialIdGenerator(),
});

const command = {
  stationId: '22222222-2222-4222-8222-222222222222',
  ledgerType: 'account' as const,
  ledgerId: '33333333-3333-4333-8333-333333333333',
  from: '2026-12-01',
  to: '2026-12-31',
};

describe('ledger report compose', () => {
  it('adds running balance, period totals and closing for debit-raised ledgers', () => {
    const l = composeLedgerSection(
      baseSection({
        opening: 100,
        rows: [
          { date: '2026-12-01', voucherNo: '1', particulars: 'In', debit: 50, credit: null },
          { date: '2026-12-02', voucherNo: '2', particulars: 'Out', debit: null, credit: 20 },
          { date: '2026-12-03', voucherNo: '3', particulars: 'In', debit: 10.55, credit: null },
        ],
      }),
    );

    expect(l.rows.map((r) => r.balance)).toEqual([150, 130, 140.55]);
    expect(l.totals).toEqual({ debit: 60.55, credit: 20 });
    expect(l.closing).toBe(140.55);
  });

  it('adds running balance for credit-raised supplier ledgers', () => {
    const l = composeLedgerSection(
      baseSection({
        kind: 'Supplier',
        raisedBy: 'credit',
        opening: 100,
        columns: { debit: 'Debit', credit: 'Credit', balance: 'Payable' },
        rows: [
          { date: '2026-12-01', voucherNo: '1', particulars: 'Purchase', debit: null, credit: 50 },
          { date: '2026-12-02', voucherNo: '2', particulars: 'Payment', debit: 20, credit: null },
        ],
      }),
    );

    expect(l.rows.map((r) => r.balance)).toEqual([150, 130]);
    expect(l.closing).toBe(130);
  });

  it('resets expense-head FY-to-date totals at 01 Apr within a cross-year period', () => {
    const l = composeLedgerSection(
      baseSection({
        kind: 'Expense head',
        opening: 100,
        columns: { debit: 'Amount', credit: null, balance: 'FY to date' },
        rows: [
          { date: '2027-03-31', voucherNo: 'E1', particulars: 'March', debit: 50, credit: null },
          { date: '2027-04-01', voucherNo: 'E2', particulars: 'April 1a', debit: 20, credit: null },
          { date: '2027-04-01', voucherNo: 'E3', particulars: 'April 1b', debit: 15, credit: null },
        ],
      }),
      '2027-03-01',
    );
    expect(l.rows.map((r) => r.balance)).toEqual([150, 20, 35]);
    expect(l.closing).toBe(35);
  });

  it('resets FY-to-date totals across 01 Apr even with no entry on 04-01 or only post-April rows', () => {
    const crossNoApr1 = composeLedgerSection(
      baseSection({
        kind: 'Income head',
        opening: 100,
        columns: { debit: 'Amount', credit: null, balance: 'FY to date' },
        rows: [
          { date: '2027-03-31', voucherNo: 'I1', particulars: 'March', debit: 50, credit: null },
          { date: '2027-04-02', voucherNo: 'I2', particulars: 'April 2', debit: 25, credit: null },
        ],
      }),
      '2027-03-01',
    );
    expect(crossNoApr1.rows.map((r) => r.balance)).toEqual([150, 25]);
    expect(crossNoApr1.closing).toBe(25);

    const onlyPostApr = composeLedgerSection(
      baseSection({
        kind: 'Expense head',
        opening: 200,
        columns: { debit: 'Amount', credit: null, balance: 'FY to date' },
        rows: [
          { date: '2027-04-05', voucherNo: 'E1', particulars: 'April 5', debit: 30, credit: null },
        ],
      }),
      '2027-03-15',
    );
    expect(onlyPostApr.rows.map((r) => r.balance)).toEqual([30]);
    expect(onlyPostApr.closing).toBe(30);
  });

  it('supports one-column accumulating expense heads', () => {
    const l = composeLedgerSection(
      baseSection({
        kind: 'Expense head',
        opening: 123.78,
        columns: { debit: 'Amount', credit: null, balance: 'FY to date' },
        rows: [
          {
            date: '2026-12-06',
            voucherNo: 'EXP-1',
            particulars: 'Electricity',
            debit: 41.86,
            credit: null,
          },
          {
            date: '2026-12-21',
            voucherNo: 'EXP-2',
            particulars: 'Meter test',
            debit: 1.18,
            credit: null,
          },
        ],
      }),
    );

    expect(l.rows.map((r) => r.balance)).toEqual([165.64, 166.82]);
    expect(l.totals).toEqual({ debit: 43.04, credit: 0 });
    expect(l.closing).toBe(166.82);
  });
});

describe('GetLedgerReport', () => {
  const reader = (source: LedgerSection | null): LedgerReportReader => ({
    read: async () => source,
  });

  it('returns the composed ledger, period filters and generated time', async () => {
    const result = await new GetLedgerReport(
      reader(
        baseSection({
          name: 'Kochi Metro Logistics',
          kind: 'Customer',
          opening: 120.90368,
          rows: [
            {
              date: '2026-12-01',
              voucherNo: '',
              particulars: 'Credit Sale',
              debit: 8.84,
              credit: null,
            },
          ],
        }),
      ),
    ).execute({ ...command, ledgerType: 'customer' }, ctx());

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.filters).toEqual({
      ledgerType: 'Customer',
      ledger: 'Kochi Metro Logistics',
      period: '1–31 Dec 2026',
    });
    expect(result.data.ledgers[0]?.opening).toBe(120.9);
    expect(result.data.ledgers[0]?.rows[0]?.balance).toBe(129.74);
    expect(result.data.ledgers[0]?.closing).toBe(129.74);
    expect(result.data.generatedAt).toBe('2026-12-11T10:00:00.000Z');
  });

  it('rejects invalid periods, ledger types, ledger ids and foreign station scope', async () => {
    const r = reader(baseSection());
    await expect(
      new GetLedgerReport(r).execute({ ...command, from: '2026-13-01' }, ctx()),
    ).resolves.toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
    await expect(
      new GetLedgerReport(r).execute({ ...command, from: '2026-12-02', to: '2026-12-01' }, ctx()),
    ).resolves.toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
    await expect(
      new GetLedgerReport(r).execute({ ...command, ledgerType: 'bank' as never }, ctx()),
    ).resolves.toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
    await expect(
      new GetLedgerReport(r).execute({ ...command, ledgerId: 'not-a-uuid' }, ctx()),
    ).resolves.toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
    await expect(
      new GetLedgerReport(r).execute(
        { ...command, stationId: '33333333-3333-4333-8333-333333333333' },
        ctx(),
      ),
    ).resolves.toMatchObject({ success: false, error: { code: 'FORBIDDEN' } });
  });

  it('returns not found when the ledger is outside the caller organization/station', async () => {
    const result = await new GetLedgerReport(reader(null)).execute(command, ctx());
    expect(result).toMatchObject({ success: false, error: { code: 'NOT_FOUND' } });
  });
});
