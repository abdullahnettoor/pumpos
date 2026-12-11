import { describe, expect, it } from 'vite-plus/test';
import { composeDayBookReport } from './compose.js';
import { GetDayBookReport } from './get-day-book-report.js';
import type { DayBookReader } from './ports.js';
import { FixedClock, SequentialIdGenerator, type ExecutionContext } from '../../../kernel/index.js';
import { redactDayBookReport } from '@pump/shared';

describe('composeDayBookReport', () => {
  it('joins forecourt and office entries and totals voucher types', () => {
    const report = composeDayBookReport(
      {
        entries: [
          {
            id: '1',
            time: '09:10',
            type: 'Sale',
            voucherNo: 'SAL-1',
            shift: 'Shift 1',
            party: 'Walk-in',
            particulars: 'Fuel',
            detail: 'Cash',
            debit: 100,
            credit: null,
          },
          {
            id: '2',
            time: '09:20',
            type: 'Expense',
            voucherNo: 'EXP-1',
            shift: null,
            party: 'Station',
            particulars: 'Generator repair',
            detail: 'Workshop',
            debit: null,
            credit: 25,
          },
        ],
      },
      { stationId: 'station-1', date: '2026-12-11', generatedAt: '2026-12-11T10:00:00.000Z' },
    );

    expect(report.forecourt).toHaveLength(1);
    expect(report.office).toHaveLength(1);
    expect(report.totalDebit).toBe(100);
    expect(report.totalCredit).toBe(25);
    expect(report.kpis.sales).toBe(100);
    expect(report.kpis.expensesSupplierPayments).toBe(25);
  });

  it('filters by voucher type and party', () => {
    const report = composeDayBookReport(
      {
        entries: [
          {
            id: '1',
            time: '09:10',
            type: 'Collection',
            voucherNo: 'COL-1',
            shift: null,
            party: 'Acme Motors',
            particulars: 'Collection',
            detail: null,
            debit: 50,
            credit: null,
          },
          {
            id: '2',
            time: '09:20',
            type: 'Expense',
            voucherNo: 'EXP-1',
            shift: null,
            party: 'Workshop',
            particulars: 'Repair',
            detail: null,
            debit: null,
            credit: 20,
          },
        ],
      },
      { stationId: 'station-1', date: '2026-12-11', generatedAt: '2026-12-11T10:00:00.000Z' },
      { voucherType: 'Collection', party: 'acme' },
    );

    expect(report.office).toHaveLength(1);
    expect(report.office[0]?.party).toBe('Acme Motors');
  });

  it('deducts fuel credit sales from gross nozzle readings in core', () => {
    const report = composeDayBookReport(
      {
        entries: [
          {
            id: 'gross-fuel',
            time: '09:10',
            type: 'Sale',
            voucherNo: '',
            shift: 'Shift 1',
            party: 'Walk-in',
            particulars: 'Petrol fuel sale',
            detail: '20 L · nozzle readings',
            debit: 2000,
            credit: null,
            grossAmount: 2000,
            sourceShiftId: 'shift-1',
            sourceProductId: 'fuel-1',
          },
          {
            id: 'credit-fuel',
            time: '09:20',
            type: 'Credit sale',
            voucherNo: '',
            shift: 'Shift 1',
            party: 'Acme Motors',
            particulars: 'Petrol on credit',
            detail: '5 L',
            debit: 500,
            credit: null,
            sourceShiftId: 'shift-1',
            sourceProductId: 'fuel-1',
          },
        ],
      },
      { stationId: 'station-1', date: '2026-12-11', generatedAt: '2026-12-11T10:00:00.000Z' },
    );
    expect(report.forecourt.find((row) => row.id === 'gross-fuel')?.debit).toBe(1500);
    expect(report.kpis.sales).toBe(2000);
  });

  it('pairs transfer legs and filters account rows by accountId', () => {
    const report = composeDayBookReport(
      {
        entries: [
          {
            id: 'transfer-in',
            time: '10:10',
            type: 'Transfer',
            voucherNo: '',
            shift: null,
            party: 'Cash in Hand',
            particulars: 'Transfer',
            detail: null,
            debit: 500,
            credit: null,
            transferId: 'transfer-1',
            accountId: 'cash',
            accountName: 'Cash in Hand',
          },
          {
            id: 'transfer-out',
            time: '10:10',
            type: 'Transfer',
            voucherNo: '',
            shift: null,
            party: 'HDFC Bank',
            particulars: 'Transfer',
            detail: null,
            debit: null,
            credit: 500,
            transferId: 'transfer-1',
            accountId: 'bank',
            accountName: 'HDFC Bank',
          },
        ],
      },
      { stationId: 'station-1', date: '2026-12-11', generatedAt: '2026-12-11T10:00:00.000Z' },
      { accountId: 'cash', accountName: 'Wrong display name' },
    );
    expect(report.office).toHaveLength(1);
    expect(report.office[0]?.party).toBe('Cash in Hand');
    expect(report.office[0]?.debit).toBe(500);
  });

  it('composes credit sales and paired transfers without extra KPI averaging', () => {
    const report = composeDayBookReport(
      {
        entries: [
          {
            id: 'credit',
            time: '09:10',
            type: 'Credit sale',
            voucherNo: '',
            shift: 'Shift 1',
            party: 'Acme Motors',
            particulars: 'Fuel on credit',
            detail: '20 L',
            debit: 2000,
            credit: null,
          },
          {
            id: 'transfer',
            time: '10:10',
            type: 'Transfer',
            voucherNo: '',
            shift: null,
            party: 'Cash ↔ Bank',
            particulars: 'Transfer',
            detail: null,
            debit: 500,
            credit: 500,
          },
        ],
      },
      { stationId: 'station-1', date: '2026-12-11', generatedAt: '2026-12-11T10:00:00.000Z' },
    );
    expect(report.kpis.sales).toBe(2000);
    expect(report.totalDebit).toBe(2500);
    expect(report.totalCredit).toBe(500);
  });
});

