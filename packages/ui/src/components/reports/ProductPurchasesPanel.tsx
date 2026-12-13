import React, { useMemo, useState } from 'react';
import {
  FUEL_CATEGORY,
  UNCATEGORISED,
  reportCategory,
  type ProductPurchaseLine,
  type ProductPurchaseSummary,
  type Station,
} from '@pump/shared';
import {
  DataSection,
  EmptyState,
  ExportMenu,
  InteractiveTable,
  KpiStrip,
  KpiTile,
  Panel,
  SectionHeader,
  Select,
  computeRange,
  type DateRange,
  type TableColumn,
} from '../../pump-ds/index.js';
import { ReportRangeBar } from './ReportRangeBar.js';
import {
  parseProductPurchasesRoute,
  productPurchasesRoute,
  type ProductPurchasesRouteFilters,
} from '../../nav-intent/routes.js';
import { useProductPurchasesReport, useProducts, useSuppliers } from '../../query/hooks.js';
import { exportCsv, type CsvColumn } from '../../services/exportCsv.js';
import {
  generateProductPurchasesPdf,
  productPurchasesFileName,
} from '../../services/reports/productPurchasePdf.js';
import { useRunTask } from '../../utils/runTask.js';
import { formatMoney } from '../../utils/format.js';

const COLUMNS: TableColumn<ProductPurchaseLine>[] = [
  { id: 'date', header: 'Date', kind: 'date', value: (row) => row.date },
  { id: 'supplier', header: 'Supplier', kind: 'text', value: (row) => row.supplier },
  { id: 'billNo', header: 'Bill no', kind: 'text', value: (row) => row.billNo },
  { id: 'product', header: 'Product', kind: 'text', value: (row) => row.product },
  { id: 'category', header: 'Category', kind: 'text', value: (row) => row.category },
  { id: 'qty', header: 'Qty', kind: 'qty', value: (row) => row.qty, unit: (row) => row.unit },
  { id: 'rate', header: 'Rate', kind: 'money', value: (row) => row.rate, total: false },
  { id: 'taxable', header: 'Taxable', kind: 'money', value: (row) => row.taxable },
  { id: 'cgst', header: 'CGST', kind: 'money', value: (row) => row.cgst },
  { id: 'sgst', header: 'SGST', kind: 'money', value: (row) => row.sgst },
  { id: 'igst', header: 'IGST', kind: 'money', value: (row) => row.igst },
  { id: 'vat', header: 'VAT', kind: 'money', value: (row) => row.vat },
  { id: 'total', header: 'Total', kind: 'money', value: (row) => row.total },
];

const SUMMARY_COLUMNS: TableColumn<ProductPurchaseSummary>[] = [
  { id: 'product', header: 'Product', kind: 'text', value: (row) => row.product },
  { id: 'category', header: 'Category', kind: 'text', value: (row) => row.category },
  { id: 'invoices', header: 'Invoices', kind: 'text', value: (row) => row.invoices },
  { id: 'qty', header: 'Qty', kind: 'qty', value: (row) => row.qty, unit: (row) => row.unit },
  { id: 'avgRate', header: 'Avg rate', kind: 'money', value: (row) => row.avgRate, total: false },
  { id: 'taxable', header: 'Taxable', kind: 'money', value: (row) => row.totals.taxable },
  { id: 'gst', header: 'GST/ITC', kind: 'money', value: (row) => row.totals.gst },
  { id: 'vat', header: 'VAT', kind: 'money', value: (row) => row.totals.vat },
  { id: 'total', header: 'Total', kind: 'money', value: (row) => row.totals.total },
];

