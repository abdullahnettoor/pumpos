import React, { useMemo, useState } from 'react';
import type {
  Gstr3bItcRow,
  Gstr3bItcSource,
  Gstr3bOutwardRow,
  Gstr3bOutputSource,
  Gstr3bPaymentLine,
  Gstr3bTaxHead,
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
import { useGstr3bReport } from '../../query/hooks.js';
import { exportCsv } from '../../services/exportCsv.js';
import { GSTR3B_CSV_COLUMNS, gstr3bCsvRows } from '../../services/reports/gstr3bExport.js';
import { generateGstr3bPdf, gstr3bFileName } from '../../services/reports/gstr3bPdf.js';
import { formatMoney } from '../../utils/format.js';
import { useRunTask } from '../../utils/runTask.js';
import { ReportRangeBar } from './ReportRangeBar.js';

const HEAD_LABEL: Record<Gstr3bTaxHead, string> = {
  igst: 'Integrated tax (IGST)',
  cgst: 'Central tax (CGST)',
  sgst: 'State tax (SGST)',
  cess: 'Cess',
};

const SHORT_HEAD_LABEL: Record<Gstr3bTaxHead, string> = {
  igst: 'IGST',
  cgst: 'CGST',
  sgst: 'SGST',
  cess: 'Cess',
};

function taxColumn<
  T extends { tax?: Partial<Record<Gstr3bTaxHead, number>>; unsupported?: boolean },
>(head: Gstr3bTaxHead): TableColumn<T> {
  return {
    id: head,
    header: SHORT_HEAD_LABEL[head],
    kind: 'money',
    value: (row) => row.tax?.[head] ?? 0,
    cell: (row) => {
      if (row.unsupported) return '—';
      return formatMoney(row.tax?.[head] ?? 0);
    },
  };
}

const TAX_HEADS = ['igst', 'cgst', 'sgst', 'cess'] as const;

function outwardTaxColumn(head: Gstr3bTaxHead): TableColumn<Gstr3bOutwardRow> {
  const base = taxColumn<Gstr3bOutwardRow>(head);
  return {
    ...base,
    cell: (row) => {
      if (row.unsupported) return '—';
      if (row.code === 'e') return '';
      return formatMoney(row.tax?.[head] ?? 0);
    },
  };
}

const OUTWARD_COLUMNS: TableColumn<Gstr3bOutwardRow>[] = [
  {
    id: 'code',
    header: 'Code',
    kind: 'text',
    value: (row) => row.code,
    cell: (row) => `(${row.code})`,
  },
  {
    id: 'label',
    header: 'Nature of supplies',
    kind: 'text',
    value: (row) => row.label,
    cell: (row) => (
      <div className="flex flex-col">
        <span className="font-medium text-ink">{row.label}</span>
        {row.detail ? <span className="text-xs text-ink-muted">{row.detail}</span> : null}
      </div>
    ),
    emphasis: true,
  },
  {
    id: 'taxable',
    header: 'Taxable value',
    kind: 'money',
    value: (row) => row.taxable ?? 0,
    cell: (row) => (row.unsupported ? '—' : formatMoney(row.taxable ?? 0)),
  },
  ...TAX_HEADS.map(outwardTaxColumn),
];

const ITC_COLUMNS: TableColumn<Gstr3bItcRow>[] = [
  {
    id: 'detail',
    header: 'Details',
    kind: 'text',
    value: (row) => `${row.code} ${row.label}`,
    cell: (row) => `${row.code} ${row.label}`,
    emphasis: true,
  },
  ...TAX_HEADS.map(taxColumn<Gstr3bItcRow>),
];

const PAYMENT_COLUMNS: TableColumn<Gstr3bPaymentLine>[] = [
  {
    id: 'head',
    header: 'Tax head',
    kind: 'text',
    value: (row) => row.head,
    cell: (row) => HEAD_LABEL[row.head],
    text: (row) => HEAD_LABEL[row.head],
    emphasis: true,
  },
  { id: 'payable', header: 'Tax payable', kind: 'money', value: (row) => row.payable },
  { id: 'itc', header: 'Paid through ITC', kind: 'money', value: (row) => row.itc },
  { id: 'cash', header: 'Paid in cash', kind: 'money', value: (row) => row.cash, emphasis: true },
  { id: 'carried', header: 'ITC carried forward', kind: 'money', value: (row) => row.carried },
];

const OUTPUT_SOURCE_COLUMNS: TableColumn<Gstr3bOutputSource>[] = [
  { id: 'label', header: 'Supply', kind: 'text', value: (row) => row.label, emphasis: true },
  { id: 'gstr1Table', header: 'GSTR-1 table', kind: 'text', value: (row) => row.gstr1Table },
  { id: 'taxable', header: 'Taxable', kind: 'money', value: (row) => row.taxable },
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

const ITC_SOURCE_COLUMNS: TableColumn<Gstr3bItcSource>[] = [
  { id: 'date', header: 'Date', kind: 'date', value: (row) => row.date },
  {
    id: 'supplier',
    header: 'Supplier',
    kind: 'text',
    value: (row) => row.supplier,
    emphasis: true,
  },
  { id: 'gstin', header: 'Supplier GSTIN', kind: 'text', value: (row) => row.gstin },
  { id: 'invoiceNo', header: 'Invoice no', kind: 'text', value: (row) => row.invoiceNo },
  { id: 'taxable', header: 'Taxable', kind: 'money', value: (row) => row.taxable },
  { id: 'cgst', header: 'CGST', kind: 'money', value: (row) => row.cgst },
  { id: 'sgst', header: 'SGST', kind: 'money', value: (row) => row.sgst },
];

export function Gstr3bPanel({ selectedStation }: { selectedStation: Station | null }) {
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
  const reportQ = useGstr3bReport({ stationId, from: range.from, to: range.to });
  const runTask = useRunTask();
  const report = reportQ.data;
  const hasRows =
    !!report &&
    (report.kpis.outputGst > 0 ||
      report.kpis.netItc > 0 ||
      report.kpis.nonGstFuel > 0 ||
      report.outputSources.length > 0 ||
      report.itcSources.length > 0);
  const canExport = hasRows;

  const onCsv = () => {
    if (!report) return;
    runTask(
      exportCsv(GSTR3B_CSV_COLUMNS, gstr3bCsvRows(report), gstr3bFileName(report)),
      'Could not export GSTR-3B CSV.',
    );
  };
  const onPdf = () => {
    if (!report) return;
    runTask(generateGstr3bPdf(selectedStation, report, 'save'), 'Could not generate GSTR-3B PDF.');
  };
  const onPrint = () => {
    if (!report) return;
    runTask(generateGstr3bPdf(selectedStation, report, 'print'), 'Could not print GSTR-3B.');
  };

  const outputSourceTotals = report
    ? {
        taxable: report.gstr1.taxable,
        cgst: report.gstr1.tax.cgst,
        sgst: report.gstr1.tax.sgst,
        totalTax: report.kpis.outputGst,
      }
    : {};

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
            aria-label="Export GSTR-3B"
          />
        }
        note="Return period · inclusive. GST Product Sales, GST Income, fuel non-GST supplies and GST product Purchases. Outward GST equals GSTR-1; ITC is product-purchase GST, not yet reconciled with GSTR-2B. Figures are frozen on each sale / purchase."
      />
      <DataSection
        title="GSTR-3B"
        query={reportQ}
        placeholderHeight={260}
        flush
        shape="cards"
        isEmpty={!hasRows}
        empty={
          <div className="p-3">
            <EmptyState
              compact
              title="No GSTR-3B figures"
              description="No in-scope GST supplies, fuel sales or product-purchase ITC in this return period."
            />
          </div>
        }
      >
        {report && hasRows && (
          <div className="flex flex-col gap-4 p-3">
            <KpiStrip>
              <KpiTile label="Output GST" value={formatMoney(report.kpis.outputGst)} />
              <KpiTile label="Net ITC" value={formatMoney(report.kpis.netItc)} />
              <KpiTile label="Payable in cash" value={formatMoney(report.kpis.payableInCash)} />
              <KpiTile label="Non-GST (fuel)" value={formatMoney(report.kpis.nonGstFuel)} />
            </KpiStrip>

            <section className="flex flex-col gap-2">
              <SectionHeader title="3.1 — Outward and inward (reverse charge) supplies" />
              <Panel flush>
                <InteractiveTable
                  columns={OUTWARD_COLUMNS}
                  rows={report.outward}
                  rowKey={(row) => row.code}
                  title="Outward supplies"
                  bare
                  dense
                />
              </Panel>
            </section>

            <section className="flex flex-col gap-2">
              <SectionHeader title="4 — Eligible ITC" />
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <Panel flush>
                  <SectionHeader title="(A) ITC available" />
                  <InteractiveTable
                    columns={ITC_COLUMNS}
                    rows={report.itcAvailable}
                    rowKey={(row) => `${row.code}-${row.label}`}
                    title="ITC available"
                    bare
                    dense
                  />
                </Panel>
                <Panel flush>
                  <SectionHeader title="(B) ITC reversed" />
                  <InteractiveTable
                    columns={ITC_COLUMNS}
                    rows={report.itcReversed}
                    rowKey={(row) => `${row.code}-${row.label}`}
                    title="ITC reversed"
                    bare
                    dense
                  />
                </Panel>
              </div>
              <Panel flush>
                <InteractiveTable
                  columns={ITC_COLUMNS}
                  rows={[{ code: '(C)', label: 'Net ITC available (A − B)', tax: report.itcNet }]}
                  rowKey={(row) => row.code}
                  title="Net ITC"
                  bare
                  dense
                />
              </Panel>
            </section>

            <section className="flex flex-col gap-2">
              <SectionHeader title="6.1 — Payment of tax" />
              <Panel flush>
                <InteractiveTable
                  columns={PAYMENT_COLUMNS}
                  rows={report.payment}
                  rowKey={(row) => row.head}
                  totalRow={{
                    label: 'Total',
                    derive: false,
                    values: {
                      payable: report.paymentTotals.payable,
                      itc: report.paymentTotals.itc,
                      cash: report.paymentTotals.cash,
                      carried: report.paymentTotals.carried,
                    },
                  }}
                  title="Payment of tax"
                  bare
                  dense
                />
              </Panel>
            </section>

            <section className="flex flex-col gap-2">
              <SectionHeader title="Where the output tax comes from" />
              <Panel flush>
                <InteractiveTable
                  columns={OUTPUT_SOURCE_COLUMNS}
                  rows={report.outputSources}
                  rowKey={(row) => `${row.label}-${row.gstr1Table}`}
                  totalRow={{ label: '= 3.1(a)', derive: false, values: outputSourceTotals }}
                  title="Output source breakdown"
                  bare
                  dense
                />
              </Panel>
            </section>

            <section className="flex flex-col gap-2">
              <SectionHeader title="Where the ITC comes from — product Purchases" />
              <Panel flush>
                <InteractiveTable
                  columns={ITC_SOURCE_COLUMNS}
                  rows={report.itcSources}
                  rowKey={(row) => `${row.invoiceNo}-${row.date}-${row.supplier}`}
                  title="ITC source purchases"
                  bare
                  dense
                />
              </Panel>
            </section>

            {!report.reconciliation.gstr1Agrees || !report.reconciliation.outputSourcesAgree ? (
              <p className="m-0 text-[13px] text-danger-fg" role="alert">
                GSTR-1 reconciliation check differs; review in-scope supplies before filing.
              </p>
            ) : null}
          </div>
        )}
      </DataSection>
    </div>
  );
}
