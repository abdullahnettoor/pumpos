import {
  round2,
  type ProductPurchaseSummary,
  type ProductPurchasesReport,
  type ProductPurchasesTotals,
} from '@pump/shared';
import type { ProductPurchaseLine, ProductPurchasesSource } from './ports.js';

const totalsFor = (lines: ProductPurchaseLine[]): ProductPurchasesTotals => {
  const totals: ProductPurchasesTotals = {
    taxable: 0,
    cgst: 0,
    sgst: 0,
    igst: 0,
    vat: 0,
    total: 0,
    gst: 0,
  };
  for (const line of lines) {
    totals.taxable += line.taxable;
    totals.cgst += line.cgst;
    totals.sgst += line.sgst;
    totals.igst += line.igst;
    totals.vat += line.vat;
    totals.total += line.total;
  }
  totals.taxable = round2(totals.taxable);
  totals.cgst = round2(totals.cgst);
  totals.sgst = round2(totals.sgst);
  totals.igst = round2(totals.igst);
  totals.vat = round2(totals.vat);
  totals.total = round2(totals.total);
  totals.gst = round2(totals.cgst + totals.sgst + totals.igst);
  return totals;
};

export function composeProductPurchasesReport(
  source: ProductPurchasesSource,
  from: string,
  to: string,
  period: string,
  generatedAt: string,
  supplierId?: string,
  supplier = 'All',
  productId?: string,
  product = 'All',
  category = 'All',
): ProductPurchasesReport {
  const lines = source.lines.filter(
    (line) =>
      (!supplierId || line.supplierId === supplierId) &&
      (!productId || line.productId === productId) &&
      (category === 'All' || line.category === category),
  );
  const productOrder = [...new Set(lines.map((line) => line.product))];
  productOrder.sort((a, b) => {
    const aFuel = lines.find((line) => line.product === a)?.type === 'Fuel';
    const bFuel = lines.find((line) => line.product === b)?.type === 'Fuel';
    return aFuel === bFuel ? a.localeCompare(b) : aFuel ? -1 : 1;
  });
  const fuelLines = lines.filter((line) => line.type === 'Fuel');
  const productLines = lines.filter((line) => line.type === 'Product');
  const byProduct: ProductPurchaseSummary[] = [];
  for (const productId of [...new Set(lines.map((line) => line.productId))]) {
    const productLinesForId = lines.filter((line) => line.productId === productId);
    const first = productLinesForId[0];
    const qty = round2(productLinesForId.reduce((sum, line) => sum + line.qty, 0));
    const totals = totalsFor(productLinesForId);
    byProduct.push({
      productId,
      product: first.product,
      category: first.category,
      type: first.type,
      unit: first.unit,
      invoices: new Set(productLinesForId.map((line) => `${line.supplierId}|${line.billNo}`)).size,
      qty,
      avgRate: qty > 0 ? round2(totals.taxable / qty) : 0,
      totals,
    });
  }
  return {
    from,
    to,
    generatedAt,
    filters: { period, supplier, product, category },
    lines,
    productOrder,
    totals: totalsFor(lines),
    fuelTotals: totalsFor(fuelLines),
    productTotals: totalsFor(productLines),
    invoices: new Set(lines.map((line) => `${line.supplierId}|${line.billNo}`)).size,
    byProduct,
  };
}
