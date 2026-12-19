import React, { useMemo, useRef, useState } from 'react';
import { Drawer } from '../Drawer.js';
import { Button, Chip, Icon, InteractiveTable, type TableColumn } from '../../pump-ds/index.js';
import { useToast, withNextStep } from '../primitives/ToastProvider.js';
import { useRunTask } from '../../utils/runTask.js';
import { officeSubmitKeys, sendKeyed } from '../../office-records/submitKeys.js';
import { CloudProductService } from '../../services/cloud.js';
import type { Product } from '@pump/shared';
import { PRODUCT_UNITS } from '@pump/shared';

import {
  COLUMNS,
  SAMPLE_CSV,
  PRODUCT_TYPES,
  parseProductCsv,
  type ParsedRow,
} from './productImport.js';
const productService = new CloudProductService();

const Faint: React.FC = () => <span className="text-ink-faint">—</span>;

const rowStatus = (r: ParsedRow) =>
  r.errors.length ? r.errors.join('; ') : r.warnings.length ? r.warnings.join('; ') : 'OK';

const PREVIEW_COLUMNS: TableColumn<ParsedRow>[] = [
  {
    id: 'row',
    header: '#',
    kind: 'text',
    width: '6%',
    value: (r) => r.rowNumber,
    cell: (r) => <span className="text-ink-muted">{r.rowNumber}</span>,
  },
  {
    id: 'name',
    header: 'Name',
    kind: 'text',
    value: (r) => r.raw.name,
    cell: (r) => (r.raw.name ? <span className="text-ink-strong">{r.raw.name}</span> : <Faint />),
  },
  {
    id: 'code',
    header: 'Code',
    kind: 'text',
    value: (r) => r.raw.code,
    cell: (r) => (r.raw.code ? <span className="font-mono">{r.raw.code}</span> : <Faint />),
  },
  {
    id: 'type',
    header: 'Type',
    kind: 'text',
    value: (r) => r.productType,
    cell: (r) => (
      <Chip tone="neutral" size="md">
        {r.productType}
      </Chip>
    ),
  },
  {
    id: 'status',
    header: 'Status',
    kind: 'text',
    width: '40%',
    value: rowStatus,
    cell: (r) => (
      <span
        className={
          r.errors.length
            ? 'whitespace-normal text-danger-fg'
            : r.warnings.length
              ? 'whitespace-normal text-warning-fg'
              : 'text-success-fg'
        }
      >
        {rowStatus(r)}
      </span>
    ),
  },
];

interface ProductImportDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  existingProducts: Product[];
  selectedStation?: { id: string } | null;
  /**
   * Called once the import has landed. Synchronous on purpose: refresh the
   * list in the background, so a failed refresh is never read as a failed
   * import.
   */
  onImported: () => void;
}

