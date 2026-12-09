import {
  FUEL_CATEGORY,
  byNaturalField,
  formatBusinessRangeLabel,
  reportCategory,
  round2,
  sameCategory,
  shiftDisplayLabel,
  unitLabel,
  type ProductSalesDailyRow,
  type ProductSalesFilterOptions,
  type ProductSalesFuelColumn,
  type ProductSalesFuelDetailLine,
  type ProductSalesLine,
  type ProductSalesReport,
} from '@pump/shared';
import { computeLineTax } from '../../finance/tax/index.js';
import type {
  ProductSalesFuelReadingSourceRow,
  ProductSalesItemSourceRow,
  ProductSalesReportQuery,
  ProductSalesReportSource,
} from './ports.js';

const roundQty = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;

function matchesFuelReading(
  row: ProductSalesFuelReadingSourceRow,
  q: ProductSalesReportQuery,
): boolean {
  if (q.category && !sameCategory(FUEL_CATEGORY, q.category)) return false;
  if (q.productId && row.productId !== q.productId) return false;
  if (q.shiftId && row.shiftId !== q.shiftId) return false;
  if (q.nozzleId && row.nozzleId !== q.nozzleId) return false;
  if (q.attendantId && row.attendantId !== q.attendantId) return false;
  return true;
}

function matchesProductItem(row: ProductSalesItemSourceRow, q: ProductSalesReportQuery): boolean {
  // Nozzles only dispense tank fuel; filtering by nozzle yields no merchandise lines.
  if (q.nozzleId) return false;
  if (q.category) {
    const cat = reportCategory({ productType: row.productType, category: row.productCategory });
    if (!sameCategory(cat, q.category)) return false;
  }
  if (q.productId && row.productId !== q.productId) return false;
  if (q.shiftId && row.shiftId !== q.shiftId) return false;
  if (q.attendantId && row.attendantId !== q.attendantId) return false;
  return true;
}

function pushRate(acc: { minRate: number | null; maxRate: number | null }, rate: number | null) {
  if (rate === null || !Number.isFinite(rate) || rate <= 0) return;
  const r = round2(rate);
  acc.minRate = acc.minRate === null ? r : Math.min(acc.minRate, r);
  acc.maxRate = acc.maxRate === null ? r : Math.max(acc.maxRate, r);
}

