import React, { useMemo, useRef, useState } from 'react';
import {
  isVehicleEligibleCustomer,
  normalizeVehicleRegistration,
  type VehicleImportResult,
} from '@pump/shared';
import { Drawer } from '../Drawer.js';
import { Field } from '../primitives/Field.js';
import { Combobox } from '../primitives/Combobox.js';
import {
  Button,
  FilterChips,
  Icon,
  InteractiveTable,
  type TableColumn,
} from '../../pump-ds/index.js';
import { useToast, withNextStep } from '../primitives/ToastProvider.js';
import { useRunTask } from '../../utils/runTask.js';
import { officeSubmitKeys, sendKeyed } from '../../office-records/submitKeys.js';
import { CloudTransactionService } from '../../services/cloud.js';
import {
  VEHICLE_IMPORT_COLUMNS,
  VEHICLE_IMPORT_SINGLE_COLUMNS,
  VEHICLE_SAMPLE_CSV,
  VEHICLE_SINGLE_SAMPLE_CSV,
  parseVehicleCsv,
  type ParsedVehicleRow,
  type VehicleImportCustomer,
  type VehicleImportProduct,
} from './vehicleImport.js';

const transactionService = new CloudTransactionService();

type RowFilter = 'all' | 'errors' | 'warnings';

const Faint: React.FC = () => <span className="text-ink-faint">—</span>;

const rowStatus = (r: ParsedVehicleRow) =>
  r.errors.length ? r.errors.join('; ') : r.warnings.length ? r.warnings.join('; ') : 'OK';

