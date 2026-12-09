import { describe, expect, it } from 'vite-plus/test';
import { composeDebtorsAgeing } from './compose.js';

describe('composeDebtorsAgeing', () => {
  it('buckets FIFO-open bills and marks overdue and over-limit customers', () => {
    const report = composeDebtorsAgeing(
      [
        {
          customerId: 'c1',
          customerName: 'Alpha',
          customerType: 'Credit',
          creditLimit: 100,
          creditDays: 30,
          bills: [{ billId: 'b1', billDate: '2026-11-01', openAmount: 120, reference: 'SALE-1' }],
        },
      ],
      '2026-12-09',
    );
    expect(report.totals.total).toBe(120);
    expect(report.rows[0].overLimit).toBe(true);
    expect(report.rows[0].overdue).toBe(true);
    expect(report.rows[0].bills[0].bucket).toBe('31-60');
  });
});
