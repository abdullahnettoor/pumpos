import React, { Suspense, lazy, useMemo, useState } from 'react';

const VarianceChart = lazy(() =>
  import('../../pump-ds/chart/VarianceChart.js').then((module) => ({
    default: module.VarianceChart,
  })),
);
import {
  formatCalendarDate,
  groupStockStatementLines,
  round2,
  sameCategory,
  stockRemarkTone,
  stockStatementQuantityDecimals,
  type StockRemarkTone,
  type StockStatementBelowReorderRow,
  type StockStatementCategoryRow,
  type StockStatementLine,
} from '@pump/shared';
import { useStockStatementReport } from '../../query/hooks.js';
import {
  Button,
  DataSection,
  EmptyState,
  ExportMenu,
  GroupedTable,
  Icon,
  InteractiveTable,
  KpiStrip,
  KpiTile,
  Panel,
  SectionHeader,
  Select,
  computeRange,
  type DateRange,
  type TableColumn,
  type TableGroup,
} from '../../pump-ds/index.js';
import { InfoTip } from '../primitives/InfoTip.js';
import { ReportRangeBar } from './ReportRangeBar.js';
import { useRunTask } from '../../utils/runTask.js';
import { exportCsv, type CsvColumn } from '../../services/exportCsv.js';
import type { PdfOutput } from '../../services/exportPdf.js';
import {
  generateStockStatementPdf,
  stockStatementFileName,
} from '../../services/reports/stockStatementPdf.js';
import {
  formatBusinessDate,
  formatMoney,
  formatNumber,
  formatPercent,
  formatQuantity,
} from '../../utils/format.js';
import {
  parseStockStatementRoute,
  stockStatementRoute,
  type StockStatementRouteFilters,
} from '../../nav-intent/routes.js';
import type { RouteNavigate } from '../../nav-intent/useRoutePath.js';

export interface StockStatementPanelProps {
  selectedStation: {
    id: string;
    name?: string;
    settings?: Record<string, unknown>;
  } | null;
  route?: string;
  onRouteChange?: RouteNavigate;
}

interface FilterState {
  category: string;
  productId: string;
  lowStockOnly: boolean;
}

const EMPTY_FILTERS: FilterState = {
  category: '',
  productId: '',
  lowStockOnly: false,
};

const fmtQtyCell = (n: number, unit: string, plus = false) =>
  formatNumber(n, { decimals: stockStatementQuantityDecimals(unit), plus });

const REMARK_TONE_CLASSES: Record<StockRemarkTone, string> = {
  danger: 'font-medium text-danger-fg',
  warning: 'text-warning-fg',
  success: 'text-success-fg',
  muted: 'text-ink-muted',
};

const remarkToneClass = (remark: Parameters<typeof stockRemarkTone>[0]) =>
  REMARK_TONE_CLASSES[stockRemarkTone(remark)];

const nullableMoney = (value: number | null, decimals = 0) =>
  value === null ? '—' : formatMoney(value, { decimals });

const stockValueTotal = (lines: readonly StockStatementLine[]): number | null =>
  lines.some((line) => line.stockValue === null)
    ? null
    : round2(lines.reduce((sum, line) => sum + (line.stockValue ?? 0), 0));

