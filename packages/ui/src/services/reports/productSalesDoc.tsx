import React from 'react';
import { Text, StyleSheet } from '@react-pdf/renderer';
import {
  formatBusinessRangeLabel,
  formatCalendarDate,
  type ProductSalesDailyRow,
  type ProductSalesLine,
  type ProductSalesReport,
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
  dShort,
  formatRateRange,
  num,
  qty,
  rs0,
  type PCol,
  type PRow,
  type ReportDocContext,
} from './reportDocKit.js';
import { formatPeriodDelta } from '../../utils/format.js';

export interface ProductSalesFilterLabels {
  category?: string;
  product?: string;
  shift?: string;
  nozzle?: string;
  attendant?: string;
}

const emptyStyles = StyleSheet.create({
  msg: { fontSize: 8.5, color: C.muted, marginTop: 4 },
});

const COLS: PCol[] = [
  { header: 'Product', flex: 2.3, strong: true },
  { header: 'Category', flex: 1.1 },
  { header: 'Type', flex: 0.7 },
  { header: 'Qty', flex: 1.2, align: 'right', mono: true },
  { header: 'Avg rate (₹)', flex: 0.95, align: 'right', mono: true },
  { header: 'Rate / day (₹)', flex: 1.1, align: 'right', mono: true },
  { header: 'Taxable (₹)', flex: 1.35, align: 'right', mono: true },
  { header: 'CGST (₹)', flex: 0.95, align: 'right', mono: true },
  { header: 'SGST (₹)', flex: 0.95, align: 'right', mono: true },
  { header: 'IGST (₹)', flex: 0.8, align: 'right', mono: true },
  { header: 'VAT (₹)', flex: 1.15, align: 'right', mono: true },
  { header: 'Total (₹)', flex: 1.45, align: 'right', mono: true, strong: true },
];

type Totals = Pick<ProductSalesLine, 'taxable' | 'cgst' | 'sgst' | 'igst' | 'vat' | 'total'>;

const addTotals = (xs: Totals[]): Totals => {
  const t: Totals = { taxable: 0, cgst: 0, sgst: 0, igst: 0, vat: 0, total: 0 };
  for (const x of xs) {
    t.taxable += x.taxable;
    t.cgst += x.cgst;
    t.sgst += x.sgst;
    t.igst += x.igst;
    t.vat += x.vat;
    t.total += x.total;
  }
  return t;
};

const moneyCells = (t: Totals, gst = true, vat = true) => [
  amt(t.taxable),
  gst ? amt(t.cgst) : '',
  gst ? amt(t.sgst) : '',
  gst ? amt(t.igst) : '',
  vat ? amt(t.vat) : '',
  amt(t.total),
];

const blank = (n: number) => Array.from({ length: n }, () => '');

/** The product-wise table: Fuel, then Product by category, each with a subtotal. */
export function productSalesRows(lines: ProductSalesLine[]): PRow[] {
  if (lines.length === 0) return [];
  const rows: PRow[] = [];
  const rowOf = (l: ProductSalesLine): PRow => ({
    cells: [
      l.product,
      l.category,
      l.type,
      qty(l.qty, l.unit),
      num(l.avgRate),
      formatRateRange(l.minRate, l.maxRate),
      amt(l.taxable),
      l.type === 'Fuel' ? '' : amt(l.cgst),
      l.type === 'Fuel' ? '' : amt(l.sgst),
      l.type === 'Fuel' ? '' : amt(l.igst),
      l.type === 'Fuel' ? amt(l.vat) : '',
      amt(l.total),
    ],
  });

  const fuel = lines.filter((l) => l.type === 'Fuel');
  const products = lines.filter((l) => l.type === 'Product');

  if (fuel.length > 0) {
    rows.push({ kind: 'group', label: 'Fuel', detail: 'VAT, outside GST' });
    rows.push(...fuel.map(rowOf));
    const fuelUnit = commonUnit(fuel.map((l) => l.unit));
    const fuelQty = fuelUnit
      ? qty(
          fuel.reduce((a, l) => a + l.qty, 0),
          fuelUnit,
        )
      : '—';
    rows.push({
      kind: 'subtotal',
      cells: ['Fuel total', '', '', fuelQty, '', '', ...moneyCells(addTotals(fuel), false, true)],
    });
  }

  const categories = [...new Set(products.map((l) => l.category))];
  for (const cat of categories) {
    const inCat = products.filter((l) => l.category === cat);
    rows.push({ kind: 'group', label: `Product \u00b7 ${cat}`, detail: 'GST' });
    rows.push(...inCat.map(rowOf));
    const catUnit = commonUnit(inCat.map((l) => l.unit));
    const catQty = catUnit
      ? qty(
          inCat.reduce((a, l) => a + l.qty, 0),
          catUnit,
        )
      : '—';
    rows.push({
      kind: 'subtotal',
      cells: [
        `${cat} subtotal`,
        '',
        '',
        catQty,
        '',
        '',
        ...moneyCells(addTotals(inCat), true, false),
      ],
    });
  }

  if (products.length > 0) {
    rows.push({
      kind: 'subtotal',
      cells: ['Product total', ...blank(5), ...moneyCells(addTotals(products), true, false)],
    });
  }

  rows.push({
    kind: 'total',
    cells: ['Grand total', ...blank(5), ...moneyCells(addTotals(lines), true, true)],
  });
  return rows;
}

