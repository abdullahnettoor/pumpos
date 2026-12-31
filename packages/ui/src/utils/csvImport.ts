/** Strip a leading UTF-8 BOM (emitted by Excel's "CSV UTF-8" export). */
export function stripUtf8Bom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

/** Format a parsed CSV row's validation status text (errors, warnings, or OK). */
export function csvRowStatus(row: {
  errors: readonly string[];
  warnings: readonly string[];
}): string {
  if (row.errors.length) return row.errors.join('; ');
  if (row.warnings.length) return row.warnings.join('; ');
  return 'OK';
}

/** Trigger a browser download of a UTF-8 CSV file. */
export function downloadCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Split a single CSV line, honoring double-quoted fields (with "" escapes). */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map((s) => s.trim());
}