const PREVIEW_COLUMNS: TableColumn<ParsedVehicleRow>[] = [
  {
    id: 'row',
    header: '#',
    kind: 'text',
    width: '6%',
    value: (r) => r.rowNumber,
    cell: (r) => <span className="text-ink-muted">{r.rowNumber}</span>,
  },
  {
    id: 'customer',
    header: 'Customer',
    kind: 'text',
    value: (r) => r.customerName,
    cell: (r) =>
      r.customerName ? <span className="text-ink-strong">{r.customerName}</span> : <Faint />,
  },
  {
    id: 'registration',
    header: 'Registration',
    kind: 'text',
    value: (r) => r.registrationNumber,
    cell: (r) =>
      r.registrationNumber ? (
        <span className="font-mono text-ink-strong">{r.registrationNumber}</span>
      ) : (
        <Faint />
      ),
  },
  {
    id: 'type',
    header: 'Type',
    kind: 'text',
    value: (r) => r.vehicleType,
    cell: (r) => (r.vehicleType ? <span>{r.vehicleType}</span> : <Faint />),
  },
  {
    id: 'fuel',
    header: 'Fuel',
    kind: 'text',
    value: (r) => r.defaultProductName,
    cell: (r) => (r.defaultProductName ? <span>{r.defaultProductName}</span> : <Faint />),
  },
  {
    id: 'status',
    header: 'Status',
    kind: 'text',
    width: '32%',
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

export interface VehicleImportDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  /** All customers in the organization (needed to explain inactive/Regular matches). */
  customers: VehicleImportCustomer[];
  /** All products in the organization (filtered to active FUEL inside the parser). */
  products: VehicleImportProduct[];
  /** Existing vehicles across the organization (including inactive) for duplicate detection. */
  existingVehicles: { registrationNumber?: string | null }[];
  /** True while the existing-vehicles query is still loading (blocks import to avoid blind duplicates). */
  existingVehiclesPending?: boolean;
  /** True when the existing-vehicles query failed (blocks import to avoid blind duplicates). */
  existingVehiclesError?: boolean;
  /** True when the products query failed (warns that fuel lookups are unavailable). */
  productsError?: boolean;
  /** When opened from a customer's statement, locks the import to this customer. */
  lockedCustomer?: VehicleImportCustomer | null;
  /**
   * Called once the import has landed. Synchronous on purpose: refresh the
   * list in the background, so a failed refresh is never read as a failed import.
   */
  onImported: () => void;
}

/**
 * Bulk-import customer vehicles from CSV. Supports both multi-customer sheets
 * (matching Credit/Fleet customers by name or fleet code) and single-customer
 * mode (selected in the drawer or pre-locked from a customer statement).
 */
export const VehicleImportDrawer: React.FC<VehicleImportDrawerProps> = ({
  isOpen,
  onClose,
  ...rest
}) => (
  <Drawer isOpen={isOpen} onClose={onClose} title="Import vehicles (CSV)" widthVariant="wide">
    <VehicleImportForm key={rest.lockedCustomer?.id ?? 'wide'} onClose={onClose} {...rest} />
  </Drawer>
);

const VehicleImportForm: React.FC<Omit<VehicleImportDrawerProps, 'isOpen'>> = ({
  onClose,
  customers,
  products,
  existingVehicles,
  existingVehiclesPending = false,
  existingVehiclesError = false,
  productsError = false,
  lockedCustomer,
  onImported,
}) => {
  const toast = useToast();
  const runTask = useRunTask();
  const fileRef = useRef<HTMLInputElement>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState(lockedCustomer?.id ?? '');
  const [fileName, setFileName] = useState('');
  const [rawCsvText, setRawCsvText] = useState<string | null>(null);
  const [rowFilter, setRowFilter] = useState<RowFilter>('all');
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<Pick<
    VehicleImportResult,
    'total' | 'createdCount' | 'failed'
  > | null>(null);

  const eligibleCustomers = useMemo(() => customers.filter(isVehicleEligibleCustomer), [customers]);

  const activeCustomer = useMemo(() => {
    if (lockedCustomer) return lockedCustomer;
    if (!selectedCustomerId) return null;
    return eligibleCustomers.find((c) => c.id === selectedCustomerId) ?? null;
  }, [lockedCustomer, selectedCustomerId, eligibleCustomers]);

  const existingRegistrations = useMemo(
    () =>
      new Set(
        existingVehicles
          .map((v) => normalizeVehicleRegistration(v.registrationNumber ?? ''))
          .filter(Boolean),
      ),
    [existingVehicles],
  );

  const customerOptions = useMemo(
    () => [
      { value: '', label: 'Match from file (all customers)' },
      ...eligibleCustomers.map((c) => ({
        value: c.id,
        label: c.fleetCode
          ? `${c.name} (${c.customerType} · ${c.fleetCode})`
          : `${c.name} (${c.customerType})`,
      })),
    ],
    [eligibleCustomers],
  );

  const rows = useMemo(
    () =>
      rawCsvText === null
        ? []
        : parseVehicleCsv(rawCsvText, {
            customers,
            products,
            existingRegistrations,
            lockedCustomer: activeCustomer,
          }).rows,
    [rawCsvText, customers, products, existingRegistrations, activeCustomer],
  );

  const reportParseError = (text: string, targetCustomer: VehicleImportCustomer | null) => {
    const parsed = parseVehicleCsv(text, {
      customers,
      products,
      existingRegistrations,
      lockedCustomer: targetCustomer,
    });
    setRowFilter('all');
    if (parsed.error === 'empty') {
      toast.error(
        withNextStep('The CSV has no data rows', 'Add rows under the header and upload it again.'),
      );
    } else if (parsed.error === 'columns') {
      const required = targetCustomer ? 'registrationNumber' : 'customer and registrationNumber';
      toast.error(
        withNextStep(
          `The CSV must include ${required}`,
          'Add the missing columns and upload it again.',
        ),
      );
    }
  };

  const reset = () => {
    setFileName('');
    setRawCsvText(null);
    setRowFilter('all');
    setResult(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleCustomerChange = (customerId: string) => {
    setSelectedCustomerId(customerId);
    setResult(null);
    if (rawCsvText !== null) {
      const nextCustomer = customerId
        ? (eligibleCustomers.find((c) => c.id === customerId) ?? null)
        : null;
      reportParseError(rawCsvText, nextCustomer);
    }
  };

  const handleFile = async (file: File) => {
    setResult(null);
    const text = await file.text();
    setFileName(file.name);
    setRawCsvText(text);
    reportParseError(text, activeCustomer);
  };

  const downloadSample = () => {
    const sample = activeCustomer ? VEHICLE_SINGLE_SAMPLE_CSV : VEHICLE_SAMPLE_CSV;
    const blob = new Blob([sample], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeCustomer
      ? 'pumpos_customer_vehicles_sample.csv'
      : 'pumpos_vehicles_sample.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const validRows = useMemo(() => rows.filter((r) => r.errors.length === 0 && r.payload), [rows]);
  const errorCount = useMemo(() => rows.filter((r) => r.errors.length > 0).length, [rows]);
  const warningCount = useMemo(
    () => rows.filter((r) => r.errors.length === 0 && r.warnings.length > 0).length,
    [rows],
  );
  const visibleRows = useMemo(() => {
    if (rowFilter === 'errors') return rows.filter((r) => r.errors.length > 0);
    if (rowFilter === 'warnings') {
      return rows.filter((r) => r.errors.length === 0 && r.warnings.length > 0);
    }
    return rows;
  }, [rows, rowFilter]);

  const runImport = async () => {
    const payloads = validRows.map((r) => r.payload!);
    if (payloads.length === 0) {
      toast.error(
        withNextStep('No valid rows to import', 'Fix the rows marked in the preview, then import.'),
      );
      return;
    }
    let res: Awaited<ReturnType<typeof transactionService.importVehicles>>;
    try {
      setImporting(true);
      res = await sendKeyed(
        officeSubmitKeys.session('transactions:vehicles:import'),
        { vehicles: payloads },
        (idempotencyKey) => transactionService.importVehicles(payloads, { idempotencyKey }),
      );
    } catch (err: any) {
      toast.error(
        withNextStep(err.message || 'The import failed', 'Check the file and import again.'),
      );
      return;
    } finally {
      setImporting(false);
    }
    setResult({ total: res.total, createdCount: res.createdCount, failed: res.failed });
    if (res.createdCount > 0) {
      toast.success(`Imported ${res.createdCount} vehicle${res.createdCount === 1 ? '' : 's'}.`);
    }
    if (res.failed.length > 0) {
      toast.error(
        withNextStep(
          `${res.failed.length} row${res.failed.length === 1 ? '' : 's'} failed`,
          'See the details below, fix them and import those rows again.',
        ),
      );
    }
    onImported();
  };

  const columns = activeCustomer ? VEHICLE_IMPORT_SINGLE_COLUMNS : VEHICLE_IMPORT_COLUMNS;

  return (
    <div className="flex flex-col gap-4">
      <div className="text-[13px] leading-normal text-ink-muted">
        Upload a CSV to bulk-add customer vehicles. Rows are validated here before anything is sent.
        Using Excel or Google Sheets? Save or export the sheet as <code>.csv</code> before
        uploading.
        <span className="mt-1.5 block text-[12px]">
          Required:{' '}
          <code>{activeCustomer ? 'registrationNumber' : 'customer, registrationNumber'}</code>. All
          columns: <code className="text-ink">{columns.join(', ')}</code>
        </span>
        <span className="mt-1 block text-[12px]">
          Spaces, hyphens, dots, and slashes in registration numbers are stripped automatically
          (e.g. <code>KL-07-AB-1234</code> → <code>KL07AB1234</code>). Duplicates are skipped.
        </span>
        <span className="mt-1 block text-[12px]">
          Common <code>vehicleType</code> labels map automatically (e.g. lorry → Truck, bike →
          Two-wheeler). Missing or invalid-length types import as <code>Other</code> with a warning
          and can be edited later. Unrecognized <code>defaultProduct</code> values leave fuel blank
          with a warning.
        </span>
      </div>

      {existingVehiclesPending && !existingVehiclesError && (
        <div
          role="status"
          className="rounded-input bg-surface-alt px-3 py-2 text-[12px] text-ink-muted"
        >
          Loading existing vehicles for duplicate detection…
        </div>
      )}

      {existingVehiclesError && (
        <div
          role="alert"
          className="rounded-input bg-danger-bg px-3 py-2 text-[12px] text-danger-fg"
        >
          Existing vehicles could not be loaded, so duplicate detection is unavailable. Close and
          retry after the Vehicles list loads.
        </div>
      )}

      {productsError && (
        <div
          role="status"
          className="rounded-input bg-warning-bg px-3 py-2 text-[12px] text-warning-fg"
        >
          Products could not be loaded, so default fuel products will be left blank until retried.
        </div>
      )}

      {lockedCustomer ? (
        <div className="rounded-card border border-border-soft bg-surface-alt px-3 py-2 text-[12px] text-ink-muted">
          Importing vehicles for{' '}
          <span className="font-semibold text-ink-strong">{lockedCustomer.name}</span>
          {lockedCustomer.fleetCode ? ` (${lockedCustomer.fleetCode})` : ''}.
        </div>
      ) : (
        <Field label="For customer">
          <Combobox
            options={customerOptions}
            value={selectedCustomerId}
            onChange={handleCustomerChange}
            placeholder="Match from file (all customers)"
            searchPlaceholder="Search customers…"
          />
        </Field>
      )}

      <div className="flex flex-wrap items-center gap-2.5">
        <Button
          type="button"
          variant={rows.length === 0 ? 'primary' : 'secondary'}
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
            e.target.value = '';
            if (f) runTask(handleFile(f), 'Could not read that CSV file.');
          }}
        />
      </div>

      {rows.length > 0 && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FilterChips<RowFilter>
              aria-label="Filter import preview"
              value={rowFilter}
              onChange={setRowFilter}
              options={[
                { value: 'all', label: 'All', count: rows.length },
                { value: 'errors', label: 'Errors', count: errorCount },
                { value: 'warnings', label: 'Warnings', count: warningCount },
              ]}
            />
            <div className="flex gap-3 text-[12px] font-semibold">
              <span className="text-success-fg">{validRows.length} valid</span>
              {warningCount > 0 && (
                <span className="text-warning-fg">{warningCount} with warnings</span>
              )}
              {errorCount > 0 && <span className="text-danger-fg">{errorCount} with errors</span>}
            </div>
          </div>

          <div className="max-h-[340px] overflow-auto">
            <InteractiveTable
              columns={PREVIEW_COLUMNS}
              rows={visibleRows}
              rowKey={(r) => String(r.rowNumber)}
              title="vehicle import preview"
            />
          </div>

          {result && (
            <div className="rounded-card bg-surface-alt px-3 py-2.5 text-[12px]">
              <div className="font-semibold text-ink-strong">
                Imported {result.createdCount} of {result.total} submitted row
                {result.total === 1 ? '' : 's'}.
              </div>
              {result.failed.length > 0 && (
                <ul className="mt-1.5 list-disc pl-[18px] text-danger-fg">
                  {result.failed.map((f, i) => (
                    <li key={`${f.rowNumber ?? i}-${f.registrationNumber ?? ''}`}>
                      {[
                        f.rowNumber != null ? `Row ${f.rowNumber}` : null,
                        f.registrationNumber || null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'Row'}
                      : {f.error}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2.5">
            <Button type="button" variant="secondary" onClick={reset} disabled={importing}>
              Clear
            </Button>
            <Button type="button" variant="secondary" onClick={onClose} disabled={importing}>
              Close
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={() => runTask(runImport(), 'Could not import the vehicles.')}
              disabled={
                importing ||
                validRows.length === 0 ||
                existingVehiclesPending ||
                existingVehiclesError
              }
              loading={importing}
            >
              {importing
                ? 'Importing…'
                : `Import ${validRows.length} vehicle${validRows.length === 1 ? '' : 's'}`}
            </Button>
          </div>
        </>
      )}
    </div>
  );
};