const CSV_COLUMNS: CsvColumn<ProductPurchaseLine>[] = [
  { header: 'Date', value: (row) => row.date },
  { header: 'Supplier', value: (row) => row.supplier },
  { header: 'GSTIN', value: (row) => row.gstin },
  { header: 'Bill no', value: (row) => row.billNo },
  { header: 'Bill date', value: (row) => row.billDate },
  { header: 'Product', value: (row) => row.product },
  { header: 'Category', value: (row) => row.category },
  { header: 'Qty', value: (row) => row.qty },
  { header: 'Unit', value: (row) => row.unit },
  { header: 'Rate', value: (row) => row.rate },
  { header: 'Taxable', value: (row) => row.taxable },
  { header: 'CGST', value: (row) => row.cgst },
  { header: 'SGST', value: (row) => row.sgst },
  { header: 'IGST', value: (row) => row.igst },
  { header: 'VAT', value: (row) => row.vat },
  { header: 'Total', value: (row) => row.total },
];

interface FilterState {
  supplierId: string;
  productId: string;
  category: string;
}

export function ProductPurchasesPanel({
  selectedStation,
  route,
  onRouteChange,
}: {
  selectedStation: Station | null;
  route?: string;
  onRouteChange?: (next: string, options?: { replace?: boolean }) => void;
}) {
  const stationId = selectedStation?.id ?? null;
  const timeZone =
    typeof selectedStation?.settings?.timezone === 'string'
      ? selectedStation.settings.timezone
      : undefined;
  const clock = useMemo(() => ({ timeZone }), [timeZone]);
  const parsedRoute = useMemo(() => (route ? parseProductPurchasesRoute(route) : null), [route]);
  const [ownRange, setOwnRange] = useState<DateRange>(() =>
    parsedRoute?.from && parsedRoute?.to
      ? { from: parsedRoute.from, to: parsedRoute.to }
      : computeRange('this-month', clock),
  );
  const [ownFilters, setOwnFilters] = useState<FilterState>(() => ({
    supplierId: parsedRoute?.supplierId ?? '',
    productId: parsedRoute?.productId ?? '',
    category: parsedRoute?.category ?? '',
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
            supplierId: parsedRoute.supplierId ?? '',
            productId: parsedRoute.productId ?? '',
            category: parsedRoute.category ?? '',
          }
        : ownFilters,
    [parsedRoute, ownFilters],
  );
  const commitRoute = (nextRange: DateRange, nextFilters: FilterState) => {
    setOwnRange(nextRange);
    setOwnFilters(nextFilters);
    if (!onRouteChange) return;
    const payload: ProductPurchasesRouteFilters = {
      from: nextRange.from,
      to: nextRange.to,
      supplierId: nextFilters.supplierId || undefined,
      productId: nextFilters.productId || undefined,
      category: nextFilters.category || undefined,
    };
    onRouteChange(productPurchasesRoute(payload), { replace: true });
  };
  const setRange = (next: DateRange) => commitRoute(next, filters);
  const setSupplierId = (supplierId: string) => commitRoute(range, { ...filters, supplierId });
  const setProductId = (productId: string) => commitRoute(range, { ...filters, productId });
  const setCategory = (category: string) => commitRoute(range, { ...filters, category });
  const { supplierId, productId, category } = filters;
  const suppliersQ = useSuppliers();
  const productsQ = useProducts();
  const reportQ = useProductPurchasesReport({
    stationId,
    from: range.from,
    to: range.to,
    supplierId: supplierId || undefined,
    productId: productId || undefined,
    category: category || undefined,
  });
  const runTask = useRunTask();
  const report = reportQ.data;
  const suppliers = useMemo(
    () =>
      (suppliersQ.data ?? [])
        .map((row) => ({ id: row.id, name: row.name ?? 'Supplier' }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [suppliersQ.data],
  );
  const products = useMemo(
    () =>
      (productsQ.data ?? [])
        .map((row) => ({
          id: row.id,
          name: row.name,
          category: reportCategory({ productType: row.productType, category: row.category }),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [productsQ.data],
  );
  const categories = useMemo(
    () =>
      [
        ...new Set([
          FUEL_CATEGORY,
          UNCATEGORISED,
          ...products.map((row) => row.category).filter(Boolean),
        ]),
      ].sort(),
    [products],
  );
  const canExport = !!report && report.lines.length > 0;
  const onCsv = () => {
    if (!report) return;
    runTask(
      exportCsv(CSV_COLUMNS, report.lines, productPurchasesFileName(report)),
      'Could not export Product-wise Purchases CSV.',
    );
  };
  const onPdf = () => {
    if (report)
      runTask(
        generateProductPurchasesPdf(selectedStation, report, 'save'),
        'Could not generate Product-wise Purchases PDF.',
      );
  };
  const onPrint = () => {
    if (report)
      runTask(
        generateProductPurchasesPdf(selectedStation, report, 'print'),
        'Could not print Product-wise Purchases.',
      );
  };

  return (
    <div className="flex flex-col gap-4">
      <ReportRangeBar
        value={range}
        onChange={setRange}
        clock={clock}
        filters={
          <>
            <Select
              inputSize="sm"
              aria-label="Supplier"
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
            >
              <option value="">All suppliers</option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                </option>
              ))}
            </Select>
            <Select
              inputSize="sm"
              aria-label="Product"
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
            >
              <option value="">All products</option>
              {products.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name}
                </option>
              ))}
            </Select>
            <Select
              inputSize="sm"
              aria-label="Category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="">All categories</option>
              {categories.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </Select>
          </>
        }
        exportMenu={
          <ExportMenu
            onCsv={canExport ? onCsv : undefined}
            onPdf={canExport ? onPdf : undefined}
            onPrint={canExport ? onPrint : undefined}
            aria-label="Export Product-wise Purchases"
          />
        }
        note="Fuel VAT from Fuel Purchases by Entry Date; product GST from product Purchases by Business Date. Supplier payments are excluded."
      />
      <DataSection
        title="Product-wise Purchases"
        query={reportQ}
        placeholderHeight={260}
        shape="cards"
        isEmpty={!report || report.lines.length === 0}
        empty={
          <Panel>
            <EmptyState
              compact
              title="No purchases"
              description="No purchases in this period match the filters."
            />
          </Panel>
        }
      >
        {report && (
          <div className="flex flex-col gap-4">
            <KpiStrip columns="auto">
              <KpiTile label="Total purchases" value={formatMoney(report.totals.total)} />
              <KpiTile label="Invoices" value={String(report.invoices)} />
              <KpiTile label="Fuel VAT" value={formatMoney(report.fuelTotals.vat)} />
              <KpiTile label="ITC GST" value={formatMoney(report.productTotals.gst)} />
            </KpiStrip>
            <section className="flex flex-col gap-2">
              <SectionHeader title="Purchase register" />
              <Panel flush>
                <InteractiveTable
                  bare
                  dense
                  columns={COLUMNS}
                  rows={report.lines}
                  rowKey={(row, index) => `${row.billNo}-${row.productId}-${index}`}
                  totalRow={{
                    label: 'Grand total',
                    values: {
                      taxable: report.totals.taxable,
                      cgst: report.totals.cgst,
                      sgst: report.totals.sgst,
                      igst: report.totals.igst,
                      vat: report.totals.vat,
                      total: report.totals.total,
                    },
                    derive: false,
                  }}
                  title="Purchase register"
                />
              </Panel>
            </section>
            <section className="flex flex-col gap-2">
              <SectionHeader title="Product-wise summary" />
              <Panel flush>
                <InteractiveTable
                  bare
                  dense
                  columns={SUMMARY_COLUMNS}
                  rows={report.byProduct}
                  rowKey={(row) => row.productId}
                  totalRow={{
                    label: 'Grand total',
                    values: {
                      invoices: report.invoices,
                      taxable: report.totals.taxable,
                      gst: report.totals.gst,
                      vat: report.totals.vat,
                      total: report.totals.total,
                    },
                    derive: false,
                  }}
                  title="Product-wise summary"
                />
              </Panel>
            </section>
          </div>
        )}
      </DataSection>
    </div>
  );
}
