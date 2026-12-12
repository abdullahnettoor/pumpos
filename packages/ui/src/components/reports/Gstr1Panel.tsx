import React, { useMemo, useState } from 'react';
import type {
  Gstr1B2bRow,
  Gstr1B2csBuildUp,
  Gstr1B2csRow,
  Gstr1DocRow,
  Gstr1HsnRow,
  Station,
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
  computeRange,
  type DateRange,
  type TableColumn,
} from '../../pump-ds/index.js';
import { useGstr1Report } from '../../query/hooks.js';
import { exportCsv } from '../../services/exportCsv.js';
import { GSTR1_CSV_COLUMNS, gstr1CsvRows } from '../../services/reports/gstr1Export.js';
import { generateGstr1Pdf, gstr1FileName } from '../../services/reports/gstr1Pdf.js';
import { formatMoney } from '../../utils/format.js';
import { useRunTask } from '../../utils/runTask.js';
import { ReportRangeBar } from './ReportRangeBar.js';

const B2B_COLUMNS: TableColumn<Gstr1B2bRow>[] = [
  { id: 'gstin', header: 'Customer GSTIN', kind: 'text', value: (row) => row.gstin },
  {
    id: 'name',
    header: 'Customer name',
    kind: 'text',
    value: (row) => row.name,
    cell: (row) => (
      <div className="flex flex-col">
        <span className="font-medium text-ink">{row.name}</span>
        {row.items ? <span className="text-xs text-ink-muted">{row.items}</span> : null}
      </div>
    ),
  },
  { id: 'invoiceNo', header: 'Invoice no', kind: 'text', value: (row) => row.invoiceNo },
  { id: 'date', header: 'Date', kind: 'date', value: (row) => row.date },
  {
    id: 'placeOfSupply',
    header: 'Place of supply',
    kind: 'text',
    value: (row) => row.placeOfSupply,
  },
  { id: 'taxable', header: 'Taxable', kind: 'money', value: (row) => row.taxable },
  {
    id: 'rate',
    header: 'Rate',
    kind: 'text',
    value: (row) => row.rate,
    cell: (row) => `${row.rate}%`,
    text: (row) => `${row.rate}%`,
  },
  { id: 'cgst', header: 'CGST', kind: 'money', value: (row) => row.cgst },
  { id: 'sgst', header: 'SGST', kind: 'money', value: (row) => row.sgst },
  { id: 'igst', header: 'IGST', kind: 'money', value: (row) => row.igst },
  {
    id: 'value',
    header: 'Invoice value',
    kind: 'money',
    value: (row) => row.value,
    emphasis: true,
  },
];

const B2CS_COLUMNS: TableColumn<Gstr1B2csRow>[] = [
  { id: 'type', header: 'Type', kind: 'text', value: () => 'OE' },
  {
    id: 'placeOfSupply',
    header: 'Place of supply',
    kind: 'text',
    value: (row) => row.placeOfSupply,
  },
  {
    id: 'rate',
    header: 'Rate',
    kind: 'text',
    value: (row) => row.rate,
    cell: (row) => `${row.rate}%`,
    text: (row) => `${row.rate}%`,
  },
  { id: 'taxable', header: 'Taxable', kind: 'money', value: (row) => row.taxable },
  { id: 'cgst', header: 'CGST', kind: 'money', value: (row) => row.cgst },
  { id: 'sgst', header: 'SGST', kind: 'money', value: (row) => row.sgst },
  { id: 'cess', header: 'Cess', kind: 'money', value: (row) => row.cess },
];

const BUILD_UP_COLUMNS: TableColumn<Gstr1B2csBuildUp>[] = [
  { id: 'label', header: 'B2CS build-up', kind: 'text', value: (row) => row.label },
  {
    id: 'taxable',
    header: 'Taxable',
    kind: 'money',
    value: (row) => row.sign * row.taxable,
  },
  {
    id: 'tax',
    header: 'Tax',
    kind: 'money',
    value: (row) => row.sign * row.tax,
  },
];