function buildFilterOptions(source: ProductSalesReportSource): ProductSalesFilterOptions {
  const products = source.filterOptions.products
    .map((p) => {
      const type: 'Fuel' | 'Product' = p.productType === 'FUEL' ? 'Fuel' : 'Product';
      return {
        id: p.id,
        name: p.name,
        category: reportCategory({ productType: p.productType, category: p.category }),
        type,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const seenCats = new Set<string>();
  const categories: string[] = [];
  for (const p of products) {
    if (!seenCats.has(p.category)) {
      seenCats.add(p.category);
      categories.push(p.category);
    }
  }
  categories.sort((a, b) => {
    if (a === FUEL_CATEGORY) return -1;
    if (b === FUEL_CATEGORY) return 1;
    return a.localeCompare(b);
  });

  const shifts = [...source.filterOptions.shifts]
    .sort(
      (a, b) =>
        a.businessDate.localeCompare(b.businessDate) ||
        (a.shiftSequence ?? 0) - (b.shiftSequence ?? 0),
    )
    .map((s) => ({
      id: s.id,
      label: shiftDisplayLabel({
        businessDate: s.businessDate,
        shiftSequence: s.shiftSequence,
        shiftId: s.id,
      }),
      templateName: s.templateName,
      businessDate: s.businessDate,
    }));

  const nozzles = [...source.filterOptions.nozzles].sort(byNaturalField((n) => n.name));
  const attendants = [...source.filterOptions.attendants].sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  return { categories, products, shifts, nozzles, attendants };
}

/**
 * Pure composition of the Product-wise Sales report (R01, #735).
 *
 * No I/O, no side effects: composes summary lines (Fuel VAT vs Product GST),
 * fuel nozzle › shift › attendant detail, daily sales & fuel-rate matrix, and
 * previous-period comparisons from the reader's source data.
 */
export function composeProductSalesReport(
  source: ProductSalesReportSource,
  query: ProductSalesReportQuery,
  generatedAt: string,
): ProductSalesReport {
  const fuelRows = source.fuelReadings.filter((r) => matchesFuelReading(r, query));
  const itemRows = source.productSales.filter((r) => matchesProductItem(r, query));

  // --- Fuel aggregation per product ---
  interface FuelBucket {
    productId: string;
    product: string;
    code: string;
    unit: string;
    taxCategory: ProductSalesFuelReadingSourceRow['taxCategory'];
    vatRate: number | null;
    qty: number;
    total: number;
    minRate: number | null;
    maxRate: number | null;
  }
  const fuelByProduct = new Map<string, FuelBucket>();
  for (const r of fuelRows) {
    let b = fuelByProduct.get(r.productId);
    if (!b) {
      b = {
        productId: r.productId,
        product: r.productName,
        code: r.productCode,
        unit: unitLabel(r.productUnit),
        taxCategory: r.taxCategory,
        vatRate: r.vatRate,
        qty: 0,
        total: 0,
        minRate: null,
        maxRate: null,
      };
      fuelByProduct.set(r.productId, b);
    }
    b.qty += r.netVolume;
    b.total += r.salesValue;
    const rate =
      r.netVolume > 0 ? r.salesValue / r.netVolume : r.unitPrice > 0 ? r.unitPrice : null;
    pushRate(b, rate);
  }

  const fuelLines: ProductSalesLine[] = [...fuelByProduct.values()]
    .map((b) => {
      const qty = roundQty(b.qty);
      const total = round2(b.total);
      const avgRate = qty > 0 ? round2(total / qty) : 0;
      const tax = computeLineTax(
        {
          taxCategory: b.taxCategory,
          taxableAmount: total,
          vatRatePct: b.vatRate,
          inclusive: true,
        },
        false,
      );
      return {
        productId: b.productId,
        product: b.product,
        code: b.code,
        category: FUEL_CATEGORY,
        type: 'Fuel' as const,
        unit: b.unit,
        qty,
        avgRate,
        minRate: b.minRate,
        maxRate: b.maxRate,
        taxable: tax.taxableAmount,
        cgst: 0,
        sgst: 0,
        igst: 0,
        cess: 0,
        vat: tax.vat,
        total: tax.total,
      };
    })
    .sort(byNaturalField((l) => l.product));

  // --- Non-fuel product aggregation per product ---
  interface ItemBucket {
    productId: string;
    product: string;
    code: string;
    category: string;
    unit: string;
    qty: number;
    taxable: number;
    cgst: number;
    sgst: number;
    igst: number;
    cess: number;
    vat: number;
    total: number;
    minRate: number | null;
    maxRate: number | null;
  }
  const itemByProduct = new Map<string, ItemBucket>();
  for (const r of itemRows) {
    let b = itemByProduct.get(r.productId);
    if (!b) {
      b = {
        productId: r.productId,
        product: r.productName,
        code: r.productCode,
        category: reportCategory({ productType: r.productType, category: r.productCategory }),
        unit: unitLabel(r.unit),
        qty: 0,
        taxable: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
        cess: 0,
        vat: 0,
        total: 0,
        minRate: null,
        maxRate: null,
      };
      itemByProduct.set(r.productId, b);
    }
    b.qty += r.qty;
    b.taxable += r.taxable;
    b.cgst += r.cgst;
    b.sgst += r.sgst;
    b.igst += r.igst;
    b.cess += r.cess;
    b.vat += r.vat;
    b.total += r.total;
    const rate = r.qty > 0 ? r.total / r.qty : null;
    pushRate(b, rate);
  }

  const productLines: ProductSalesLine[] = [...itemByProduct.values()]
    .map((b) => {
      const qty = roundQty(b.qty);
      const total = round2(b.total);
      const avgRate = qty > 0 ? round2(total / qty) : 0;
      return {
        productId: b.productId,
        product: b.product,
        code: b.code,
        category: b.category,
        type: 'Product' as const,
        unit: b.unit,
        qty,
        avgRate,
        minRate: b.minRate,
        maxRate: b.maxRate,
        taxable: round2(b.taxable),
        cgst: round2(b.cgst),
        sgst: round2(b.sgst),
        igst: round2(b.igst),
        cess: round2(b.cess),
        vat: round2(b.vat),
        total,
      };
    })
    .sort((a, b) => a.category.localeCompare(b.category) || a.product.localeCompare(b.product));

  const lines = [...fuelLines, ...productLines];

  // --- Fuel detail: nozzle › shift › attendant ---
  const fuelDetail: ProductSalesFuelDetailLine[] = fuelRows
    .map((r) => ({
      date: r.businessDate,
      shiftId: r.shiftId,
      shiftLabel: shiftDisplayLabel({
        businessDate: r.businessDate,
        shiftSequence: r.shiftSequence,
        shiftId: r.shiftId,
      }),
      shiftTemplateName: r.shiftTemplateName,
      nozzleId: r.nozzleId,
      nozzle: r.nozzleName,
      du: r.duName,
      productId: r.productId,
      product: r.productName,
      attendantId: r.attendantId,
      attendant: r.attendantName ?? '—',
      opening: r.openingReading,
      closing: r.closingReading,
      testing: roundQty(r.testingVolume),
      netL: roundQty(r.netVolume),
      unit: unitLabel(r.productUnit),
      rate: round2(r.unitPrice),
      value: round2(r.salesValue),
      _seq: r.shiftSequence ?? 0,
    }))
    .sort((a, b) => {
      const byDate = a.date.localeCompare(b.date);
      if (byDate !== 0) return byDate;
      const bySeq = a._seq - b._seq;
      if (bySeq !== 0) return bySeq;
      return byNaturalField<typeof a>((x) => x.nozzle)(a, b);
    })
    .map(({ _seq: _, ...rest }) => rest);

  // --- Daily sales & rate per fuel product ---
  const fuelColumns: ProductSalesFuelColumn[] = fuelLines.map((f) => ({
    productId: f.productId,
    name: f.product,
    code: f.code,
    unit: f.unit,
  }));

  const dayStatusMap = new Map<string, string>();
  for (const d of source.days) {
    dayStatusMap.set(d.businessDate, d.status);
  }

  interface DayAcc {
    fuelL: number;
    fuelValue: number;
    productValue: number;
    byFuel: Map<string, { qty: number; value: number; fallbackRate: number | null }>;
  }
  const byDay = new Map<string, DayAcc>();
  const ensureDay = (date: string): DayAcc => {
    let d = byDay.get(date);
    if (!d) {
      d = { fuelL: 0, fuelValue: 0, productValue: 0, byFuel: new Map() };
      byDay.set(date, d);
    }
    return d;
  };

  for (const r of fuelRows) {
    const d = ensureDay(r.businessDate);
    d.fuelL += r.netVolume;
    d.fuelValue += r.salesValue;
    const f = d.byFuel.get(r.productId) ?? { qty: 0, value: 0, fallbackRate: null };
    f.qty += r.netVolume;
    f.value += r.salesValue;
    if (r.unitPrice > 0) f.fallbackRate = round2(r.unitPrice);
    d.byFuel.set(r.productId, f);
  }

  for (const r of itemRows) {
    const d = ensureDay(r.businessDate);
    d.productValue += r.total;
  }

  const fuelUnits = [...new Set(fuelLines.map((l) => l.unit))];
  const fuelUnit = fuelLines.length === 0 ? 'L' : fuelUnits.length === 1 ? fuelUnits[0] : null;

  const daily: ProductSalesDailyRow[] = [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, d]) => {
      const ratesByProduct: Record<string, number | null> = {};
      for (const col of fuelColumns) {
        const entry = d.byFuel.get(col.productId);
        if (!entry) {
          ratesByProduct[col.productId] = null;
        } else if (entry.qty > 0) {
          ratesByProduct[col.productId] = round2(entry.value / entry.qty);
        } else {
          ratesByProduct[col.productId] = entry.fallbackRate;
        }
      }
      const fuelValue = round2(d.fuelValue);
      const productValue = round2(d.productValue);
      return {
        date,
        isPreview: dayStatusMap.get(date) !== 'CLOSED',
        fuelL: fuelUnit === null ? null : roundQty(d.fuelL),
        ratesByProduct,
        fuelValue,
        productValue,
        total: round2(fuelValue + productValue),
      };
    });

  // --- Preview dates & KPI totals ---
  const previewDates = source.days
    .filter(
      (d) => d.status !== 'CLOSED' && d.businessDate >= query.from && d.businessDate <= query.to,
    )
    .map((d) => d.businessDate)
    .sort();

  const fuelVolume = roundQty(fuelLines.reduce((acc, l) => acc + l.qty, 0));
  const productSales = round2(productLines.reduce((acc, l) => acc + l.total, 0));
  const fuelSales = round2(fuelLines.reduce((acc, l) => acc + l.total, 0));
  const gstTotal = round2(
    productLines.reduce((acc, l) => acc + l.cgst + l.sgst + l.igst + l.cess, 0),
  );
  const vatTotal = round2(fuelLines.reduce((acc, l) => acc + l.vat, 0));

  return {
    stationId: query.stationId,
    from: query.from,
    to: query.to,
    generatedAt,
    filters: {
      category: query.category ?? null,
      productId: query.productId ?? null,
      shiftId: query.shiftId ?? null,
      nozzleId: query.nozzleId ?? null,
      attendantId: query.attendantId ?? null,
    },
    previewDates,
    kpis: {
      totalSales: round2(fuelSales + productSales),
      fuelVolume,
      fuelUnit,
      productSales,
      gstTotal,
      vatTotal,
    },
    lines,
    fuelDetail,
    fuelColumns,
    daily,
    previous:
      query.shiftId || !source.previous
        ? null
        : {
            from: query.previousFrom,
            to: query.previousTo,
            label: formatBusinessRangeLabel(query.previousFrom, query.previousTo),
            total: round2(source.previous.total),
            fuelL: roundQty(source.previous.fuelL),
            productValue: round2(source.previous.productValue),
          },
    availableFilters: buildFilterOptions(source),
  };
}
