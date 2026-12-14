// Report "Excel (CSV)" export (#726). A UTF-8 CSV with a byte-order mark opens
// straight in Excel with ₹ and Malayalam intact, without an xlsx dependency.
// Numbers stay raw (no Indian grouping) so Excel can total them.

export type CsvCell = string | number | boolean | null | undefined;

export interface CsvColumn<T> {
  header: string;
  value: (row: T) => CsvCell;
}

/** Saves bytes under a file name; desktop swaps in a native save dialog. */
export type FileSaver = (bytes: Uint8Array, filename: string, mimeType: string) => Promise<void>;

const BOM = '\uFEFF';
// A text cell starting with one of these runs as a formula in Excel (CSV injection).
const FORMULA_START = /^[=+\-@\t\r]/;

function cell(value: CsvCell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let text = String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Build CSV text (CRLF rows, RFC 4180 quoting) without the byte-order mark. */
export function toCsv<T>(columns: CsvColumn<T>[], rows: readonly T[]): string {
  const lines = [columns.map((c) => cell(c.header)).join(',')];
  for (const row of rows) lines.push(columns.map((c) => cell(c.value(row))).join(','));
  return lines.join('\r\n') + '\r\n';
}

const webFileSaver: FileSaver = async (bytes, filename, mimeType) => {
  const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: mimeType }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

let fileSaver: FileSaver = webFileSaver;

/** Desktop (Tauri) registers a native save-dialog + fs writer here at startup. `null` restores the browser download. */
export function setFileSaver(fn: FileSaver | null) {
  fileSaver = fn ?? webFileSaver;
}

/** Save rows as `<filename>.csv` through the platform file saver. */
export async function exportCsv<T>(
  columns: CsvColumn<T>[],
  rows: readonly T[],
  filename: string,
): Promise<void> {
  const name = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  const bytes = new TextEncoder().encode(BOM + toCsv(columns, rows));
  await fileSaver(bytes, name, 'text/csv;charset=utf-8');
}
