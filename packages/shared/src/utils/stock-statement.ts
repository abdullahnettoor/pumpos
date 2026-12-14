import type { StockRemark } from './stock-variance.js';
import type { StockStatementLine } from '../types/stock-statement-report.js';

export type StockRemarkTone = 'danger' | 'warning' | 'success' | 'muted';

export function stockRemarkTone(remark: StockRemark): StockRemarkTone {
  if (remark === 'Loss') return 'danger';
  if (remark === 'Excess') return 'success';
  if (remark === 'Evaporation Loss') return 'warning';
  return 'muted';
}

export function stockStatementQuantityDecimals(unit: string): 0 | 2 {
  return unit === 'L' || unit === 'kg' ? 2 : 0;
}

export interface StockStatementGroup {
  key: string;
  kind: 'fuel' | 'product-category';
  label: string;
  detail: string;
  category: string | null;
  lines: StockStatementLine[];
}

/** Groups fuel first, then product categories in the order of the sorted report rows. */
export function groupStockStatementLines(
  lines: readonly StockStatementLine[],
): StockStatementGroup[] {
  const groups: StockStatementGroup[] = [];
  const fuel = lines.filter((line) => line.type === 'Fuel');
  if (fuel.length > 0) {
    groups.push({
      key: 'fuel',
      kind: 'fuel',
      label: 'Fuel',
      detail: 'Expected = Opening + Receipts − Sales + Adjustments · Variance = Actual − Expected',
      category: null,
      lines: fuel,
    });
  }

  const categories = new Map<string, StockStatementLine[]>();
  for (const line of lines) {
    if (line.type !== 'Product') continue;
    const group = categories.get(line.category) ?? [];
    group.push(line);
    categories.set(line.category, group);
  }
  for (const [category, categoryLines] of categories) {
    groups.push({
      key: `cat:${category}`,
      kind: 'product-category',
      label: `Product · ${category}`,
      detail: 'Variance = Physical Count − Expected',
      category,
      lines: categoryLines,
    });
  }

  return groups;
}
