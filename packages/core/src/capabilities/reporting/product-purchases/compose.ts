import {
  round2,
  type ProductPurchaseSummary,
  type ProductPurchaseSupplierSummary,
  type ProductPurchaseTypeSummary,
  type ProductPurchasesReport,
  type ProductPurchasesTotals,
} from '@pump/shared';
import type { ProductPurchaseLine, ProductPurchasesSource } from './ports.js';

export interface ComposeProductPurchasesOptions {
  from: string;
  to: string;
  period: string;
  generatedAt: string;
  supplierId?: string;
  supplier?: string;
  productId?: string;
  product?: string;
  category?: string;
}

const invoiceCount = (lines: ProductPurchaseLine[]): number =>
  new Set(lines.map((line) => `${line.supplierId}|${line.billNo}`)).size;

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

const typeSummaryFor = (
  type: 'Fuel' | 'Product',
  lines: ProductPurchaseLine[],
  totals: ProductPurchasesTotals,
): ProductPurchaseTypeSummary => ({
  type,
  invoices: invoiceCount(lines),
  qty: round2(lines.reduce((sum, line) => sum + line.qty, 0)),
  totals,
});

export function composeProductPurchasesReport(
  source: ProductPurchasesSource,
  options: ComposeProductPurchasesOptions,
): ProductPurchasesReport {
  const {
    from,
    to,
    period,
    generatedAt,
    supplierId,
    supplier = 'All',
    productId,
    product = 'All',
    category = 'All',
  } = options;
  const lines = source.lines
    .filter(
      (line) =>
        (!supplierId || line.supplierId === supplierId) &&
        (!productId || line.productId === productId) &&
        (category === 'All' || line.category === category),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.billNo.localeCompare(b.billNo));

  const byProduct: ProductPurchaseSummary[] = [];
  for (const id of [...new Set(lines.map((line) => line.productId))]) {
    const productLinesForId = lines.filter((line) => line.productId === id);
    const first = productLinesForId[0];
    const qty = round2(productLinesForId.reduce((sum, line) => sum + line.qty, 0));
    const totals = totalsFor(productLinesForId);
    byProduct.push({
      productId: id,
      product: first.product,
      category: first.category,
      type: first.type,
      unit: first.unit,
      invoices: invoiceCount(productLinesForId),
      qty,
      avgRate: qty > 0 ? round2(totals.taxable / qty) : 0,
      totals,
    });
  }
  byProduct.sort((a, b) => {
    const aFuel = a.type === 'Fuel';
    const bFuel = b.type === 'Fuel';
    return aFuel === bFuel ? a.product.localeCompare(b.product) : aFuel ? -1 : 1;
  });

  const bySupplier: ProductPurchaseSupplierSummary[] = [];
  for (const id of [...new Set(lines.map((line) => line.supplierId))]) {
    const supplierLines = lines.filter((line) => line.supplierId === id);
    const first = supplierLines[0];
    bySupplier.push({
      supplierId: id,
      supplier: first.supplier,
      gstin: first.gstin,
      invoices: invoiceCount(supplierLines),
      hasFuel: supplierLines.some((line) => line.type === 'Fuel'),
      hasProduct: supplierLines.some((line) => line.type === 'Product'),
      totals: totalsFor(supplierLines),
    });
  }

  const productOrder = byProduct.map((row) => row.product);
  const fuelLines = lines.filter((line) => line.type === 'Fuel');
  const productLines = lines.filter((line) => line.type === 'Product');
  const fuelTotals = totalsFor(fuelLines);
  const productTotals = totalsFor(productLines);

  return {
    from,
    to,
    generatedAt,
    filters: { period, supplier, product, category },
    lines,
    productOrder,
    totals: totalsFor(lines),
    fuelTotals,
    productTotals,
    fuelSummary: typeSummaryFor('Fuel', fuelLines, fuelTotals),
    productSummary: typeSummaryFor('Product', productLines, productTotals),
    invoices: invoiceCount(lines),
    byProduct,
    bySupplier,
  };
}
