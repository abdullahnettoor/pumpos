import React from 'react';
import type { ProductPurchaseLine, ProductPurchasesReport } from '@pump/shared';
import {
  KpiStrip,
  PTable,
  ReportDoc,
  SectionTitle,
  amt,
  dShort,
  num,
  qty,
  rs0,
  type PCol,
  type PRow,
  type ReportDocContext,
} from './reportDocKit.js';

/**
 * One line of a supplier invoice. A fuel line comes from a Fuel Purchase (an
 * Office Record: `date` is its Entry Date, VAT, no stock); a product line from
 * a product Purchase (`date` is its Business Date, GST, adds stock).
 */
export type PurchaseLine = ProductPurchaseLine;
export type ProductPurchaseData = ProductPurchasesReport;

type Totals = Pick<PurchaseLine, 'taxable' | 'cgst' | 'sgst' | 'igst' | 'vat' | 'total'>;
const blank = (n: number) => Array.from({ length: n }, () => '');

const REG_COLS: PCol[] = [
  { header: 'Date', flex: 0.65 },
  { header: 'Bill no', flex: 1.25, mono: true },
  { header: 'Bill date', flex: 0.7 },
  { header: 'Product', flex: 2.1, strong: true },
  { header: 'Category', flex: 0.9 },
  { header: 'Qty', flex: 1.15, align: 'right', mono: true },
  { header: 'Rate (₹)', flex: 0.95, align: 'right', mono: true },
  { header: 'Taxable (₹)', flex: 1.35, align: 'right', mono: true },
  { header: 'CGST (₹)', flex: 1, align: 'right', mono: true },
  { header: 'SGST (₹)', flex: 1, align: 'right', mono: true },
  { header: 'IGST (₹)', flex: 0.65, align: 'right', mono: true },
  { header: 'VAT (₹)', flex: 1.2, align: 'right', mono: true },
  { header: 'Total (₹)', flex: 1.4, align: 'right', mono: true, strong: true },
];

/** Totals cells; a tax the lines cannot carry (GST on fuel, VAT on products) prints blank. */
const moneyCells = (t: Totals, gst: boolean, vat: boolean) => [
  amt(t.taxable),
  gst ? amt(t.cgst) : '',
  gst ? amt(t.sgst) : '',
  gst ? amt(t.igst) : '',
  vat ? amt(t.vat) : '',
  amt(t.total),
];

/** The register: one band per supplier, its invoice lines by date, a supplier subtotal. */
export function registerRows(data: ProductPurchaseData): PRow[] {
  const rows: PRow[] = [];
  for (const supplier of data.bySupplier) {
    const ls = data.lines.filter((l) => l.supplierId === supplier.supplierId);
    rows.push({
      kind: 'group',
      label: supplier.supplier,
      detail: `GSTIN ${supplier.gstin} · ${supplier.invoices} invoices · ${supplier.hasFuel ? 'Fuel Purchases (VAT, Entry Date)' : 'Product Purchases (GST, Business Date)'}`,
    });
    for (const l of ls) {
      const fuel = l.type === 'Fuel';
      rows.push({
        cells: [
          dShort(l.date),
          l.billNo,
          dShort(l.billDate),
          l.product,
          l.category,
          qty(l.qty, l.unit, fuel ? 0 : undefined),
          num(l.rate),
          ...moneyCells(l, !fuel, fuel),
        ],
      });
    }
    rows.push({
      kind: 'subtotal',
      cells: [
        `${supplier.supplier} — subtotal`,
        ...blank(6),
        ...moneyCells(supplier.totals, supplier.hasProduct, supplier.hasFuel),
      ],
    });
  }
  rows.push({
    kind: 'total',
    cells: ['Grand total', ...blank(6), ...moneyCells(data.totals, true, true)],
  });
  return rows;
}

