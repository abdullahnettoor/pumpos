import React from 'react';
import {
  C,
  Column,
  Columns,
  KpiStrip,
  PTable,
  ProposalDoc,
  SectionTitle,
  amt,
  num,
  pct,
  qty,
  rs0,
  type PCol,
  type PRow,
  type ProposalContext,
} from './shared.js';
import { StockVariationChart, type StockVariationPoint } from './charts.js';

export type StockRemark = 'Loss' | 'Evaporation Loss' | 'Excess' | 'OK';
export type VarianceReason =
  | 'Evaporation'
  | 'Leakage'
  | 'Meter Error'
  | 'Spillage'
  | 'Entry Mistake';

/** Auto-fill remark from variance and per-product tolerance (% of sales). */
export function autoStockRemark(
  variance: number,
  sales: number,
  tolerancePct: number,
  isFuel: boolean,
): StockRemark {
  if (Math.abs(variance) < 0.005) return 'OK';
  const limit = sales > 0 ? (sales * tolerancePct) / 100 : 0;
  if (variance < -limit) return 'Loss';
  if (variance > limit) return 'Excess';
  if (variance < 0 && isFuel) return 'Evaporation Loss';
  return 'OK';
}

/** One product's stock over the period, from its stock movements. */
export interface StockLine {
  product: string;
  /** Group-B product category pick-list. */
  category: string;
  type: 'Fuel' | 'Product';
  unit: 'L' | 'Nos';
  opening: number;
  /** Fuel: measured Decantation receipts; products: Purchases. */
  inQty: number;
  /** Fuel: nozzle litres net of testing; products: Product Sales. */
  outQty: number;
  /** Expected Closing = Opening + Receipts − Sales. */
  expectedClosing: number;
  /** Actual Closing = physical dip / physical count. */
  closing: number;
  /** Variance = Actual Stock − Expected Stock (negative = loss, positive = excess). */
  adjust: number;
  /** Group-B: per-product tolerance (% of sales). */
  tolerancePct: number;
  /** Auto-filled from variance and tolerance setting. */
  remark: StockRemark;
  /** Group-B: selected reason when a variance is recorded. */
  reason?: VarianceReason;
  /** Current cost price per unit (fuel VAT inclusive; products ex GST). */
  rate: number;
  /** Group B: products only (fuel is watched by Days of Cover). */
  reorderLevel?: number;
}