function detailCols(fuelUnit: string | null): PCol[] {
  return [
    { header: 'Date', flex: 0.8 },
    { header: 'Nozzle', flex: 0.65, strong: true },
    { header: 'DU', flex: 0.65 },
    { header: 'Product', flex: 1.1 },
    { header: 'Shift', flex: 1.05, mono: true },
    { header: 'Attendant', flex: 1.15 },
    { header: 'Opening', flex: 1.25, align: 'right', mono: true },
    { header: 'Closing', flex: 1.25, align: 'right', mono: true },
    { header: fuelUnit ? `Testing ${fuelUnit}` : 'Testing', flex: 0.8, align: 'right', mono: true },
    { header: fuelUnit ? `Net ${fuelUnit}` : 'Net qty', flex: 1, align: 'right', mono: true },
    { header: 'Rate (₹)', flex: 0.85, align: 'right', mono: true },
    { header: 'Value (₹)', flex: 1.25, align: 'right', mono: true, strong: true },
  ];
}

function dailyCols(report: ProductSalesReport): PCol[] {
  return [
    { header: 'Date', flex: 0.8 },
    ...report.fuelColumns.map((fc): PCol => ({
      header: `${fc.code || fc.name} ₹/${fc.unit}`,
      flex: 0.85,
      align: 'right',
      mono: true,
    })),
    {
      header: report.kpis.fuelUnit ? `Fuel ${report.kpis.fuelUnit}` : 'Fuel qty',
      flex: 1.05,
      align: 'right',
      mono: true,
    },
    { header: 'Products (₹)', flex: 1.05, align: 'right', mono: true },
    { header: 'Total (₹)', flex: 1.25, align: 'right', mono: true, strong: true },
  ];
}

function dailyRows(report: ProductSalesReport, days: ProductSalesDailyRow[]): PRow[] {
  const unit = report.kpis.fuelUnit;
  return days.map((d) => ({
    cells: [
      d.isPreview ? `${dShort(d.date)} (preview)` : dShort(d.date),
      ...report.fuelColumns.map((fc) => {
        const rate = d.ratesByProduct[fc.productId];
        return rate != null ? num(rate) : '—';
      }),
      unit && d.fuelL != null ? num(d.fuelL) : '—',
      amt(d.productValue),
      amt(d.total),
    ],
  }));
}

function deltaItem(label: string, now: number, before: number) {
  const delta = formatPeriodDelta(now, before);
  return {
    l: label,
    v: delta?.text ?? '—',
    c: delta ? (delta.isNegative ? C.danger : C.success) : undefined,
  };
}

export interface ProductSalesDocProps {
  report: ProductSalesReport;
  filterLabels?: ProductSalesFilterLabels;
  ctx: ReportDocContext;
}

