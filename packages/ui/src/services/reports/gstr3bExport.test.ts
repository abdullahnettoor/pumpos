import { describe, expect, it } from 'vite-plus/test';
import { toCsv } from '../exportCsv.js';
import { gstr3bTestReport as report } from '../../test/gstr3bFixture.js';
import { GSTR3B_CSV_COLUMNS, gstr3bCsvRows } from './gstr3bExport.js';

describe('GSTR-3B CSV export', () => {
  it('exports 3.1, 4, 6.1, output sources and ITC sources through shared CSV columns', () => {
    const rows = gstr3bCsvRows(report);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ section: '3.1 — Outward supplies', code: 'a', taxable: 100 }),
        expect.objectContaining({ section: '3.1 — Outward supplies', code: 'e', taxable: 500 }),
        expect.objectContaining({ section: '4(A) ITC available', code: '(5)', cgst: 4.5 }),
        expect.objectContaining({ section: '6.1 — Payment of tax', head: 'cgst', cash: 4.5 }),
        expect.objectContaining({ section: 'Output source', totalTax: 18 }),
        expect.objectContaining({
          section: 'ITC source — product Purchases',
          invoiceNo: 'PUR-1',
          supplier: 'Kerala Auto Accessories',
        }),
      ]),
    );
    const csv = toCsv(GSTR3B_CSV_COLUMNS, rows);
    expect(csv).toContain('Section,Code,Label');
    expect(csv).toContain('3.1 — Outward supplies,a,"Outward taxable');
    expect(csv).toContain('ITC source — product Purchases');
  });

  it('leaves unsupported rows blank instead of inventing zero figures', () => {
    const rows = gstr3bCsvRows(report);
    const reverseCharge = rows.find(
      (row) => row.section === '3.1 — Outward supplies' && row.code === 'd',
    );
    expect(reverseCharge?.taxable).toBeUndefined();
    expect(reverseCharge?.igst).toBeUndefined();
    expect(reverseCharge?.cgst).toBeUndefined();
    const unsupported = rows.find(
      (row) => row.section === '4(A) ITC available' && row.code === '(1)–(4)',
    );
    expect(unsupported?.taxable).toBeUndefined();
    expect(unsupported?.igst).toBeUndefined();
    expect(unsupported?.cgst).toBeUndefined();
  });
});