export interface StockStatementData {
  filters: {
    period: string;
    asOf: string;
    category: string;
    product: string;
    lowStockOnly: string;
  };
  lines: StockLine[];
  /** Daily variance series for the Daily Stock Variation Graph (selected product / tank). */
  variationGraph: {
    label: string;
    tolerancePct: number;
    points: StockVariationPoint[];
  };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
export const stockValue = (l: StockLine) => r2(l.closing * l.rate);
export const isLow = (l: StockLine) => l.reorderLevel !== undefined && l.closing < l.reorderLevel;
export const isLossOverTolerance = (l: StockLine) => l.remark === 'Loss';
const q = (n: number, unit: string, plus = false) =>
  unit === 'L' ? num(n, 2, plus) : num(n, 0, plus);

const remarkTone = (r: StockRemark): string | undefined =>
  r === 'Loss'
    ? C.danger
    : r === 'Excess'
      ? C.success
      : r === 'Evaporation Loss'
        ? C.amber
        : C.muted;

const COLS: PCol[] = [
  { header: 'Product', flex: 2.1, strong: true },
  { header: 'Unit', flex: 0.4 },
  { header: 'Opening', flex: 1.0, align: 'right', mono: true },
  { header: 'Receipts', flex: 1.0, align: 'right', mono: true },
  { header: 'Sales', flex: 1.0, align: 'right', mono: true },
  { header: 'Expected', flex: 1.05, align: 'right', mono: true },
  { header: 'Actual', flex: 1.05, align: 'right', mono: true, strong: true },
  { header: 'Variance', flex: 0.9, align: 'right', mono: true },
  { header: 'Remarks', flex: 1.15, proposed: true },
  { header: 'Reason', flex: 0.95, proposed: true },
  { header: 'Stock value (₹)', flex: 1.25, align: 'right', mono: true, strong: true },
  { header: 'Flag', flex: 0.55, align: 'center', proposed: true },
];

const lineRow = (l: StockLine): PRow => {
  const low = isLow(l);
  const lossOver = isLossOverTolerance(l);
  return {
    highlight: lossOver ? 'danger' : low ? 'warn' : undefined,
    cells: [
      { text: l.product, detail: l.category },
      l.unit,
      q(l.opening, l.unit),
      q(l.inQty, l.unit),
      q(l.outQty, l.unit),
      q(l.expectedClosing, l.unit),
      q(l.closing, l.unit),
      l.adjust
        ? {
            text: q(l.adjust, l.unit, true),
            color: l.adjust < 0 ? C.danger : C.success,
            bold: lossOver,
          }
        : '0',
      { text: l.remark, color: remarkTone(l.remark), bold: lossOver },
      l.reason ?? '—',
      amt(stockValue(l)),
      low ? { text: 'Low', color: C.danger, bold: true } : '',
    ],
  };
};

/** Quantities add up only within one unit; a mixed group prints value alone. */
const groupTotal = (label: string, ls: StockLine[], kind: 'subtotal' | 'total'): PRow => {
  const unit = ls.every((l) => l.unit === ls[0].unit) ? ls[0].unit : undefined;
  const t = (f: (l: StockLine) => number) => r2(ls.reduce((a, l) => a + f(l), 0));
  const netVar = t((l) => l.adjust);
  const qtyCells = unit
    ? [
        q(
          t((l) => l.opening),
          unit,
        ),
        q(
          t((l) => l.inQty),
          unit,
        ),
        q(
          t((l) => l.outQty),
          unit,
        ),
        q(
          t((l) => l.expectedClosing),
          unit,
        ),
        q(
          t((l) => l.closing),
          unit,
        ),
        netVar ? { text: q(netVar, unit, true), color: netVar < 0 ? C.danger : C.success } : '',
      ]
    : ['', '', '', '', '', ''];
  const low = ls.filter(isLow).length;
  return {
    kind,
    cells: [
      label,
      unit ?? '',
      ...qtyCells,
      '',
      '',
      amt(t(stockValue)),
      low ? { text: `${low} low`, color: C.danger } : '',
    ],
  };
};

/** The statement: fuel, then products by category, each with a subtotal of stock value. */
export function stockRows(lines: StockLine[]): PRow[] {
  const rows: PRow[] = [];
  const fuel = lines.filter((l) => l.type === 'Fuel');
  const products = lines.filter((l) => l.type === 'Product');
  rows.push({
    kind: 'group',
    label: 'Fuel',
    detail: 'litres · Expected = Opening + Receipts − Sales · Variance = Actual Dip − Expected',
  });
  rows.push(...fuel.map(lineRow));
  rows.push(groupTotal('Fuel subtotal', fuel, 'subtotal'));
  for (const cat of [...new Set(products.map((l) => l.category))]) {
    const ls = products.filter((l) => l.category === cat);
    rows.push({
      kind: 'group',
      label: `Product · ${cat}`,
      detail: 'Nos · Variance = Physical Count − Expected',
    });
    rows.push(...ls.map(lineRow));
    if (ls.length > 1) rows.push(groupTotal(`${cat} subtotal`, ls, 'subtotal'));
  }
  rows.push(groupTotal('Products subtotal', products, 'subtotal'));
  rows.push(groupTotal('Total stock value', lines, 'total'));
  return rows;
}

const CAT_COLS: PCol[] = [
  { header: 'Category', flex: 2, strong: true, proposed: true },
  { header: 'Items', flex: 0.6, align: 'right', mono: true },
  { header: 'Closing qty', flex: 1.2, align: 'right', mono: true },
  { header: 'Stock value (₹)', flex: 1.4, align: 'right', mono: true, strong: true },
  { header: 'Share', flex: 0.7, align: 'right', mono: true },
  { header: 'Below reorder', flex: 0.9, align: 'right', mono: true, proposed: true },
];

/** One line per category: what the period closed with and its share of the stock value. */
export function categoryRows(lines: StockLine[], total: number): PRow[] {
  const cats = [...new Set(lines.map((l) => l.category))];
  return [
    ...cats.map((cat) => {
      const ls = lines.filter((l) => l.category === cat);
      const value = r2(ls.reduce((a, l) => a + stockValue(l), 0));
      const low = ls.filter(isLow).length;
      return {
        cells: [
          cat,
          String(ls.length),
          qty(r2(ls.reduce((a, l) => a + l.closing, 0)), ls[0].unit),
          amt(value),
          pct((value / total) * 100),
          low ? { text: String(low), color: C.danger } : '',
        ],
      };
    }),
    {
      kind: 'total' as const,
      cells: [
        'All categories',
        String(lines.length),
        '',
        amt(total),
        pct(100),
        String(lines.filter(isLow).length),
      ],
    },
  ];
}

const LOW_COLS: PCol[] = [
  { header: 'Product', flex: 2.2, strong: true },
  { header: 'Closing', flex: 0.85, align: 'right', mono: true },
  { header: 'Reorder', flex: 0.85, align: 'right', mono: true, proposed: true },
  { header: 'Below by', flex: 0.85, align: 'right', mono: true },
  { header: 'Days left', flex: 0.85, align: 'right', mono: true },
];

export const StockStatementDoc = ({
  data,
  ctx,
}: {
  data: StockStatementData;
  ctx: ProposalContext;
}) => {
  const f = data.filters;
  const total = r2(data.lines.reduce((a, l) => a + stockValue(l), 0));
  const fuelValue = r2(
    data.lines.filter((l) => l.type === 'Fuel').reduce((a, l) => a + stockValue(l), 0),
  );
  const productValue = r2(total - fuelValue);
  const low = data.lines.filter(isLow);
  const lossOver = data.lines.filter(isLossOverTolerance);
  const days = 31;

  return (
    <ProposalDoc
      orientation="landscape"
      frame={{
        ...ctx,
        title: 'STOCK REPORT — PERIOD STATEMENT',
        subtitle:
          'Opening, receipts, sales, expected vs actual closing, variance, auto-filled remarks and reasons for every product; Expected = Opening + Receipts − Sales, Variance = Actual − Expected.',
        filters: [
          { label: 'Period', value: f.period },
          { label: 'As of', value: f.asOf },
          { label: 'Category', value: f.category, proposed: true },
          { label: 'Product', value: f.product },
          { label: 'Low stock only', value: f.lowStockOnly, proposed: true },
        ],
        notes: [
          {
            text: 'Formulas: Expected Closing = Opening + Receipts − Sales; Variance = Actual Stock − Expected Stock (red for loss, green for excess). Rows with loss exceeding the per-product tolerance are highlighted red.',
          },
          {
            text: 'Remarks (marked *) auto-fill from variance and tolerance: OK, Evaporation Loss, Loss, or Excess. Reason for Variance options: Evaporation, Leakage, Meter Error, Spillage, Entry Mistake.',
            needs: 'per-product tolerance setting + variance reason field, group B',
          },
          {
            text: 'Common reasons for fuel loss: evaporation & temperature changes, small meter errors (normal), leakage (tank/pipes/joints/nozzle seals), spillage during unloading/filling, short tanker delivery, dip reading errors, wrong entries, theft or unrecorded testing/sample draws.',
          },
          {
            text: 'Stock value = Actual closing × current cost price (fuel VAT inclusive; products ex GST). Reorder level and Low stock flag (marked *) wait on group B.',
          },
        ],
      }}
      pages={[
        <React.Fragment key="p1">
          <SectionTitle>Stock statement — Oct 2026</SectionTitle>
          <PTable cols={COLS} rows={stockRows(data.lines)} />
        </React.Fragment>,
        <React.Fragment key="p2">
          <KpiStrip
            items={[
              { l: 'Total stock value', v: rs0(total) },
              { l: 'Fuel stock value', v: rs0(fuelValue) },
              { l: 'Product stock value', v: rs0(productValue) },
              {
                l: 'Loss over tolerance*',
                v: String(lossOver.length),
                c: lossOver.length ? C.danger : C.success,
              },
              {
                l: 'Items below reorder*',
                v: String(low.length),
                c: low.length ? C.amber : C.success,
              },
            ]}
          />
          <SectionTitle>Daily stock variation graph</SectionTitle>
          <StockVariationChart
            title={`Daily variance (L) & cumulative trend — ${data.variationGraph.label}`}
            subtitle={`Tolerance: ±${pct(data.variationGraph.tolerancePct)} of daily sales · Red = loss, Green = excess · Highlighted bands mark abnormal days (possible tank leakage)`}
            points={data.variationGraph.points}
          />
          <Columns>
            <Column flex={1.3}>
              <SectionTitle>Stock value by category</SectionTitle>
              <PTable cols={CAT_COLS} rows={categoryRows(data.lines, total)} />
            </Column>
            <Column flex={1}>
              <SectionTitle tag="proposed · reorder level">Items below reorder</SectionTitle>
              <PTable
                cols={LOW_COLS}
                rows={low.map((l) => {
                  const perDay = l.outQty / days;
                  return {
                    highlight: 'warn' as const,
                    cells: [
                      l.product,
                      qty(l.closing, l.unit),
                      qty(l.reorderLevel ?? 0, l.unit),
                      { text: qty((l.reorderLevel ?? 0) - l.closing, l.unit), color: C.danger },
                      num(l.closing / perDay, 1),
                    ],
                  };
                })}
              />
            </Column>
          </Columns>
        </React.Fragment>,
      ]}
    />
  );
};
