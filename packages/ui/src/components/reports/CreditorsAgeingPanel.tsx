import React, { useMemo, useState } from 'react';
import type { TableColumn } from '../../pump-ds/index.js';
import {
  ControlBar,
  DataSection,
  ExportMenu,
  Input,
  Panel,
  Select,
  StatementTable,
} from '../../pump-ds/index.js';
import type {
  CreditorAgeingRow,
  CreditorAgeingBill,
  CreditorMovement,
  PartyAgeingDueWindow,
} from '@pump/shared';
import { exportCsv, type CsvColumn } from '../../services/exportCsv.js';
import { useCreditorsAgeingReport } from '../../query/hooks.js';
import type { PdfOutput } from '../../services/exportPdf.js';
import { generateCreditorsAgeingPdf } from '../../services/reports/creditorsAgeingPdf.js';
import { useRunTask } from '../../utils/runTask.js';

const SUMMARY_COLUMNS: TableColumn<CreditorAgeingRow>[] = [
  {
    id: 'supplier',
    header: 'Supplier',
    kind: 'text',
    emphasis: true,
    value: (r) => r.supplierName,
    cell: (r) => r.supplierName,
  },
  { id: 'd0', header: '0–30', kind: 'money', value: (r) => r.ageing.d0_30 },
  { id: 'd31', header: '31–60', kind: 'money', value: (r) => r.ageing.d31_60 },
  { id: 'd61', header: '61–90', kind: 'money', value: (r) => r.ageing.d61_90 },
  { id: 'd90', header: '90+', kind: 'money', value: (r) => r.ageing.d90_plus },
  { id: 'balance', header: 'Payable', kind: 'money', emphasis: true, value: (r) => r.balance },
  { id: 'advance', header: 'Advance', kind: 'money', value: (r) => r.advance },
  {
    id: 'status',
    header: 'Status',
    kind: 'text',
    value: (r) => (r.overdue ? 'Overdue' : r.advance > 0 ? 'Adv' : 'OK'),
    cell: (r) => (r.overdue ? 'Overdue' : r.advance > 0 ? 'Adv' : 'OK'),
  },
];

const BILL_COLUMNS: TableColumn<CreditorAgeingBill & { supplierName: string }>[] = [
  {
    id: 'supplier',
    header: 'Supplier',
    kind: 'text',
    emphasis: true,
    value: (b) => b.supplierName,
    cell: (b) => b.supplierName,
  },
  {
    id: 'date',
    header: 'Bill date',
    kind: 'text',
    value: (b) => b.billDate,
    cell: (b) => b.billDate,
  },
  {
    id: 'reference',
    header: 'Bill no.',
    kind: 'text',
    value: (b) => b.reference ?? '—',
    cell: (b) => b.reference ?? '—',
  },
  {
    id: 'due',
    header: 'Due date',
    kind: 'text',
    value: (b) => b.dueDate ?? '—',
    cell: (b) => b.dueDate ?? '—',
  },
  {
    id: 'overdue',
    header: 'Overdue',
    kind: 'qty',
    value: (b) => b.overdueDays,
    cell: (b) => (b.overdueDays ? `${b.overdueDays} d` : '—'),
  },
  { id: 'balance', header: 'Balance', kind: 'money', emphasis: true, value: (b) => b.openAmount },
  { id: 'bucket', header: 'Bucket', kind: 'text', value: (b) => b.bucket, cell: (b) => b.bucket },
];

const CSV_COLUMNS: CsvColumn<CreditorAgeingRow>[] = [
  { header: 'Supplier', value: (r) => r.supplierName },
  { header: '0–30', value: (r) => r.ageing.d0_30 },
  { header: '31–60', value: (r) => r.ageing.d31_60 },
  { header: '61–90', value: (r) => r.ageing.d61_90 },
  { header: '90+', value: (r) => r.ageing.d90_plus },
  { header: 'Payable', value: (r) => r.balance },
  { header: 'Advance', value: (r) => r.advance },
  { header: 'Overdue', value: (r) => (r.overdue ? 'Yes' : 'No') },
];

