import React, { useMemo, useState } from 'react';
import {
  FUEL_CATEGORY,
  byNaturalField,
  reportCategory,
  type ProductSalesDailyRow,
  type ProductSalesFuelDetailLine,
  type ProductSalesLine,
  type ProductSalesReport,
} from '@pump/shared';
import { useNozzles, useProductSalesReport, useProducts, useUsers } from '../../query/hooks.js';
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
  StatusChip,
  TrendChart,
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
  generateProductSalesPdf,
  productSalesFileName,
} from '../../services/reports/productSalesPdf.js';
import { formatRateRange } from '../../services/reports/reportDocKit.js';
import {
  formatBusinessDate,
  formatDayMonth,
  formatMoney,
  formatPercent,
  formatQuantity,
} from '../../utils/format.js';
import {
  parseProductSalesRoute,
  productSalesRoute,
  type ProductSalesRouteFilters,
} from '../../nav-intent/routes.js';
import type { RouteNavigate } from '../../nav-intent/useRoutePath.js';

export interface ProductSalesPanelProps {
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
  shiftId: string;
  nozzleId: string;
  attendantId: string;
}

const EMPTY_FILTERS: FilterState = {
  category: '',
  productId: '',
  shiftId: '',
  nozzleId: '',
  attendantId: '',
};

const SUMMARY_COLUMNS: TableColumn<ProductSalesLine>[] = [
  { id: 'product', header: 'Product', kind: 'text', value: (l) => l.product, width: '16%' },
  { id: 'category', header: 'Category', kind: 'text', value: (l) => l.category },
  { id: 'type', header: 'Type', kind: 'text', value: (l) => l.type },
  {
    id: 'qty',
    header: 'Qty',
    kind: 'qty',
    unit: (l) => l.unit,
    value: (l) => l.qty,
  },
  {
    id: 'avgRate',
    header: 'Avg rate',
    kind: 'money',
    total: false,
    value: (l) => l.avgRate,
  },
  {
    id: 'ratePerDay',
    header: 'Rate / day',
    kind: 'text',
    value: (l) => formatRateRange(l.minRate, l.maxRate),
    cell: (l) => (
      <span className="block text-right font-mono tabular-nums">
        {formatRateRange(l.minRate, l.maxRate)}
      </span>
    ),
  },
  { id: 'taxable', header: 'Taxable', kind: 'money', value: (l) => l.taxable },
  {
    id: 'cgst',
    header: 'CGST',
    kind: 'money',
    value: (l) => (l.type === 'Fuel' ? null : l.cgst),
  },
  {
    id: 'sgst',
    header: 'SGST',
    kind: 'money',
    value: (l) => (l.type === 'Fuel' ? null : l.sgst),
  },
  {
    id: 'igst',
    header: 'IGST',
    kind: 'money',
    value: (l) => (l.type === 'Fuel' ? null : l.igst),
  },
  {
    id: 'vat',
    header: 'VAT',
    kind: 'money',
    value: (l) => (l.type === 'Fuel' ? l.vat : null),
  },
  { id: 'total', header: 'Total', kind: 'money', value: (l) => l.total },
];

const DETAIL_COLUMNS: TableColumn<ProductSalesFuelDetailLine>[] = [
  { id: 'date', header: 'Date', kind: 'date', value: (d) => d.date },
  { id: 'nozzle', header: 'Nozzle', kind: 'text', value: (d) => d.nozzle },
  { id: 'du', header: 'DU', kind: 'text', value: (d) => d.du },
  { id: 'product', header: 'Product', kind: 'text', value: (d) => d.product },
  {
    id: 'shift',
    header: 'Shift',
    kind: 'text',
    value: (d) => d.shiftLabel,
    cell: (d) => (
      <span className="flex flex-col leading-tight">
        <span className="font-mono text-ink-strong">{d.shiftLabel}</span>
        {d.shiftTemplateName && (
          <span className="text-[12px] text-ink-muted">{d.shiftTemplateName}</span>
        )}
      </span>
    ),
  },
  { id: 'attendant', header: 'Attendant', kind: 'text', value: (d) => d.attendant },
  {
    id: 'opening',
    header: 'Opening',
    kind: 'qty',
    unit: (d) => d.unit,
    decimals: 3,
    total: false,
    value: (d) => d.opening,
  },
  {
    id: 'closing',
    header: 'Closing',
    kind: 'qty',
    unit: (d) => d.unit,
    decimals: 3,
    total: false,
    value: (d) => d.closing,
  },
  {
    id: 'testing',
    header: 'Testing',
    kind: 'qty',
    unit: (d) => d.unit,
    value: (d) => (d.testing > 0 ? d.testing : null),
  },
  {
    id: 'netL',
    header: 'Net qty',
    kind: 'qty',
    unit: (d) => d.unit,
    value: (d) => d.netL,
  },
  { id: 'rate', header: 'Rate', kind: 'money', total: false, value: (d) => d.rate },
  { id: 'value', header: 'Value', kind: 'money', value: (d) => d.value },
];

