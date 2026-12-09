import React from 'react';
import { Text, StyleSheet } from '@react-pdf/renderer';
import {
  formatBusinessRangeLabel,
  formatCalendarDate,
  round2,
  type StockRemark,
  type StockStatementLine,
  type StockStatementReport,
} from '@pump/shared';
import {
  C,
  Column,
  Columns,
  KpiStrip,
  PTable,
  ReportDoc,
  SectionTitle,
  amt,
  commonUnit,
  num,
  pct,
  qty,
  rs0,
  type PCol,
  type PRow,
  type ReportDocContext,
} from './reportDocKit.js';
import { StockVariationChart } from './stockVariationChart.js';

export interface StockStatementFilterLabels {
  category?: string;
  product?: string;
  lowStockOnly?: boolean;
}

const emptyStyles = StyleSheet.create({
  msg: { fontSize: 8.5, color: C.muted, marginTop: 4 },
});

const q = (n: number, unit: string, plus = false) =>
  unit === 'L' || unit === 'kg' ? num(n, 2, plus) : num(n, 0, plus);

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
  { header: 'Remarks', flex: 1.15 },
  { header: 'Reason', flex: 0.95 },
  { header: 'Stock value (₹)', flex: 1.25, align: 'right', mono: true, strong: true },
  { header: 'Flag', flex: 0.55, align: 'center' },
];

const lineRow = (l: StockStatementLine): PRow => {
  const lossOver = l.remark === 'Loss';
  return {
    highlight: lossOver ? 'danger' : l.isLow ? 'warn' : undefined,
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
      amt(l.stockValue),
      l.isLow ? { text: 'Low', color: C.danger, bold: true } : '',
    ],
  };
};

const groupTotal = (label: string, ls: StockStatementLine[], kind: 'subtotal' | 'total'): PRow => {
  const unit = commonUnit(ls.map((l) => l.unit));
  const t = (f: (l: StockStatementLine) => number) => round2(ls.reduce((a, l) => a + f(l), 0));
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
  const lowCount = ls.filter((l) => l.isLow).length;
  return {
    kind,
    cells: [
      label,
      unit ?? '',
      ...qtyCells,
      '',
      '',
      amt(t((l) => l.stockValue)),
      lowCount ? { text: `${lowCount} low`, color: C.danger } : '',
    ],
  };
};

/** The statement: fuel, then products by category, each with a subtotal of stock value. */
export function stockStatementRows(lines: StockStatementLine[]): PRow[] {
  if (lines.length === 0) return [];
  const rows: PRow[] = [];
  const fuel = lines.filter((l) => l.type === 'Fuel');
  const products = lines.filter((l) => l.type === 'Product');
  if (fuel.length > 0) {
    rows.push({
      kind: 'group',
      label: 'Fuel',
      detail: 'litres · Expected = Opening + Receipts − Sales · Variance = Actual Dip − Expected',
    });
    rows.push(...fuel.map(lineRow));
    rows.push(groupTotal('Fuel subtotal', fuel, 'subtotal'));
  }
  if (products.length > 0) {
    for (const cat of [...new Set(products.map((l) => l.category))]) {
      const ls = products.filter((l) => l.category === cat);
      rows.push({
        kind: 'group',
        label: `Product · ${cat}`,
        detail: 'Variance = Physical Count − Expected',
      });
      rows.push(...ls.map(lineRow));
      if (ls.length > 1) rows.push(groupTotal(`${cat} subtotal`, ls, 'subtotal'));
    }
    rows.push(groupTotal('Products subtotal', products, 'subtotal'));
  }
  rows.push(groupTotal('Total stock value', lines, 'total'));
  return rows;
}

const CAT_COLS: PCol[] = [
  { header: 'Category', flex: 2, strong: true },
  { header: 'Items', flex: 0.6, align: 'right', mono: true },
  { header: 'Closing qty', flex: 1.2, align: 'right', mono: true },
  { header: 'Stock value (₹)', flex: 1.4, align: 'right', mono: true, strong: true },
  { header: 'Share', flex: 0.7, align: 'right', mono: true },
  { header: 'Below reorder', flex: 0.9, align: 'right', mono: true },
];

const LOW_COLS: PCol[] = [
  { header: 'Product', flex: 2.2, strong: true },
  { header: 'Closing', flex: 0.9, align: 'right', mono: true },
  { header: 'Reorder', flex: 0.9, align: 'right', mono: true },
  { header: 'Below by', flex: 0.85, align: 'right', mono: true },
  { header: 'Days left', flex: 0.85, align: 'right', mono: true },
];