const STATEMENT_COLUMNS: TableColumn<StockStatementLine>[] = [
  {
    id: 'product',
    header: 'Product',
    kind: 'text',
    value: (l) => l.product,
    cell: (l) => (
      <span className="flex flex-col leading-tight">
        <span className="font-medium text-ink-strong">{l.product}</span>
        <span className="text-xs text-ink-muted">{l.category}</span>
      </span>
    ),
    width: '16%',
  },
  { id: 'unit', header: 'Unit', kind: 'text', value: (l) => l.unit },
  {
    id: 'opening',
    header: 'Opening',
    kind: 'qty',
    unit: (l) => l.unit,
    value: (l) => l.opening,
  },
  {
    id: 'inQty',
    header: 'Receipts',
    kind: 'qty',
    unit: (l) => l.unit,
    value: (l) => l.inQty,
  },
  {
    id: 'outQty',
    header: 'Sales',
    kind: 'qty',
    unit: (l) => l.unit,
    value: (l) => l.outQty,
  },
  {
    id: 'adjustedQty',
    header: 'Adjustments',
    kind: 'qty',
    unit: (l) => l.unit,
    value: (l) => l.adjustedQty,
  },
  {
    id: 'expectedClosing',
    header: 'Expected',
    kind: 'qty',
    unit: (l) => l.unit,
    value: (l) => l.expectedClosing,
  },
  {
    id: 'closing',
    header: 'Actual',
    kind: 'qty',
    unit: (l) => l.unit,
    value: (l) => l.closing,
  },
  {
    id: 'variance',
    header: 'Variance',
    kind: 'qty',
    unit: (l) => l.unit,
    value: (l) => l.variance,
    cell: (l) => {
      if (!l.variance) return <span className="block text-right font-mono tabular-nums">0</span>;
      const cls =
        l.variance < 0
          ? l.remark === 'Loss'
            ? 'font-medium text-danger-fg'
            : 'text-danger-fg'
          : 'text-success-fg';
      return (
        <span className={`block text-right font-mono tabular-nums ${cls}`}>
          {fmtQtyCell(l.variance, l.unit, true)}
        </span>
      );
    },
  },
  {
    id: 'remark',
    header: 'Remarks',
    kind: 'text',
    value: (l) => l.remark,
    cell: (l) => <span className={remarkToneClass(l.remark)}>{l.remark}</span>,
  },
  {
    id: 'reason',
    header: 'Reason',
    kind: 'text',
    value: (l) => l.reason ?? '—',
  },
  {
    id: 'stockValue',
    header: 'Stock value',
    kind: 'money',
    value: (l) => l.stockValue,
    cell: (l) => (
      <span className="block text-right font-mono tabular-nums">
        {nullableMoney(l.stockValue, 2)}
      </span>
    ),
  },
  {
    id: 'flag',
    header: 'Flag',
    kind: 'text',
    value: (l) => (l.isLow ? 'Low' : ''),
    cell: (l) =>
      l.isLow ? (
        <span className="inline-flex items-center rounded-chip bg-danger-bg px-1.5 py-0.5 text-xs font-medium text-danger-fg">
          Low
        </span>
      ) : null,
  },
];

const CATEGORY_COLUMNS: TableColumn<StockStatementCategoryRow>[] = [
  { id: 'category', header: 'Category', kind: 'text', value: (c) => c.category },
  {
    id: 'itemCount',
    header: 'Items',
    kind: 'text',
    align: 'right',
    value: (c) => String(c.itemCount),
    cell: (c) => <span className="block text-right font-mono tabular-nums">{c.itemCount}</span>,
  },
  {
    id: 'closingQty',
    header: 'Closing qty',
    kind: 'text',
    align: 'right',
    value: (c) => (c.closingQty !== null && c.unit ? formatQuantity(c.closingQty, c.unit) : '—'),
    cell: (c) => (
      <span className="block text-right font-mono tabular-nums">
        {c.closingQty !== null && c.unit ? formatQuantity(c.closingQty, c.unit) : '—'}
      </span>
    ),
  },
  {
    id: 'stockValue',
    header: 'Stock value',
    kind: 'money',
    value: (c) => c.stockValue,
    cell: (c) => (
      <span className="block text-right font-mono tabular-nums">
        {nullableMoney(c.stockValue, 2)}
      </span>
    ),
  },
  {
    id: 'sharePct',
    header: 'Share',
    kind: 'text',
    align: 'right',
    value: (c) => (c.sharePct === null ? '—' : formatPercent(c.sharePct, { decimals: 1 })),
    cell: (c) => (
      <span className="block text-right font-mono tabular-nums">
        {c.sharePct === null ? '—' : formatPercent(c.sharePct, { decimals: 1 })}
      </span>
    ),
  },
  {
    id: 'belowReorderCount',
    header: 'Below reorder',
    kind: 'text',
    align: 'right',
    value: (c) => String(c.belowReorderCount),
    cell: (c) =>
      c.belowReorderCount > 0 ? (
        <span className="block text-right font-mono font-medium text-danger-fg tabular-nums">
          {c.belowReorderCount}
        </span>
      ) : (
        <span className="block text-right font-mono text-ink-muted tabular-nums">0</span>
      ),
  },
];

const BELOW_REORDER_COLUMNS: TableColumn<StockStatementBelowReorderRow>[] = [
  { id: 'product', header: 'Product', kind: 'text', value: (r) => r.product },
  {
    id: 'closing',
    header: 'Closing',
    kind: 'qty',
    unit: (r) => r.unit,
    value: (r) => r.closing,
  },
  {
    id: 'reorderLevel',
    header: 'Reorder',
    kind: 'qty',
    unit: (r) => r.unit,
    value: (r) => r.reorderLevel,
  },
  {
    id: 'belowBy',
    header: 'Below by',
    kind: 'qty',
    unit: (r) => r.unit,
    value: (r) => r.belowBy,
    cell: (r) => (
      <span className="block text-right font-mono font-medium text-danger-fg tabular-nums">
        {formatQuantity(r.belowBy, r.unit)}
      </span>
    ),
  },
  {
    id: 'daysLeft',
    header: 'Days left',
    kind: 'text',
    align: 'right',
    value: (r) => (r.daysLeft !== null ? formatNumber(r.daysLeft, { decimals: 1 }) : '—'),
    cell: (r) => (
      <span className="block text-right font-mono tabular-nums">
        {r.daysLeft !== null ? formatNumber(r.daysLeft, { decimals: 1 }) : '—'}
      </span>
    ),
  },
];