export const ProductImportDrawer: React.FC<ProductImportDrawerProps> = ({
  isOpen,
  onClose,
  existingProducts,
  selectedStation,
  onImported,
}) => {
  const toast = useToast();
  const runTask = useRunTask();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<{
    createdCount: number;
    failed: { code?: string; name?: string; error: string }[];
  } | null>(null);

  const existingCodes = useMemo(
    () => new Set(existingProducts.map((p) => (p.code || '').toUpperCase())),
    [existingProducts],
  );

  const validCount = useMemo(() => rows.filter((r) => r.errors.length === 0).length, [rows]);
  const warningCount = useMemo(
    () => rows.filter((r) => r.errors.length === 0 && r.warnings.length > 0).length,
    [rows],
  );

  const reset = () => {
    setFileName('');
    setRows([]);
    setResult(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleFile = async (file: File) => {
    setResult(null);
    const text = await file.text();
    setFileName(file.name);
    const parsed = parseProductCsv(text, existingCodes, selectedStation?.id);
    setRows(parsed.rows);
    if (parsed.error === 'empty') {
      toast.error(
        withNextStep('The CSV has no data rows', 'Add rows under the header and upload it again.'),
      );
    } else if (parsed.error === 'columns') {
      toast.error(
        withNextStep(
          'The CSV must include name, code and unit',
          'Add the missing columns and upload it again.',
        ),
      );
    }
  };

  const downloadSample = () => {
    const blob = new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pumpos_products_sample.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const runImport = async () => {
    const payloads = rows.filter((r) => r.errors.length === 0 && r.payload).map((r) => r.payload);
    if (payloads.length === 0) {
      toast.error(
        withNextStep('No valid rows to import', 'Fix the rows marked in the preview, then import.'),
      );
      return;
    }
    const stationId = selectedStation?.id;
    let res: Awaited<ReturnType<typeof productService.importProducts>>;
    try {
      setImporting(true);
      res = await sendKeyed(
        officeSubmitKeys.session('setup:products:import'),
        { products: payloads, stationId },
        (idempotencyKey) => productService.importProducts(payloads, stationId, { idempotencyKey }),
      );
    } catch (err: any) {
      toast.error(
        withNextStep(err.message || 'The import failed', 'Check the file and import again.'),
      );
      return;
    } finally {
      setImporting(false);
    }
    // Reported outside the try: the import has landed, so nothing after this
    // point may surface as "Import failed".
    setResult({ createdCount: res.createdCount, failed: res.failed });
    if (res.createdCount > 0)
      toast.success(`Imported ${res.createdCount} product${res.createdCount === 1 ? '' : 's'}.`);
    if (res.failed.length > 0)
      toast.error(
        withNextStep(
          `${res.failed.length} row${res.failed.length === 1 ? '' : 's'} failed`,
          'See the details below, fix them and import those rows again.',
        ),
      );
    onImported();
  };

  return (
    <Drawer
      isOpen={isOpen}
      onClose={() => {
        reset();
        onClose();
      }}
      title="Import products (CSV)"
      widthVariant="wide"
    >
      <div className="flex flex-col gap-4">
        <div className="text-[13px] leading-normal text-ink-muted">
          Upload a CSV to bulk-add products. Rows are validated here before anything is sent.
          Required columns: <code>name, code, unit</code>. All columns:
          <code className="mt-1.5 block text-[12px] text-ink">{COLUMNS.join(', ')}</code>
          <span className="text-[12px]">
            Cost is entered <strong>ex-GST</strong> (pre-tax). Opening stock applies to non-fuel
            items and needs a selected station.
          </span>
          <span className="mt-1 block text-[12px]">
            Accepted <code>productType</code> values: <code>{PRODUCT_TYPES.join(', ')}</code>.
            Common labels map automatically (e.g. engine oil to LUBRICANT). Missing or unknown types
            import as <code>OTHER</code> with a warning. Unknown labels fill a blank category.
          </span>
          <span className="mt-1 block text-[12px]">
            Accepted units: <code>{PRODUCT_UNITS.map((u) => u.value).join(', ')}</code>. Common
            spellings (pc, litre, kgs, job…) are auto-mapped; anything unrecognized imports as{' '}
            <code>Nos</code> with a warning.
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant="primary"
            leftIcon={<Icon name="upload" size="sm" />}
            onClick={() => fileRef.current?.click()}
          >
            Choose CSV file
          </Button>
          <Button
            type="button"
            variant="secondary"
            leftIcon={<Icon name="download" size="sm" />}
            onClick={downloadSample}
          >
            Download sample CSV
          </Button>
          {fileName && <span className="text-[12px] text-ink-muted">{fileName}</span>}
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) runTask(handleFile(f), 'Could not read that CSV file.');
            }}
          />
        </div>

        {rows.length > 0 && (
          <>
            <div className="flex gap-4 text-[12px] font-semibold">
              <span className="text-success-fg">{validCount} valid</span>
              {warningCount > 0 && (
                <span className="text-warning-fg">{warningCount} with warnings</span>
              )}
              <span className="text-danger-fg">{rows.length - validCount} with errors</span>
              <span className="text-ink-muted">{rows.length} total</span>
            </div>

            <div className="max-h-[340px] overflow-auto">
              <InteractiveTable
                columns={PREVIEW_COLUMNS}
                rows={rows}
                rowKey={(r) => String(r.rowNumber)}
                title="import preview"
              />
            </div>

            {result && (
              <div className="rounded-card bg-surface-alt px-3 py-2.5 text-[12px]">
                <div className="font-semibold text-ink-strong">
                  Imported {result.createdCount} of {rows.length} rows.
                </div>
                {result.failed.length > 0 && (
                  <ul className="mt-1.5 list-disc pl-[18px] text-danger-fg">
                    {result.failed.map((f, i) => (
                      <li key={i}>
                        {f.code || f.name || 'row'}: {f.error}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2.5">
              <Button type="button" variant="secondary" onClick={reset}>
                Clear
              </Button>
              <Button
                type="button"
                variant="primary"
                onClick={() => runTask(runImport(), 'Could not import the products.')}
                disabled={importing || validCount === 0}
              >
                {importing
                  ? 'Importing…'
                  : `Import ${validCount} product${validCount === 1 ? '' : 's'}`}
              </Button>
            </div>
          </>
        )}
      </div>
    </Drawer>
  );
};