const CSV_COLUMNS: CsvColumn<ProductSalesLine>[] = [
  { header: 'Product', value: (l) => l.product },
  { header: 'Category', value: (l) => l.category },
  { header: 'Type', value: (l) => l.type },
  { header: 'Qty', value: (l) => l.qty },
  { header: 'Unit', value: (l) => l.unit },
  { header: 'Avg rate', value: (l) => l.avgRate },
  { header: 'Rate / day', value: (l) => formatRateRange(l.minRate, l.maxRate) },
  { header: 'Taxable', value: (l) => l.taxable },
  { header: 'CGST', value: (l) => (l.type === 'Fuel' ? '' : l.cgst) },
  { header: 'SGST', value: (l) => (l.type === 'Fuel' ? '' : l.sgst) },
  { header: 'IGST', value: (l) => (l.type === 'Fuel' ? '' : l.igst) },
  { header: 'VAT', value: (l) => (l.type === 'Fuel' ? l.vat : '') },
  { header: 'Total', value: (l) => l.total },
];

function kpiDelta(now: number, before: number, prevLabel: string) {
  if (before <= 0) {
    return {
      delta: undefined,
      hint: `No sales in ${prevLabel}`,
    };
  }
  const pct = ((now - before) / before) * 100;
  const direction =
    Math.abs(pct) < 0.05 ? ('flat' as const) : pct > 0 ? ('up' as const) : ('down' as const);
  return {
    delta: {
      value: formatPercent(pct, { decimals: 1, plus: true }),
      direction,
    },
    hint: `vs ${prevLabel}`,
  };
}

function buildSummaryGroups(lines: ProductSalesLine[]): TableGroup<ProductSalesLine>[] {
  const groups: TableGroup<ProductSalesLine>[] = [];
  const fuel = lines.filter((l) => l.type === 'Fuel');
  if (fuel.length > 0) {
    groups.push({
      key: 'fuel',
      header: (
        <span className="flex items-center gap-2">
          <span className="font-semibold text-ink-strong">Fuel</span>
          <span className="text-[12px] font-normal text-ink-muted">VAT, outside GST</span>
        </span>
      ),
      rows: fuel,
    });
  }
  const products = lines.filter((l) => l.type === 'Product');
  const categories = [...new Set(products.map((l) => l.category))];
  for (const cat of categories) {
    groups.push({
      key: `cat:${cat}`,
      header: (
        <span className="flex items-center gap-2">
          <span className="font-semibold text-ink-strong">Product · {cat}</span>
          <span className="text-[12px] font-normal text-ink-muted">GST</span>
        </span>
      ),
      rows: products.filter((l) => l.category === cat),
    });
  }
  return groups;
}

/**
 * Reports → Product-wise Sales (R01, #735).
 *
 * Quantities, weighted average rate, daily selling rate (or min–max range),
 * and VAT/GST split by product and category, backed by `GET /reports/product-sales`.
 * Filter state mirrors into the URL hash when `onRouteChange` is supplied.
 */