export const CreditorsAgeingPanel: React.FC<{
  station: { id: string; name?: string; settings?: unknown };
}> = ({ station }) => {
  const runTask = useRunTask();
  const [asOf, setAsOf] = useState('');
  const [supplier, setSupplier] = useState('');
  const [bucket, setBucket] = useState('');
  const filters = useMemo(
    () => ({ stationId: station.id, asOf: asOf || undefined, bucket: bucket || undefined }),
    [station.id, asOf, bucket],
  );
  const reportQ = useCreditorsAgeingReport(filters);
  const report = reportQ.data;
  const rows = useMemo(
    () =>
      (report?.rows ?? []).filter(
        (r) =>
          !supplier.trim() || r.supplierName.toLowerCase().includes(supplier.trim().toLowerCase()),
      ),
    [report, supplier],
  );
  const billRows = useMemo(
    () =>
      rows.flatMap((row) => row.bills.map((bill) => ({ ...bill, supplierName: row.supplierName }))),
    [rows],
  );
  const movementRows: CreditorMovement[] = report?.movement ?? [];
  const dueRows: PartyAgeingDueWindow[] = report?.due ?? [];

  const onCsv = () => {
    if (report) void exportCsv(CSV_COLUMNS, rows, `Sundry_Creditors_Ageing_${report.asOf}`);
  };
  const onPdf = (output: PdfOutput) => {
    if (!report) return;
    runTask(
      generateCreditorsAgeingPdf(
        station,
        report,
        { supplier: supplier || 'All suppliers', bucket: bucket || 'All buckets' },
        output,
      ),
      output === 'print'
        ? 'Could not print the creditors ageing report.'
        : 'Could not export the creditors ageing report.',
    );
  };

  return (
    <Panel title="Sundry creditors with ageing">
      <ControlBar
        filters={
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-[12px] text-ink-muted">
              As of
              <Input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-ink-muted">
              Supplier
              <Input
                value={supplier}
                onChange={(e) => setSupplier(e.target.value)}
                placeholder="Search supplier"
              />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-ink-muted">
              Ageing bucket
              <Select value={bucket} onChange={(e) => setBucket(e.target.value)}>
                <option value="">All buckets</option>
                <option value="0-30">0–30</option>
                <option value="31-60">31–60</option>
                <option value="61-90">61–90</option>
                <option value="90+">90+</option>
              </Select>
            </label>
          </div>
        }
        exportMenu={
          <ExportMenu
            onPdf={() => onPdf('save')}
            onCsv={onCsv}
            onPrint={() => onPdf('print')}
            disabled={!report?.rows.length}
          />
        }
      />
      <DataSection title="Creditor balances" query={reportQ} shape="cards" placeholderHeight={90}>
        <StatementTable
          label="Creditor ageing summary"
          columns={SUMMARY_COLUMNS}
          rows={rows}
          rowKey={(r) => r.supplierId}
          emptyMessage="No open creditor balances or advances were found."
        />
      </DataSection>
      <DataSection title="Falls due" query={reportQ} placeholderHeight={120}>
        <StatementTable
          label="Falls due"
          columns={[
            { id: 'window', header: 'Falls due', kind: 'text', value: (w) => w.label },
            { id: 'bills', header: 'Bills', kind: 'qty', value: (w) => w.bills },
            {
              id: 'amount',
              header: 'Amount',
              kind: 'money',
              emphasis: true,
              value: (w) => w.amount,
            },
          ]}
          rows={dueRows}
          rowKey={(w) => w.label}
        />
      </DataSection>
      <DataSection title="Movement" query={reportQ} placeholderHeight={120}>
        <StatementTable
          label="Creditor movement"
          columns={[
            {
              id: 'supplier',
              header: 'Supplier',
              kind: 'text',
              emphasis: true,
              value: (m) => m.supplier,
            },
            { id: 'opening', header: 'Opening', kind: 'money', value: (m) => m.opening },
            { id: 'purchases', header: 'Purchases', kind: 'money', value: (m) => m.purchases },
            { id: 'payments', header: 'Payments', kind: 'money', value: (m) => m.payments },
            {
              id: 'closing',
              header: 'Closing',
              kind: 'money',
              emphasis: true,
              value: (m) => m.closing,
            },
          ]}
          rows={movementRows}
          rowKey={(m) => m.supplier}
        />
      </DataSection>
      <DataSection title="Bill-wise detail" query={reportQ} placeholderHeight={160}>
        <StatementTable
          label="Open creditor bills"
          columns={BILL_COLUMNS}
          rows={billRows}
          rowKey={(b) => `${b.supplierName}:${b.billId}`}
          emptyMessage="No open bills."
        />
      </DataSection>
    </Panel>
  );
};
