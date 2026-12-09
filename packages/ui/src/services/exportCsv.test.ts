import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { exportCsv, setFileSaver, toCsv, type CsvColumn } from './exportCsv.js';

interface Row {
  name: string;
  amount: number | null;
}

const columns: CsvColumn<Row>[] = [
  { header: 'Customer', value: (r) => r.name },
  { header: 'Amount (₹)', value: (r) => r.amount },
];

describe('toCsv', () => {
  it('writes a header and CRLF rows with raw numbers', () => {
    expect(toCsv(columns, [{ name: 'Periyar Travels', amount: 74530.32 }])).toBe(
      'Customer,Amount (₹)\r\nPeriyar Travels,74530.32\r\n',
    );
  });

  it('quotes commas, quotes and newlines', () => {
    expect(toCsv(columns, [{ name: 'Mary\'s "School", Kochi\nbus', amount: -1 }])).toBe(
      'Customer,Amount (₹)\r\n"Mary\'s ""School"", Kochi\nbus",-1\r\n',
    );
  });

  it('leaves empty values and non-finite numbers blank', () => {
    expect(
      toCsv(columns, [
        { name: '', amount: null },
        { name: 'x', amount: NaN },
      ]),
    ).toBe('Customer,Amount (₹)\r\n,\r\nx,\r\n');
  });

  it('neutralises text that Excel would run as a formula', () => {
    const out = toCsv(columns, [{ name: '=HYPERLINK("x")', amount: 1 }]);
    expect(out.split('\r\n')[1]).toBe('"\'=HYPERLINK(""x"")",1');
    expect(toCsv(columns, [{ name: '-5 loss', amount: -5 }]).split('\r\n')[1]).toBe("'-5 loss,-5");
  });
});

describe('exportCsv', () => {
  afterEach(() => setFileSaver(async () => {}));

  it('saves BOM-prefixed UTF-8 bytes under a .csv name', async () => {
    const saver = vi.fn(async () => {});
    setFileSaver(saver);
    await exportCsv(columns, [{ name: 'A', amount: 1 }], 'debtors-2026-10');
    const [bytes, name, mime] = saver.mock.calls[0] as unknown as [Uint8Array, string, string];
    expect(name).toBe('debtors-2026-10.csv');
    expect(mime).toBe('text/csv;charset=utf-8');
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes)).toBe('Customer,Amount (₹)\r\nA,1\r\n');
  });
});
