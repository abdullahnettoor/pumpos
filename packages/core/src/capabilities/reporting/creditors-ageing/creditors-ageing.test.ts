import { describe, expect, it } from 'vite-plus/test';
import { composeCreditorsAgeing } from './compose.js';

describe('composeCreditorsAgeing', () => {
  it('separates advances and buckets overdue payable bills', () => {
    const report = composeCreditorsAgeing(
      [
        {
          supplierId: 's1',
          supplierName: 'OMC',
          creditDays: 30,
          paidAhead: 50,
          opening: 100,
          purchases: 200,
          payments: 150,
          bills: [{ billId: 'p1', billDate: '2026-10-01', openAmount: 200, reference: 'INV-1' }],
        },
      ],
      '2026-12-09',
    );
    expect(report.totals.total).toBe(200);
    expect(report.advanceTotal).toBe(50);
    expect(report.rows[0].overdue).toBe(true);
    expect(report.rows[0].bills[0].bucket).toBe('61-90');
  });
});
