import React from 'react';
import { Text, StyleSheet } from '@react-pdf/renderer';
import {
  formatBusinessRangeLabel,
  formatCalendarDate,
  groupStockStatementLines,
  round2,
  stockRemarkTone,
  stockStatementQuantityDecimals,
  type StockRemarkTone,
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
  num(n, stockStatementQuantityDecimals(unit), plus);

const REMARK_TONE_COLORS: Record<StockRemarkTone, string> = {
  danger: C.danger,
  warning: C.amber,
  success: C.success,
  muted: C.muted,
};

const remarkTone = (remark: Parameters<typeof stockRemarkTone>[0]) =>
  REMARK_TONE_COLORS[stockRemarkTone(remark)];

const totalStockValue = (lines: readonly StockStatementLine[]): number | null =>
  lines.some((line) => line.stockValue === null)
    ? null
    : round2(lines.reduce((sum, line) => sum + (line.stockValue ?? 0), 0));

const amtOrDash = (value: number | null) => (value === null ? '—' : amt(value));
const rs0OrDash = (value: number | null) => (value === null ? '—' : rs0(value));

const COLS: PCol[] = [
  { header: 'Product', flex: 2.1, strong: true },
  { header: 'Unit', flex: 0.4 },
  { header: 'Opening', flex: 1.0, align: 'right', mono: true },
  { header: 'Receipts', flex: 1.0, align: 'right', mono: true },
  { header: 'Sales', flex: 1.0, align: 'right', mono: true },
  { header: 'Adjustments', flex: 0.9, align: 'right', mono: true },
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
      q(l.adjustedQty, l.unit, true),
      q(l.expectedClosing, l.unit),
      q(l.closing, l.unit),
      l.variance
        ? {
            text: q(l.variance, l.unit, true),
            color: l.variance < 0 ? C.danger : C.success,
            bold: lossOver,
          }
        : '0',
      { text: l.remark, color: remarkTone(l.remark), bold: lossOver },
      l.reason ?? '—',
      amtOrDash(l.stockValue),
      l.isLow ? { text: 'Low', color: C.danger, bold: true } : '',
    ],
  };
};

const groupTotal = (label: string, ls: StockStatementLine[], kind: 'subtotal' | 'total'): PRow => {
  const unit = commonUnit(ls.map((l) => l.unit));
  const t = (f: (l: StockStatementLine) => number) => round2(ls.reduce((a, l) => a + f(l), 0));
  const netVar = t((l) => l.variance);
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
          t((l) => l.adjustedQty),
          unit,
          true,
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
    : ['', '', '', '', '', '', ''];
  const lowCount = ls.filter((l) => l.isLow).length;
  return {
    kind,
    cells: [
      label,
      unit ?? '',
      ...qtyCells,
      '',
      '',
      amtOrDash(totalStockValue(ls)),
      lowCount ? { text: `${lowCount} low`, color: C.danger } : '',
    ],
  };
};

/** The statement: fuel, then products by category, each with a subtotal of stock value. */
export function stockStatementRows(lines: StockStatementLine[]): PRow[] {
  if (lines.length === 0) return [];
  const rows: PRow[] = [];
  const groups = groupStockStatementLines(lines);
  for (const group of groups) {
    rows.push({ kind: 'group', label: group.label, detail: group.detail });
    rows.push(...group.lines.map(lineRow));
    if (group.kind === 'fuel' || group.lines.length > 1) {
      rows.push(
        groupTotal(
          group.kind === 'fuel' ? 'Fuel subtotal' : `${group.category} subtotal`,
          group.lines,
          'subtotal',
        ),
      );
    }
  }
  const productLines = groups
    .filter((group) => group.kind === 'product-category')
    .flatMap((group) => group.lines);
  if (productLines.length > 0) rows.push(groupTotal('Products subtotal', productLines, 'subtotal'));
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

export function stockStatementCategoryRows(report: StockStatementReport): PRow[] {
  const totalSharePct = report.categoryBreakdown.some((category) => category.sharePct === null)
    ? null
    : round2(report.categoryBreakdown.reduce((sum, category) => sum + (category.sharePct ?? 0), 0));

  return [
    ...report.categoryBreakdown.map((c) => ({
      cells: [
        c.category,
        String(c.itemCount),
        c.closingQty !== null && c.unit ? qty(c.closingQty, c.unit) : '—',
        amtOrDash(c.stockValue),
        c.sharePct === null ? '—' : pct(c.sharePct),
        c.belowReorderCount ? { text: String(c.belowReorderCount), color: C.danger } : '',
      ],
    })),
    {
      kind: 'total',
      cells: [
        'Total',
        String(report.lines.length),
        '',
        amtOrDash(report.kpis.totalStockValue),
        totalSharePct === null ? '—' : pct(totalSharePct),
        report.kpis.belowReorderCount
          ? { text: String(report.kpis.belowReorderCount), color: C.danger }
          : '',
      ],
    },
  ];
}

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
  const catRows = stockStatementCategoryRows(report);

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
          'Opening, receipts, sales, adjustments, expected vs actual closing, variance, auto-filled remarks and reasons for every product; Expected = Opening + Receipts − Sales + Adjustments, Variance = Actual − Expected.',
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
            text: 'Formulas: Expected Closing = Opening + Receipts − Sales + Adjustments; Variance = Actual Stock − Expected Stock (red for loss, green for excess). Rows with loss exceeding the per-product tolerance are highlighted red.',
          },
          {
            text: 'Remarks auto-fill from variance and tolerance: OK, Evaporation Loss, Loss, or Excess. Reason for Variance options: Evaporation, Leakage, Meter Error, Spillage, Entry Mistake.',
          },
          {
            text: 'Stock value = Actual closing × current cost price (fuel VAT inclusive; products ex GST). Cost figures show — without View purchase prices / costs. Reorder level applies to products only.',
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
              { l: 'Total stock value', v: rs0OrDash(report.kpis.totalStockValue) },
              { l: 'Fuel stock value', v: rs0OrDash(report.kpis.fuelStockValue) },
              { l: 'Product stock value', v: rs0OrDash(report.kpis.productStockValue) },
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