const CSV_COLUMNS: CsvColumn<StockStatementLine>[] = [
  { header: 'Product', value: (l) => l.product },
  { header: 'Category', value: (l) => l.category },
  { header: 'Type', value: (l) => l.type },
  { header: 'Unit', value: (l) => l.unit },
  { header: 'Opening', value: (l) => l.opening },
  { header: 'Receipts', value: (l) => l.inQty },
  { header: 'Sales', value: (l) => l.outQty },
  { header: 'Adjustments', value: (l) => l.adjustedQty },
  { header: 'Expected', value: (l) => l.expectedClosing },
  { header: 'Actual', value: (l) => l.closing },
  { header: 'Variance', value: (l) => l.variance },
  { header: 'Remarks', value: (l) => l.remark },
  { header: 'Reason', value: (l) => l.reason ?? '' },
  { header: 'Stock value', value: (l) => l.stockValue ?? '' },
  { header: 'Reorder level', value: (l) => l.reorderLevel ?? '' },
  { header: 'Below reorder', value: (l) => (l.isLow ? 'Low' : '') },
];

function buildStatementGroups(lines: StockStatementLine[]): TableGroup<StockStatementLine>[] {
  const reportGroups = groupStockStatementLines(lines);
  const productLines = reportGroups
    .filter((group) => group.kind === 'product-category')
    .flatMap((group) => group.lines);
  const productsTotal = stockValueTotal(productLines);

  return reportGroups.map((group, index) => {
    const groupValue = stockValueTotal(group.lines);
    const isLastProductGroup =
      group.kind === 'product-category' &&
      !reportGroups.slice(index + 1).some((next) => next.kind === 'product-category');
    return {
      key: group.key,
      header: (
        <span className="flex items-center gap-2">
          <span className="font-semibold text-ink-strong">{group.label}</span>
          <span className="text-[12px] font-normal text-ink-muted">{group.detail}</span>
        </span>
      ),
      rows: group.lines,
      subtotal: {
        label: group.kind === 'fuel' ? 'Fuel subtotal' : `${group.category} subtotal`,
        values: { stockValue: groupValue },
        texts: {
          remark: '',
          reason: '',
          flag: '',
          stockValue: nullableMoney(groupValue, 2),
        },
      },
      trailingTotals: isLastProductGroup
        ? [
            {
              rows: productLines,
              totalRow: {
                label: 'Products subtotal',
                values: { stockValue: productsTotal },
                texts: {
                  remark: '',
                  reason: '',
                  flag: '',
                  stockValue: nullableMoney(productsTotal, 2),
                },
              },
            },
          ]
        : undefined,
    };
  });
}

/**
 * Reports → Stock Statement (period) (R03, #737).
 *
 * Opening, receipts, sales, expected vs actual closing, variance, auto-derived
 * remarks, variance reasons, stock value, category breakdown, items below
 * reorder, and daily stock variation graph backed by `GET /reports/stock-statement`.
 */