const SUM_COLS: PCol[] = [
  { header: 'Product', flex: 2.4, strong: true },
  { header: 'Category', flex: 1.1 },
  { header: 'Invoices', flex: 0.7, align: 'right', mono: true },
  { header: 'Qty', flex: 1.3, align: 'right', mono: true },
  { header: 'Avg rate (₹)', flex: 1, align: 'right', mono: true },
  { header: 'Taxable (₹)', flex: 1.5, align: 'right', mono: true },
  { header: 'GST (ITC) (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'VAT (₹)', flex: 1.3, align: 'right', mono: true },
  { header: 'Total (₹)', flex: 1.5, align: 'right', mono: true, strong: true },
];

/** The product-wise summary: one line per product, a subtotal per type, a grand total. */
export function productSummaryRows(data: ProductPurchaseData): PRow[] {
  const rows: PRow[] = [];
  const types: {
    type: PurchaseLine['type'];
    label: string;
    detail: string;
    summary: ProductPurchaseData['fuelSummary'];
  }[] = [
    {
      type: 'Fuel',
      label: 'Fuel',
      detail: 'VAT, outside GST — not claimable as ITC',
      summary: data.fuelSummary,
    },
    {
      type: 'Product',
      label: 'Products',
      detail: 'GST — input tax credit',
      summary: data.productSummary,
    },
  ];
  for (const t of types) {
    const items = data.byProduct.filter((item) => item.type === t.type);
    if (!items.length) continue;
    const fuel = t.type === 'Fuel';
    rows.push({ kind: 'group', label: t.label, detail: t.detail });
    for (const item of items) {
      rows.push({
        cells: [
          item.product,
          item.category,
          String(item.invoices),
          qty(item.qty, item.unit, fuel ? 0 : undefined),
          num(item.avgRate),
          amt(item.totals.taxable),
          fuel ? '' : amt(item.totals.gst),
          fuel ? amt(item.totals.vat) : '',
          amt(item.totals.total),
        ],
      });
    }
    rows.push({
      kind: 'subtotal',
      cells: [
        `${t.label} subtotal`,
        '',
        String(t.summary.invoices),
        qty(t.summary.qty, fuel ? 'L' : 'Nos', fuel ? 0 : undefined),
        '',
        amt(t.summary.totals.taxable),
        fuel ? '' : amt(t.summary.totals.gst),
        fuel ? amt(t.summary.totals.vat) : '',
        amt(t.summary.totals.total),
      ],
    });
  }
  rows.push({
    kind: 'total',
    cells: [
      'Grand total',
      '',
      String(data.invoices),
      '',
      '',
      amt(data.totals.taxable),
      amt(data.totals.gst),
      amt(data.totals.vat),
      amt(data.totals.total),
    ],
  });
  return rows;
}

export const ProductPurchaseDoc = ({
  data,
  ctx,
}: {
  data: ProductPurchaseData;
  ctx: ReportDocContext;
}) => {
  const f = data.filters;
  const all = data.totals;
  const fuel = data.fuelTotals;
  const products = data.productTotals;
  const invoices = data.invoices;

  return (
    <ReportDoc
      orientation="landscape"
      frame={{
        ...ctx,
        title: 'PRODUCT-WISE PURCHASE REPORT',
        subtitle:
          'What was bought, from whom, on which bill, at what rate and tax — fuel (VAT) and products (GST) in one register, kept apart.',
        filters: [
          { label: 'Period', value: f.period },
          { label: 'Supplier', value: f.supplier },
          { label: 'Product', value: f.product },
          { label: 'Category', value: f.category },
        ],
        notes: [
          {
            text: 'Fuel lines come from Fuel Purchases: Office Records dated by Entry Date (the bill date may be earlier). They record the payable only; fuel stock comes from Decantation (ADR 0007).',
          },
          {
            text: 'Product lines come from product Purchases, dated by their Business Date; each adds stock. Paying any bill is a separate Supplier Payment and is not in this report.',
          },
          {
            text: 'GST input tax credit (ITC) is on products only. Fuel VAT is shown in its own column, is never added to GST and is not claimable as GST ITC. Today’s GST purchase register leaves fuel out.',
          },
          {
            text: 'Category column and Category filter use the organization product category.',
          },
        ],
      }}
      pages={[
        <React.Fragment key="p1">
          <KpiStrip
            items={[
              { l: 'Total purchases', v: rs0(all.total) },
              { l: 'Invoices', v: String(invoices) },
              { l: 'Fuel (incl. VAT)', v: rs0(fuel.total) },
              { l: 'Fuel VAT', v: rs0(fuel.vat) },
              { l: 'Products taxable', v: rs0(products.taxable) },
              { l: 'ITC (GST input)', v: rs0(products.gst) },
            ]}
          />
          <SectionTitle>Purchase register — by supplier</SectionTitle>
          <PTable cols={REG_COLS} rows={registerRows(data)} />
        </React.Fragment>,
        <React.Fragment key="p2">
          <SectionTitle>Product-wise summary</SectionTitle>
          <PTable cols={SUM_COLS} rows={productSummaryRows(data)} />
        </React.Fragment>,
      ]}
    />
  );
};