export const ProductSalesPanel: React.FC<ProductSalesPanelProps> = ({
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

  const parsedRoute = useMemo(() => (route ? parseProductSalesRoute(route) : null), [route]);

  const [ownRange, setOwnRange] = useState<DateRange>(() =>
    parsedRoute?.from && parsedRoute?.to
      ? { from: parsedRoute.from, to: parsedRoute.to }
      : computeRange('this-month', clock),
  );
  const [ownFilters, setOwnFilters] = useState<FilterState>(() => ({
    category: parsedRoute?.category ?? '',
    productId: parsedRoute?.productId ?? '',
    shiftId: parsedRoute?.shiftId ?? '',
    nozzleId: parsedRoute?.nozzleId ?? '',
    attendantId: parsedRoute?.attendantId ?? '',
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
            shiftId: parsedRoute.shiftId ?? '',
            nozzleId: parsedRoute.nozzleId ?? '',
            attendantId: parsedRoute.attendantId ?? '',
          }
        : ownFilters,
    [parsedRoute, ownFilters],
  );

  const commitRoute = (nextRange: DateRange, nextFilters: FilterState) => {
    setOwnRange(nextRange);
    setOwnFilters(nextFilters);
    if (!onRouteChange) return;
    const payload: ProductSalesRouteFilters = {
      from: nextRange.from,
      to: nextRange.to,
      category: nextFilters.category || undefined,
      productId: nextFilters.productId || undefined,
      shiftId: nextFilters.shiftId || undefined,
      nozzleId: nextFilters.nozzleId || undefined,
      attendantId: nextFilters.attendantId || undefined,
    };
    onRouteChange(productSalesRoute(payload), { replace: true });
  };

  const handleRangeChange = (next: DateRange) => commitRoute(next, filters);
  const updateFilter = <K extends keyof FilterState>(key: K, value: FilterState[K]) =>
    commitRoute(range, { ...filters, [key]: value });
  const clearFilters = () => commitRoute(range, EMPTY_FILTERS);

  const reportQ = useProductSalesReport(
    {
      stationId,
      from: range.from,
      to: range.to,
      category: filters.category || undefined,
      productId: filters.productId || undefined,
      shiftId: filters.shiftId || undefined,
      nozzleId: filters.nozzleId || undefined,
      attendantId: filters.attendantId || undefined,
    },
    { enabled: !!stationId },
  );
  const report: ProductSalesReport | undefined = reportQ.data;

  // Supplement report options with cached setup entities so pickers stay usable while loading.
  const { data: setupProducts = [] } = useProducts();
  const { data: setupNozzles = [] } = useNozzles(stationId ?? undefined);
  const { data: setupUsers = [] } = useUsers();

  const avail = report?.availableFilters;

  const categoryOptions = useMemo(() => {
    const set = new Set<string>(avail?.categories ?? []);
    for (const p of setupProducts) {
      set.add(reportCategory({ productType: p.productType, category: p.category }));
    }
    return [...set].sort((a, b) => {
      if (a === FUEL_CATEGORY) return -1;
      if (b === FUEL_CATEGORY) return 1;
      return a.localeCompare(b);
    });
  }, [avail, setupProducts]);

  const productOptions = useMemo(() => {
    const byId = new Map<string, { id: string; name: string }>();
    for (const p of setupProducts) byId.set(p.id, { id: p.id, name: p.name });
    for (const p of avail?.products ?? []) byId.set(p.id, { id: p.id, name: p.name });
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [avail, setupProducts]);

  const shiftOptions = useMemo(() => avail?.shifts ?? [], [avail]);

  const nozzleOptions = useMemo(() => {
    const byId = new Map<string, { id: string; name: string }>();
    for (const n of setupNozzles) byId.set(n.id, { id: n.id, name: n.name });
    for (const n of avail?.nozzles ?? []) {
      byId.set(n.id, { id: n.id, name: n.duName ? `${n.name} (${n.duName})` : n.name });
    }
    return [...byId.values()].sort(byNaturalField((n) => n.name));
  }, [avail, setupNozzles]);

  const attendantOptions = useMemo(() => {
    const byId = new Map<string, { id: string; name: string }>();
    for (const u of setupUsers) {
      byId.set(u.id, { id: u.id, name: u.fullName || u.email });
    }
    for (const a of avail?.attendants ?? []) byId.set(a.id, a);
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [avail, setupUsers]);

  const hasActiveFilters =
    !!filters.category ||
    !!filters.productId ||
    !!filters.shiftId ||
    !!filters.nozzleId ||
    !!filters.attendantId;

  const filterLabels = useMemo(
    () => ({
      category: filters.category || undefined,
      product: productOptions.find((p) => p.id === filters.productId)?.name,
      shift: shiftOptions.find((s) => s.id === filters.shiftId)?.label,
      nozzle: nozzleOptions.find((n) => n.id === filters.nozzleId)?.name,
      attendant: attendantOptions.find((a) => a.id === filters.attendantId)?.name,
    }),
    [filters, productOptions, shiftOptions, nozzleOptions, attendantOptions],
  );

  const runTask = useRunTask();

  const exportPdf = (output: PdfOutput) => {
    if (!report) return;
    runTask(
      generateProductSalesPdf(selectedStation, report, filterLabels, output),
      output === 'print'
        ? 'Could not print the product-wise sales report.'
        : 'Could not export the product-wise sales report.',
    );
  };

  const handleExportCsv = () => {
    if (!report) return;
    runTask(
      exportCsv(CSV_COLUMNS, report.lines, productSalesFileName(report)),
      'Could not export the CSV file.',
    );
  };

  const summaryGroups = useMemo(() => buildSummaryGroups(report?.lines ?? []), [report?.lines]);

  const dailyColumns = useMemo<TableColumn<ProductSalesDailyRow>[]>(() => {
    const fuelCols: TableColumn<ProductSalesDailyRow>[] = (report?.fuelColumns ?? []).map((fc) => ({
      id: `rate:${fc.productId}`,
      header: `${fc.code || fc.name} ₹/${fc.unit}`,
      kind: 'money',
      total: false,
      value: (d) => d.ratesByProduct[fc.productId] ?? null,
    }));
    return [
      {
        id: 'date',
        header: 'Date',
        kind: 'date',
        value: (d) => d.date,
        cell: (d) => (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            {formatBusinessDate(d.date)}
            {d.isPreview && <StatusChip status="shift-live" label="Preview" size="md" />}
          </span>
        ),
      },
      ...fuelCols,
      {
        id: 'fuelL',
        header: 'Fuel vol',
        kind: 'qty',
        unit: report?.kpis.fuelUnit ?? 'L',
        value: (d) => d.fuelL,
      },
      {
        id: 'productValue',
        header: 'Products',
        kind: 'money',
        value: (d) => d.productValue,
      },
      {
        id: 'total',
        header: 'Total',
        kind: 'money',
        value: (d) => d.total,
      },
    ];
  }, [report?.fuelColumns, report?.kpis.fuelUnit]);

  const totalMeta = report
    ? kpiDelta(report.kpis.totalSales, report.previous.total, report.previous.label)
    : null;
  const fuelMeta = report
    ? kpiDelta(report.kpis.fuelVolume, report.previous.fuelL, report.previous.label)
    : null;
  const productMeta = report
    ? kpiDelta(report.kpis.productSales, report.previous.productValue, report.previous.label)
    : null;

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
              className="min-w-[150px]"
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
            <Select
              inputSize="sm"
              className="min-w-[140px]"
              value={filters.shiftId}
              onChange={(e) => updateFilter('shiftId', e.target.value)}
              aria-label="Filter by shift"
            >
              <option value="">All shifts</option>
              {shiftOptions.map((sh) => (
                <option key={sh.id} value={sh.id}>
                  {sh.templateName ? `${sh.label} · ${sh.templateName}` : sh.label}
                </option>
              ))}
            </Select>
            <Select
              inputSize="sm"
              className="min-w-[130px]"
              value={filters.nozzleId}
              onChange={(e) => updateFilter('nozzleId', e.target.value)}
              aria-label="Filter by nozzle"
            >
              <option value="">All nozzles</option>
              {nozzleOptions.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </Select>
            <Select
              inputSize="sm"
              className="min-w-[140px]"
              value={filters.attendantId}
              onChange={(e) => updateFilter('attendantId', e.target.value)}
              aria-label="Filter by attendant"
            >
              <option value="">All attendants</option>
              {attendantOptions.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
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
            disabled={!report || (report.lines.length === 0 && report.fuelDetail.length === 0)}
          />
        }
        info={
          <InfoTip label="About product-wise sales" placement="bottom">
            Fuel comes from nozzle readings (closing minus opening minus testing) in closed shifts;
            open business days show as a preview. Product sales come from billed and handover sale
            items with their frozen GST split. Fuel VAT is kept separate and never added to GST.
          </InfoTip>
        }
        note={
          report && report.previewDates.length > 0
            ? `Includes open Business Day(s) as a preview: ${report.previewDates.map(formatBusinessDate).join(', ')}.`
            : undefined
        }
      />

      <DataSection title="Sales totals" query={reportQ} shape="cards" placeholderHeight={90}>
        {report && (
          <KpiStrip columns={3}>
            <KpiTile
              label="Total sales"
              value={formatMoney(report.kpis.totalSales)}
              delta={totalMeta?.delta}
              hint={totalMeta?.hint}
            />
            <KpiTile
              label="Fuel volume"
              value={
                report.kpis.fuelUnit
                  ? formatQuantity(report.kpis.fuelVolume, report.kpis.fuelUnit)
                  : '—'
              }
              delta={fuelMeta?.delta}
              hint={fuelMeta?.hint}
            />
            <KpiTile
              label="Product sales"
              value={formatMoney(report.kpis.productSales)}
              delta={productMeta?.delta}
              hint={productMeta?.hint}
            />
          </KpiStrip>
        )}
      </DataSection>

      {report && report.daily.length > 1 && (
        <section className="flex flex-col gap-2">
          <SectionHeader title="Daily sales trend" />
          <Panel className="p-4">
            <TrendChart
              labels={report.daily.map((d) => formatDayMonth(d.date))}
              series={[
                {
                  name: 'Fuel',
                  values: report.daily.map((d) => d.fuelValue),
                  tone: 'brand',
                },
                {
                  name: 'Products',
                  values: report.daily.map((d) => d.productValue),
                  tone: 'info',
                },
              ]}
              format={(n) => formatMoney(n, { decimals: 0 })}
              aria-label="Daily fuel and product sales trend"
            />
          </Panel>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <SectionHeader title="Product-wise summary" />
        <DataSection
          title="Product-wise summary"
          query={reportQ}
          placeholderHeight={200}
          flush
          isEmpty={!!report && report.lines.length === 0}
          empty={
            <div className="p-3">
              <EmptyState
                compact
                icon={<Icon name="shopping-bag" size="md" />}
                title="No sales found"
                description="No fuel or product sales matched the selected period and filters."
              />
            </div>
          }
        >
          {report && (
            <GroupedTable
              label="Product-wise summary"
              columns={SUMMARY_COLUMNS}
              groups={summaryGroups}
              rowKey={(l) => l.productId}
              totalRow={{ label: 'Grand total' }}
            />
          )}
        </DataSection>
      </section>

      {(!report || report.fuelDetail.length > 0) && (
        <section className="flex flex-col gap-2">
          <SectionHeader
            title="Fuel detail — nozzle › shift › attendant"
            subtitle={
              report
                ? `${report.fuelDetail.length} ${report.fuelDetail.length === 1 ? 'reading' : 'readings'}`
                : undefined
            }
          />
          <DataSection title="Fuel detail" query={reportQ} placeholderHeight={180} flush>
            {report && (
              <InteractiveTable
                bare
                dense
                columns={DETAIL_COLUMNS}
                rows={report.fuelDetail}
                rowKey={(d) => `${d.shiftId}:${d.nozzleId}`}
                totalRow={{ label: 'Total' }}
                title="Fuel detail"
              />
            )}
          </DataSection>
        </section>
      )}

      {(!report || report.daily.length > 0) && (
        <section className="flex flex-col gap-2">
          <SectionHeader title="Daily sales & rate" />
          <DataSection title="Daily sales & rate" query={reportQ} placeholderHeight={180} flush>
            {report && (
              <InteractiveTable
                bare
                dense
                columns={dailyColumns}
                rows={report.daily}
                rowKey={(d) => d.date}
                totalRow={{ label: 'Period total' }}
                title="Daily sales and rate"
              />
            )}
          </DataSection>
        </section>
      )}
    </div>
  );
};
