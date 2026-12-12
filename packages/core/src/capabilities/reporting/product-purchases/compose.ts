import type { ProductPurchaseLine, ProductPurchasesSource } from './ports.js';

export interface ProductPurchasesReport {
  filters: { period: string; supplier: string; product: string; category: string };
  lines: ProductPurchaseLine[];
  productOrder: string[];
}

export function composeProductPurchasesReport(
  source: ProductPurchasesSource,
  period: string,
  supplier = 'All',
  product = 'All',
  category = 'All',
): ProductPurchasesReport {
  const lines = source.lines.filter(
    (l) =>
      (supplier === 'All' || l.supplierId === supplier) &&
      (product === 'All' || l.productId === product) &&
      (category === 'All' || l.category === category),
  );
  const productOrder = [...new Set(lines.map((l) => l.product))];
  productOrder.sort((a, b) => {
    const aFuel = lines.find((l) => l.product === a)?.type === 'Fuel';
    const bFuel = lines.find((l) => l.product === b)?.type === 'Fuel';
    return aFuel === bFuel ? a.localeCompare(b) : aFuel ? -1 : 1;
  });
  return { filters: { period, supplier, product, category }, lines, productOrder };
}