export const StockStatementDoc = ({
  report,
  filterLabels,
  ctx,
}: {
  report: StockStatementReport;
  filterLabels?: StockStatementFilterLabels;
  ctx: ReportDocContext;
}) => {
  const period = formatBusinessRangeLabel(report.from, report.to);
  const asOf = formatCalendarDate(report.to);

  const catRows: PRow[] = [
    ...report.categoryBreakdown.map((c) => ({
      cells: [
        c.category,
        String(c.itemCount),
        c.closingQty !== null && c.unit ? qty(c.closingQty, c.unit) : '—',
        amt(c.stockValue),
        pct(c.sharePct),
        c.belowReorderCount ? { text: String(c.belowReorderCount), color: C.danger } : '',
      ],
    })),
    {
      kind: 'total',
      cells: [
        'Total',
        String(report.lines.length),
        '',
        amt(report.kpis.totalStockValue),
        '100.0%',
        report.kpis.belowReorderCount
          ? { text: String(report.kpis.belowReorderCount), color: C.danger }
          : '',
      ],
    },
  ];

  const lowRows: PRow[] = report.belowReorder.map((item) => ({
    highlight: 'warn',
    cells: [
      item.product,
      qty(item.closing, item.unit),
      qty(item.reorderLevel, item.unit),
      { text: qty(item.belowBy, item.unit), color: C.danger },
      item.daysLeft !== null ? num(item.daysLeft, 1) : '—',
    ],
  }));

  return (
    <ReportDoc
      orientation="landscape"
      frame={{
        ...ctx,
        title: 'STOCK REPORT — PERIOD STATEMENT',
        subtitle:
          'Opening, receipts, sales, expected vs actual closing, variance, auto-filled remarks and reasons for every product; Expected = Opening + Receipts − Sales, Variance = Actual − Expected.',
        filters: [
          { label: 'Period', value: period },
          { label: 'As of', value: asOf },
          { label: 'Category', value: filterLabels?.category ?? report.filters.category ?? 'All' },
          { label: 'Product', value: filterLabels?.product ?? 'All' },
          {
            label: 'Low stock only',
            value: (filterLabels?.lowStockOnly ?? report.filters.lowStockOnly) ? 'Yes' : 'No',
          },
        ],
        notes: [
          {
            text: 'Formulas: Expected Closing = Opening + Receipts − Sales; Variance = Actual Stock − Expected Stock (red for loss, green for excess). Rows with loss exceeding the per-product tolerance are highlighted red.',
          },
          {
            text: 'Remarks auto-fill from variance and tolerance: OK, Evaporation Loss, Loss, or Excess. Reason for Variance options: Evaporation, Leakage, Meter Error, Spillage, Entry Mistake.',
          },
          {
            text: 'Stock value = Actual closing × current cost price (fuel VAT inclusive; products ex GST). Reorder level applies to products only.',
          },
          ...(report.previewDates.length > 0
            ? [
                {
                  text: `Preview: includes open Business Day(s) (${report.previewDates.map((d) => formatCalendarDate(d)).join(', ')}). Figures will settle on day close.`,
                },
              ]
            : []),
        ],
      }}
      pages={[
        <React.Fragment key="p1">
          <SectionTitle>{`Stock statement — ${period}`}</SectionTitle>
          {report.lines.length === 0 ? (
            <Text style={emptyStyles.msg}>No stock items match the selected filters.</Text>
          ) : (
            <PTable cols={COLS} rows={stockStatementRows(report.lines)} />
          )}
        </React.Fragment>,
        <React.Fragment key="p2">
          <KpiStrip
            items={[
              { l: 'Total stock value', v: rs0(report.kpis.totalStockValue) },
              { l: 'Fuel stock value', v: rs0(report.kpis.fuelStockValue) },
              { l: 'Product stock value', v: rs0(report.kpis.productStockValue) },
              {
                l: 'Loss over tolerance',
                v: String(report.kpis.lossOverToleranceCount),
                c: report.kpis.lossOverToleranceCount ? C.danger : C.success,
              },
              {
                l: 'Items below reorder',
                v: String(report.kpis.belowReorderCount),
                c: report.kpis.belowReorderCount ? C.amber : C.success,
              },
            ]}
          />
          {report.variationGraph ? (
            <>
              <SectionTitle>Daily stock variation graph</SectionTitle>
              <StockVariationChart
                title={`Daily variance (${report.variationGraph.unit}) & cumulative trend — ${report.variationGraph.label}`}
                subtitle={`Tolerance: ±${pct(report.variationGraph.tolerancePct)} of daily sales · Red = loss, Green = excess · Highlighted bands mark abnormal days`}
                unit={report.variationGraph.unit}
                points={report.variationGraph.points}
              />
            </>
          ) : null}
          <Columns>
            <Column>
              <SectionTitle>Stock value by category</SectionTitle>
              {report.categoryBreakdown.length === 0 ? (
                <Text style={emptyStyles.msg}>No categories to summarise.</Text>
              ) : (
                <PTable cols={CAT_COLS} rows={catRows} />
              )}
            </Column>
            <Column>
              <SectionTitle>Items below reorder</SectionTitle>
              {lowRows.length === 0 ? (
                <Text style={emptyStyles.msg}>All products are at or above reorder level.</Text>
              ) : (
                <PTable cols={LOW_COLS} rows={lowRows} />
              )}
            </Column>
          </Columns>
        </React.Fragment>,
      ]}
    />
  );
};