export const ProductSalesDoc: React.FC<ProductSalesDocProps> = ({ report, filterLabels, ctx }) => {
  const { kpis, previous } = report;
  const detailTotal = report.fuelDetail.reduce((a, d) => a + d.value, 0);
  const detailL = report.fuelDetail.reduce((a, d) => a + d.netL, 0);
  const detailTesting = report.fuelDetail.reduce((a, d) => a + d.testing, 0);
  const dCols = dailyCols(report);
  const detCols = detailCols(kpis.fuelUnit);
  const dailyFuelTotal =
    kpis.fuelUnit != null ? num(report.daily.reduce((a, d) => a + (d.fuelL ?? 0), 0)) : '—';
  const half = Math.ceil(report.daily.length / 2);
  const useSplitDaily = report.daily.length >= 12 && report.fuelColumns.length <= 4;

  const summaryRows = productSalesRows(report.lines);
  const notes = [
    {
      text: 'Fuel quantity and value come from Nozzle Readings (closing \u2212 opening \u2212 testing) in closed Shift Summaries; open Business Days are marked as a preview.',
    },
    {
      text: 'Product lines come from sale items of Billed and Handover Product Sales. GST is split as frozen on the sale; fuel VAT is shown in its own column and never added to GST.',
    },
    {
      text: 'Avg rate (₹) is the weighted average selling rate (Total \u00f7 Qty) across the period; Rate / day (₹) shows the daily selling rate (or min\u2013max range when prices revise).',
    },
    ...(previous
      ? [
          {
            text: `\u201cvs ${previous.label}\u201d compares with the equal span immediately before (${formatBusinessRangeLabel(previous.from, previous.to)}).`,
          },
        ]
      : []),
    ...(report.previewDates.length > 0
      ? [
          {
            text: `Preview: includes open Business Day(s) ${report.previewDates.map((d) => formatCalendarDate(d)).join(', ')}.`,
          },
        ]
      : []),
  ];

  const kpiItems = [
    { l: 'Total sales', v: rs0(kpis.totalSales) },
    ...(previous ? [deltaItem(`vs ${previous.label}`, kpis.totalSales, previous.total)] : []),
    {
      l: 'Fuel volume',
      v: kpis.fuelUnit ? qty(kpis.fuelVolume, kpis.fuelUnit, 0) : 'Mixed units',
    },
    ...(previous
      ? [
          kpis.fuelUnit
            ? deltaItem(
                `Fuel ${kpis.fuelUnit} vs ${previous.label}`,
                kpis.fuelVolume,
                previous.fuelL,
              )
            : { l: `Fuel vs ${previous.label}`, v: '—' },
        ]
      : []),
    { l: 'Product sales', v: rs0(kpis.productSales) },
    ...(previous
      ? [deltaItem(`Products vs ${previous.label}`, kpis.productSales, previous.productValue)]
      : []),
  ];

  return (
    <ReportDoc
      orientation="landscape"
      frame={{
        ...ctx,
        title: 'PRODUCT-WISE SALES REPORT',
        subtitle:
          'What sold, how much, at what rate and tax, by product and category; fuel traced to nozzle, shift and attendant.',
        filters: [
          { label: 'Period', value: formatBusinessRangeLabel(report.from, report.to) },
          { label: 'Category', value: filterLabels?.category || 'All' },
          { label: 'Product', value: filterLabels?.product || 'All' },
          { label: 'Shift', value: filterLabels?.shift || 'All' },
          { label: 'Nozzle', value: filterLabels?.nozzle || 'All' },
          { label: 'Attendant', value: filterLabels?.attendant || 'All' },
        ],
        notes,
      }}
      pages={[
        <React.Fragment key="p1">
          <KpiStrip items={kpiItems} />
          <SectionTitle>Product-wise summary</SectionTitle>
          {summaryRows.length === 0 ? (
            <Text style={emptyStyles.msg}>No sales recorded for the selected filters.</Text>
          ) : (
            <PTable cols={COLS} rows={summaryRows} />
          )}

          {report.fuelDetail.length > 0 && (
            <>
              <SectionTitle>Fuel detail — nozzle › shift › attendant</SectionTitle>
              <PTable
                cols={detCols}
                rows={[
                  ...report.fuelDetail.map((d) => ({
                    cells: [
                      dShort(d.date),
                      d.nozzle,
                      d.du,
                      d.product,
                      d.shiftLabel,
                      d.attendant,
                      num(d.opening, 3),
                      num(d.closing, 3),
                      d.testing ? (kpis.fuelUnit ? num(d.testing) : qty(d.testing, d.unit)) : '',
                      kpis.fuelUnit ? num(d.netL) : qty(d.netL, d.unit),
                      num(d.rate),
                      amt(d.value),
                    ],
                  })),
                  {
                    kind: 'total' as const,
                    cells: [
                      `Total (${report.fuelDetail.length} readings)`,
                      ...blank(7),
                      kpis.fuelUnit ? (detailTesting > 0 ? num(detailTesting) : '') : '—',
                      kpis.fuelUnit ? num(detailL) : '—',
                      '',
                      amt(detailTotal),
                    ],
                  },
                ]}
              />
            </>
          )}
        </React.Fragment>,
        <React.Fragment key="p2">
          <SectionTitle>Daily sales & rate per product</SectionTitle>
          {report.daily.length === 0 ? (
            <Text style={emptyStyles.msg}>No daily sales rows in this period.</Text>
          ) : useSplitDaily ? (
            <Columns>
              <Column>
                <PTable cols={dCols} rows={dailyRows(report, report.daily.slice(0, half))} />
              </Column>
              <Column>
                <PTable
                  cols={dCols}
                  rows={[
                    ...dailyRows(report, report.daily.slice(half)),
                    {
                      kind: 'total',
                      cells: [
                        'Period',
                        ...report.fuelColumns.map(() => ''),
                        dailyFuelTotal,
                        amt(report.daily.reduce((a, d) => a + d.productValue, 0)),
                        amt(report.daily.reduce((a, d) => a + d.total, 0)),
                      ],
                    },
                  ]}
                />
              </Column>
            </Columns>
          ) : (
            <PTable
              cols={dCols}
              rows={[
                ...dailyRows(report, report.daily),
                {
                  kind: 'total',
                  cells: [
                    'Period',
                    ...report.fuelColumns.map(() => ''),
                    dailyFuelTotal,
                    amt(report.daily.reduce((a, d) => a + d.productValue, 0)),
                    amt(report.daily.reduce((a, d) => a + d.total, 0)),
                  ],
                },
              ]}
            />
          )}
        </React.Fragment>,
      ]}
    />
  );
};
