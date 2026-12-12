import React, { useMemo, useState } from 'react';
import type { Station, ProductPurchaseLine } from '@pump/shared';
import {
  DataSection,
  EmptyState,
  ExportMenu,
  InteractiveTable,
  KpiStrip,
  KpiTile,
  Panel,
  Select,
  computeRange,
  type DateRange,
  type TableColumn,
} from '../../pump-ds/index.js';
import { ReportRangeBar } from './ReportRangeBar.js';
import { useProductPurchasesReport, useProducts, useSuppliers } from '../../query/hooks.js';
import { exportCsv, type CsvColumn } from '../../services/exportCsv.js';
import {
  generateProductPurchasesPdf,
  productPurchasesFileName,
} from '../../services/reports/productPurchasePdf.js';
import { useRunTask } from '../../utils/runTask.js';

const COLUMNS: TableColumn<ProductPurchaseLine>[] = [
  { id: 'date', header: 'Date', kind: 'date', value: (row) => row.date },
  { id: 'supplier', header: 'Supplier', kind: 'text', value: (row) => row.supplier },
  { id: 'billNo', header: 'Bill no', kind: 'text', value: (row) => row.billNo },
  { id: 'product', header: 'Product', kind: 'text', value: (row) => row.product },
  { id: 'qty', header: 'Qty', kind: 'qty', value: (row) => row.qty, unit: (row) => row.unit },
  { id: 'taxable', header: 'Taxable', kind: 'money', value: (row) => row.taxable },
  { id: 'gst', header: 'GST', kind: 'money', value: (row) => row.cgst + row.sgst + row.igst },
  { id: 'vat', header: 'VAT', kind: 'money', value: (row) => row.vat },
  { id: 'total', header: 'Total', kind: 'money', value: (row) => row.total, emphasis: true },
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
  { header: 'Taxable', value: (row) => row.taxable },
  { header: 'CGST', value: (row) => row.cgst },
  { header: 'SGST', value: (row) => row.sgst },
  { header: 'IGST', value: (row) => row.igst },
  { header: 'VAT', value: (row) => row.vat },
  { header: 'Total', value: (row) => row.total },
];

export function ProductPurchasesPanel({ selectedStation }: { selectedStation: Station | null }) {
  const stationId = selectedStation?.id ?? null;
  const timeZone =
    typeof selectedStation?.settings?.timezone === 'string'
      ? selectedStation.settings.timezone
      : undefined;
  const clock = useMemo(() => ({ timeZone }), [timeZone]);
  const [range, setRange] = useState<DateRange>(() => computeRange('this-month', clock));
  const [supplierId, setSupplierId] = useState('');
  const [productId, setProductId] = useState('');
  const [category, setCategory] = useState('');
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
        .map((row) => ({ id: row.id, name: row.name, category: row.category ?? '' }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [productsQ.data],
  );
  const categories = useMemo(
    () => [...new Set(products.map((row) => row.category).filter(Boolean))].sort(),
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
        flush
        shape="cards"
        isEmpty={!report || report.lines.length === 0}
        empty={
          <div className="p-3">
            <EmptyState
              compact
              title="No purchases"
              description="No purchases in this period match the filters."
            />
          </div>
        }
      >
        {report && (
          <div className="flex flex-col gap-4 p-3">
            <KpiStrip columns="auto">
              <KpiTile
                label="Total purchases"
                value={`₹${report.totals.total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`}
              />
              <KpiTile label="Invoices" value={String(report.invoices)} />
              <KpiTile
                label="Fuel VAT"
                value={`₹${report.fuelTotals.vat.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`}
              />
              <KpiTile
                label="ITC GST"
                value={`₹${report.productTotals.gst.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`}
              />
            </KpiStrip>
            <Panel flush>
              <InteractiveTable
                columns={COLUMNS}
                rows={report.lines}
                rowKey={(row, index) => `${row.billNo}-${row.productId}-${index}`}
                totalRow={{
                  label: 'Grand total',
                  values: {
                    taxable: report.totals.taxable,
                    gst: report.totals.gst,
                    vat: report.totals.vat,
                    total: report.totals.total,
                  },
                  derive: false,
                }}
                title="Purchase register"
              />
            </Panel>
          </div>
        )}
      </DataSection>
    </div>
  );
}