const HSN_COLUMNS: TableColumn<Gstr1HsnRow>[] = [
  { id: 'tab', header: 'B2B / B2C', kind: 'text', value: (row) => row.tab },
  { id: 'hsn', header: 'HSN / SAC', kind: 'text', value: (row) => row.hsn },
  { id: 'description', header: 'Description', kind: 'text', value: (row) => row.description },
  { id: 'uqc', header: 'UQC', kind: 'text', value: (row) => row.uqc },
  { id: 'qty', header: 'Qty', kind: 'qty', value: (row) => row.qty },
  {
    id: 'rate',
    header: 'Rate',
    kind: 'text',
    value: (row) => row.rate,
    cell: (row) => `${row.rate}%`,
    text: (row) => `${row.rate}%`,
  },
  { id: 'taxable', header: 'Taxable', kind: 'money', value: (row) => row.taxable },
  { id: 'igst', header: 'IGST', kind: 'money', value: (row) => row.igst },
  { id: 'cgst', header: 'CGST', kind: 'money', value: (row) => row.cgst },
  { id: 'sgst', header: 'SGST', kind: 'money', value: (row) => row.sgst },
  {
    id: 'totalTax',
    header: 'Total tax',
    kind: 'money',
    value: (row) => row.totalTax,
    emphasis: true,
  },
];

const DOC_COLUMNS: TableColumn<Gstr1DocRow>[] = [
  { id: 'nature', header: 'Nature of document', kind: 'text', value: (row) => row.nature },
  { id: 'from', header: 'Sr. no from', kind: 'text', value: (row) => row.from },
  { id: 'to', header: 'Sr. no to', kind: 'text', value: (row) => row.to },
  { id: 'total', header: 'Total number', kind: 'text', value: (row) => row.total },
  { id: 'cancelled', header: 'Cancelled', kind: 'text', value: (row) => row.cancelled },
  {
    id: 'netIssued',
    header: 'Net issued',
    kind: 'text',
    value: (row) => row.netIssued,
  },
];