describe('redactDayBookReport', () => {
  it('recomputes every subtotal and total without purchase cost access', () => {
    const report = composeDayBookReport(
      {
        entries: [
          {
            id: '1',
            time: '09:10',
            type: 'Purchase',
            voucherNo: 'PUR-1',
            shift: null,
            party: 'Supplier',
            particulars: 'Purchase',
            detail: null,
            debit: null,
            credit: 125,
          },
          {
            id: '2',
            time: '09:20',
            type: 'Supplier payment',
            voucherNo: 'SPY-1',
            shift: null,
            party: 'Supplier',
            particulars: 'Supplier payment',
            detail: null,
            debit: null,
            credit: 50,
          },
        ],
      },
      { stationId: 'station-1', date: '2026-12-11', generatedAt: '2026-12-11T10:00:00.000Z' },
    );
    const redacted = redactDayBookReport(report, {
      permissions: new Set([]),
      role: 'Staff',
    });
    expect(redacted.officeCredit).toBe(0);
    expect(redacted.officeDebit).toBe(0);
    expect(redacted.totalCredit).toBe(0);
  });
});

describe('GetDayBookReport', () => {
  const ctx: ExecutionContext = {
    organizationId: 'org-1',
    stationId: 'station-1',
    businessDayId: null,
    actorId: 'user-1',
    correlationId: 'corr-1',
    timeZone: 'Asia/Kolkata',
    clock: new FixedClock(new Date('2026-12-11T10:00:00.000Z')),
    ids: new SequentialIdGenerator(),
  };

  it('validates the date and station scope, and forwards the station clock', async () => {
    const reads: unknown[] = [];
    const reader: DayBookReader = {
      read: async (query) => {
        reads.push(query);
        return { entries: [] };
      },
    };
    const useCase = new GetDayBookReport(reader);

    const invalid = await useCase.execute({ stationId: 'station-1', date: '2026-02-31' }, ctx);
    expect(invalid.success).toBe(false);

    const wrongStation = await useCase.execute({ stationId: 'station-2', date: '2026-12-11' }, ctx);
    expect(wrongStation.success).toBe(false);

    const result = await useCase.execute(
      {
        stationId: 'station-1',
        date: '2026-12-11',
        accountId: '123e4567-e89b-12d3-a456-426614174000',
      },
      ctx,
    );
    expect(result.success).toBe(true);
    expect(reads).toEqual([
      {
        organizationId: 'org-1',
        stationId: 'station-1',
        date: '2026-12-11',
        timeZone: 'Asia/Kolkata',
        accountId: '123e4567-e89b-12d3-a456-426614174000',
      },
    ]);
  });
});