export const StockStatementPanel: React.FC<StockStatementPanelProps> = ({
  selectedStation,
  route,
  onRouteChange,
}) => {
  const stationId = selectedStation?.id ?? null;
  const s = selectedStation?.settings ?? {};
  const clock = useMemo(
    () => ({
      timeZone: s.timezone as string | undefined,
      dayStartsAt: s.business_day_starts_at as string | undefined,
    }),
    [s.timezone, s.business_day_starts_at],
  );

  const parsedRoute = useMemo(() => (route ? parseStockStatementRoute(route) : null), [route]);

  const [ownRange, setOwnRange] = useState<DateRange>(() =>
    parsedRoute?.from && parsedRoute?.to
      ? { from: parsedRoute.from, to: parsedRoute.to }
      : computeRange('this-month', clock),
  );
  const [ownFilters, setOwnFilters] = useState<FilterState>(() => ({
    category: parsedRoute?.category ?? '',
    productId: parsedRoute?.productId ?? '',
    lowStockOnly: parsedRoute?.lowStockOnly ?? false,
  }));

  const range: DateRange = useMemo(
    () =>
      parsedRoute?.from && parsedRoute?.to
        ? { from: parsedRoute.from, to: parsedRoute.to }
        : ownRange,
    [parsedRoute, ownRange],
  );
  const filters: FilterState = useMemo(
    () =>
      parsedRoute
        ? {
            category: parsedRoute.category ?? '',
            productId: parsedRoute.productId ?? '',
            lowStockOnly: parsedRoute.lowStockOnly ?? false,
          }
        : ownFilters,
    [parsedRoute, ownFilters],
  );

  const commitRoute = (nextRange: DateRange, nextFilters: FilterState) => {
    setOwnRange(nextRange);
    setOwnFilters(nextFilters);
    if (!onRouteChange) return;
    const payload: StockStatementRouteFilters = {
      from: nextRange.from,
      to: nextRange.to,
      category: nextFilters.category || undefined,
      productId: nextFilters.productId || undefined,
      lowStockOnly: nextFilters.lowStockOnly || undefined,
    };
    onRouteChange(stockStatementRoute(payload));
  };

  const handleRangeChange = (next: DateRange) => commitRoute(next, filters);

  const updateFilter = <K extends keyof FilterState>(key: K, value: FilterState[K]) => {
    const next: FilterState = { ...filters, [key]: value };
    if (key === 'category') next.productId = '';
    commitRoute(range, next);
  };

  const clearFilters = () => commitRoute(range, EMPTY_FILTERS);
  const hasActiveFilters = Boolean(filters.category || filters.productId || filters.lowStockOnly);

  const reportQ = useStockStatementReport({
    stationId,
    from: range.from,
    to: range.to,
    category: filters.category || undefined,
    productId: filters.productId || undefined,
    lowStockOnly: filters.lowStockOnly || undefined,
  });
  const report = reportQ.data;

  const categoryOptions = report?.availableFilters.categories ?? [];

  const productOptions = useMemo(() => {
    const list = report?.availableFilters.products ?? [];
    if (!filters.category) return list;
    return list.filter((p) => sameCategory(p.category, filters.category));
  }, [report?.availableFilters.products, filters.category]);

  const filterLabels = useMemo(() => {
    const prod = productOptions.find((p) => p.id === filters.productId);
    return {
      category: filters.category || undefined,
      product: prod?.name,
      lowStockOnly: filters.lowStockOnly,
    };
  }, [filters, productOptions]);

  const runTask = useRunTask();

  const exportPdf = (output: PdfOutput) => {
    if (!report) return;
    runTask(
      generateStockStatementPdf(selectedStation, report, filterLabels, output),
      output === 'print' ? 'Could not print Stock Statement' : 'Could not save Stock Statement PDF',
    );
  };

  const handleExportCsv = () => {
    if (!report) return;
    runTask(
      exportCsv(CSV_COLUMNS, report.lines, stockStatementFileName(report)),
      'Could not export Stock Statement CSV',
    );
  };

  const groups = useMemo(() => buildStatementGroups(report?.lines ?? []), [report?.lines]);

  const variationPoints = (report?.variationGraph?.points ?? []).map((p) => ({
    label: formatCalendarDate(p.date, { year: 'none' }),
    value: p.variance,
    abnormal: p.abnormal,
  }));

  return (
    <div className="flex flex-col gap-4">
      <ReportRangeBar
        value={range}
        onChange={handleRangeChange}
        clock={clock}
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              inputSize="sm"
              className="min-w-[140px]"
              value={filters.category}
              onChange={(e) => updateFilter('category', e.target.value)}
              aria-label="Filter by category"
            >
              <option value="">All categories</option>
              {categoryOptions.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </Select>
            <Select
              inputSize="sm"
              className="min-w-[160px]"
              value={filters.productId}
              onChange={(e) => updateFilter('productId', e.target.value)}
              aria-label="Filter by product"
            >
              <option value="">All products</option>
              {productOptions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-button border border-border-strong bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-default hover:bg-surface-alt">
              <input
                type="checkbox"
                checked={filters.lowStockOnly}
                onChange={(e) => updateFilter('lowStockOnly', e.target.checked)}
                aria-label="Low stock only"
                className="h-3.5 w-3.5 accent-brand"
              />
              <span>Low stock only</span>
            </label>
            {hasActiveFilters && (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            )}
          </div>
        }
        exportMenu={
          <ExportMenu
            onPdf={() => exportPdf('save')}
            onCsv={handleExportCsv}
            onPrint={() => exportPdf('print')}
            disabled={!report || report.lines.length === 0}
          />
        }
        info={
          <InfoTip label="About stock statement" placement="bottom">
            Expected Closing = Opening + Receipts − Sales + Adjustments. Variance = Actual Closing −
            Expected Closing (negative = loss, positive = excess). Remarks auto-fill against each
            product&apos;s tolerance % of sales. Stock value uses current cost price (fuel VAT
            inclusive; products ex GST).
          </InfoTip>
        }
        note={
          report && report.previewDates.length > 0
            ? `Includes open Business Day(s) as a preview: ${report.previewDates.map(formatBusinessDate).join(', ')}.`
            : undefined
        }
      />

      <DataSection
        title="Stock statement"
        query={reportQ}
        shape="cards"
        placeholderHeight={320}
        isEmpty={!!report && report.lines.length === 0}
        empty={
          <Panel>
            <EmptyState
              compact
              icon={<Icon name="package" size="md" />}
              title="No stock items match"
              description="Try clearing a filter or choosing another date range."
            />
          </Panel>
        }
      >
        {report && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <KpiStrip columns={3}>
                <KpiTile
                  label="Total stock value"
                  value={nullableMoney(report.kpis.totalStockValue)}
                />
                <KpiTile
                  label="Fuel stock value"
                  value={nullableMoney(report.kpis.fuelStockValue)}
                />
                <KpiTile
                  label="Product stock value"
                  value={nullableMoney(report.kpis.productStockValue)}
                />
              </KpiStrip>
              <KpiStrip columns={2}>
                <KpiTile
                  label="Loss over tolerance"
                  value={String(report.kpis.lossOverToleranceCount)}
                  alert={report.kpis.lossOverToleranceCount > 0 ? 'danger' : undefined}
                />
                <KpiTile
                  label="Items below reorder"
                  value={String(report.kpis.belowReorderCount)}
                  alert={report.kpis.belowReorderCount > 0 ? 'warning' : undefined}
                />
              </KpiStrip>
            </div>

            <section className="flex flex-col gap-2">
              <SectionHeader
                title="Stock statement"
                subtitle={`${report.lines.length} ${report.lines.length === 1 ? 'item' : 'items'}`}
              />
              <Panel flush>
                <GroupedTable
                  label="Stock statement"
                  columns={STATEMENT_COLUMNS}
                  groups={groups}
                  totalRow={{
                    label: 'Total stock value',
                    values: { stockValue: report.kpis.totalStockValue },
                    texts: {
                      remark: '',
                      reason: '',
                      flag: '',
                      stockValue: nullableMoney(report.kpis.totalStockValue, 2),
                    },
                  }}
                  rowKey={(l) => l.productId}
                />
              </Panel>
            </section>

            {report.variationGraph && variationPoints.length > 0 && (
              <section className="flex flex-col gap-2">
                <SectionHeader
                  title={`Daily stock variation — ${report.variationGraph.label}`}
                  subtitle={`Tolerance: ±${formatPercent(report.variationGraph.tolerancePct, { decimals: 1 })} of daily sales · Red = loss, Green = excess · Highlighted bands mark abnormal days`}
                />
                <Panel className="p-4">
                  <Suspense
                    fallback={<div className="h-[200px]" aria-label="Loading variance chart" />}
                  >
                    <VarianceChart
                      points={variationPoints}
                      unit={report.variationGraph.unit}
                      height={200}
                    />
                  </Suspense>
                </Panel>
              </section>
            )}

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <section className="flex flex-col gap-2">
                <SectionHeader title="Stock value by category" />
                <Panel flush>
                  <InteractiveTable
                    bare
                    dense
                    columns={CATEGORY_COLUMNS}
                    rows={report.categoryBreakdown}
                    rowKey={(c) => c.category}
                    title="Stock value by category"
                  />
                </Panel>
              </section>

              <section className="flex flex-col gap-2">
                <SectionHeader title="Items below reorder" />
                {report.belowReorder.length === 0 ? (
                  <Panel>
                    <EmptyState
                      compact
                      title="No items below reorder"
                      description="All tracked products are at or above their reorder level."
                    />
                  </Panel>
                ) : (
                  <Panel flush>
                    <InteractiveTable
                      bare
                      dense
                      columns={BELOW_REORDER_COLUMNS}
                      rows={report.belowReorder}
                      rowKey={(r) => r.productId}
                      title="Items below reorder"
                    />
                  </Panel>
                )}
              </section>
            </div>
          </div>
        )}
      </DataSection>
    </div>
  );
};