export function Gstr1Panel({ selectedStation }: { selectedStation: Station | null }) {
  const stationId = selectedStation?.id ?? null;
  const settings = (selectedStation?.settings || {}) as {
    timezone?: string;
    business_day_starts_at?: string;
  };
  const clock = useMemo(
    () => ({ timeZone: settings.timezone, dayStartsAt: settings.business_day_starts_at }),
    [settings.timezone, settings.business_day_starts_at],
  );
  const [range, setRange] = useState<DateRange>(() => computeRange('this-month', clock));
  const reportQ = useGstr1Report({
    stationId,
    from: range.from,
    to: range.to,
  });
  const runTask = useRunTask();
  const report = reportQ.data;
  const hasRows =
    !!report &&
    (report.b2b.length > 0 ||
      report.b2cs.length > 0 ||
      report.hsn.length > 0 ||
      report.docs.length > 0);
  const canExport = hasRows;

  const onCsv = () => {
    if (!report) return;
    runTask(
      exportCsv(GSTR1_CSV_COLUMNS, gstr1CsvRows(report), gstr1FileName(report)),
      'Could not export GSTR-1 CSV.',
    );
  };
  const onPdf = () => {
    if (!report) return;
    runTask(generateGstr1Pdf(selectedStation, report, 'save'), 'Could not generate GSTR-1 PDF.');
  };
  const onPrint = () => {
    if (!report) return;
    runTask(generateGstr1Pdf(selectedStation, report, 'print'), 'Could not print GSTR-1.');
  };

  return (
    <div className="flex flex-col gap-4">
      <ReportRangeBar
        value={range}
        onChange={setRange}
        clock={clock}
        presets={['this-month', 'last-month', 'custom']}
        exportMenu={
          <ExportMenu
            onCsv={canExport ? onCsv : undefined}
            onPdf={canExport ? onPdf : undefined}
            onPrint={canExport ? onPrint : undefined}
            aria-label="Export GSTR-1"
          />
        }
        note="Return period · inclusive. GST Product Sales and GST Income only; fuel, non-GST supplies, B2C large, credit/debit notes and amendments are excluded. Figures are frozen on each sale / record."
      />
      <DataSection
        title="GSTR-1"
        query={reportQ}
        placeholderHeight={260}
        flush
        shape="cards"
        isEmpty={!hasRows}
        empty={
          <div className="p-3">
            <EmptyState
              compact
              title="No GSTR-1 supplies"
              description="No in-scope GST supplies in this return period."
            />
          </div>
        }
      >
        {report && hasRows && (
          <div className="flex flex-col gap-4 p-3">
            <KpiStrip>
              <KpiTile label="Total taxable" value={formatMoney(report.totals.all.taxable)} />
              <KpiTile label="Total tax" value={formatMoney(report.totals.all.totalTax)} />
              <KpiTile label="B2B invoices" value={String(report.totals.b2b.invoiceCount)} />
              <KpiTile label="B2CS taxable" value={formatMoney(report.totals.b2cs.taxable)} />
              <KpiTile label="Fuel (VAT, excluded)" value={formatMoney(report.fuelExcluded)} />
            </KpiStrip>
            <section className="flex flex-col gap-2">
              <SectionHeader title="Table 4A — B2B invoices" />
              <Panel flush>
                <InteractiveTable
                  columns={B2B_COLUMNS}
                  rows={report.b2b}
                  rowKey={(row) => `${row.invoiceNo}-${row.rate}`}
                  totalRow={{ label: `B2B total · ${report.totals.b2b.invoiceCount} invoices` }}
                  title="B2B invoices"
                  bare
                  dense
                />
              </Panel>
            </section>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <section className="flex flex-col gap-2 lg:col-span-7">
                <SectionHeader title="Table 7 — B2C small" />
                <Panel flush>
                  <InteractiveTable
                    columns={B2CS_COLUMNS}
                    rows={report.b2cs}
                    rowKey={(row) => `${row.placeOfSupply}-${row.rate}`}
                    totalRow={{ label: 'B2CS total' }}
                    title="B2C small by rate"
                    bare
                    dense
                  />
                </Panel>
              </section>
              <section className="flex flex-col gap-2 lg:col-span-5">
                <SectionHeader title="How Table 7 is reached" />
                <Panel flush>
                  <InteractiveTable
                    columns={BUILD_UP_COLUMNS}
                    rows={report.b2csBuildUp}
                    rowKey={(row) => row.label}
                    totalRow={{ label: '= B2CS' }}
                    title="B2CS build-up"
                    bare
                    dense
                  />
                </Panel>
              </section>
            </div>
            <section className="flex flex-col gap-2">
              <SectionHeader
                title="Table 12 — HSN-wise summary"
                subtitle={`Check (Table 4A + Table 7): Taxable ${formatMoney(report.totals.all.taxable)} · Tax ${formatMoney(report.totals.all.totalTax)}`}
              />
              <Panel flush>
                <InteractiveTable
                  columns={HSN_COLUMNS}
                  rows={report.hsn}
                  rowKey={(row) => `${row.tab}-${row.hsn}-${row.uqc}-${row.rate}`}
                  totalRow={{ label: 'HSN total' }}
                  title="HSN summary"
                  bare
                  dense
                />
              </Panel>
            </section>
            <section className="flex flex-col gap-2">
              <SectionHeader title="Table 13 — Documents issued" />
              <Panel flush>
                <InteractiveTable
                  columns={DOC_COLUMNS}
                  rows={report.docs}
                  rowKey={(row) => `${row.nature}-${row.from}-${row.to}`}
                  title="Document summary"
                  bare
                  dense
                />
              </Panel>
            </section>
          </div>
        )}
      </DataSection>
    </div>
  );
}
