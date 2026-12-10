import React, { useMemo, useState } from 'react';
import type { TableColumn } from '../../pump-ds/index.js';
import {
  ControlBar,
  DataSection,
  DatePickerButton,
  ExportMenu,
  Input,
  InteractiveTable,
  Panel,
  SectionHeader,
  Select,
  StatusChip,
} from '../../pump-ds/index.js';
import type { DebtorAgeingRow, DebtorAgeingBill } from '@pump/shared';
import { exportCsv, type CsvColumn } from '../../services/exportCsv.js';
import type { PdfOutput } from '../../services/exportPdf.js';
import { generateDebtorsAgeingPdf } from '../../services/reports/debtorsAgeingPdf.js';
import { useRunTask } from '../../utils/runTask.js';

import { useDebtorsAgeingReport } from '../../query/hooks.js';

const SUMMARY_COLUMNS: TableColumn<DebtorAgeingRow>[] = [
  {
    id: 'customer',
    header: 'Customer',
    kind: 'text',
    emphasis: true,
    value: (r) => r.customerName,
    cell: (r) => r.customerName,
  },
  { id: 'd0', header: '0–30', kind: 'money', value: (r) => r.ageing.d0_30 },
  { id: 'd31', header: '31–60', kind: 'money', value: (r) => r.ageing.d31_60 },
  { id: 'd61', header: '61–90', kind: 'money', value: (r) => r.ageing.d61_90 },
  { id: 'd90', header: '90+', kind: 'money', value: (r) => r.ageing.d90_plus },
  { id: 'balance', header: 'Balance', kind: 'money', emphasis: true, value: (r) => r.balance },
  {
    id: 'status',
    header: 'Status',
    kind: 'text',
    value: (r) => (r.overLimit ? 'over-limit' : r.overdue ? 'overdue' : 'settled'),
    cell: (r) =>
      r.overLimit ? (
        <StatusChip status="over-limit" />
      ) : r.overdue ? (
        <StatusChip status="overdue" />
      ) : (
        <StatusChip status="settled" />
      ),
  },
];

const BILL_COLUMNS: TableColumn<DebtorAgeingBill & { customerName: string }>[] = [
  {
    id: 'customer',
    header: 'Customer',
    kind: 'text',
    emphasis: true,
    value: (b) => b.customerName,
    cell: (b) => b.customerName,
  },
  {
    id: 'date',
    header: 'Sale date',
    kind: 'text',
    value: (b) => b.billDate,
    cell: (b) => b.billDate,
  },
  {
    id: 'reference',
    header: 'Reference',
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
    kind: 'text',
    value: (b) => b.overdueDays,
    cell: (b) => (b.overdueDays ? `${b.overdueDays} d` : '—'),
  },
  { id: 'balance', header: 'Balance', kind: 'money', emphasis: true, value: (b) => b.openAmount },
  { id: 'bucket', header: 'Bucket', kind: 'text', value: (b) => b.bucket, cell: (b) => b.bucket },
];

const CSV_COLUMNS: CsvColumn<DebtorAgeingRow>[] = [
  { header: 'Customer', value: (r) => r.customerName },
  { header: 'Type', value: (r) => r.customerType },
  { header: 'Credit limit', value: (r) => r.creditLimit },
  { header: '0–30', value: (r) => r.ageing.d0_30 },
  { header: '31–60', value: (r) => r.ageing.d31_60 },
  { header: '61–90', value: (r) => r.ageing.d61_90 },
  { header: '90+', value: (r) => r.ageing.d90_plus },
  { header: 'Balance', value: (r) => r.balance },
  { header: 'Over limit', value: (r) => (r.overLimit ? 'Yes' : 'No') },
  { header: 'Overdue', value: (r) => (r.overdue ? 'Yes' : 'No') },
];

export const DebtorsAgeingPanel: React.FC<{
  station: { id: string; name?: string; settings?: unknown };
}> = ({ station }) => {
  const runTask = useRunTask();
  const [asOf, setAsOf] = useState('');
  const [customer, setCustomer] = useState('');
  const [customerType, setCustomerType] = useState('');
  const [bucket, setBucket] = useState('');
  const [overLimit, setOverLimit] = useState(false);
  const filters = useMemo(
    () => ({
      stationId: station.id,
      asOf: asOf || undefined,
      customerType: customerType || undefined,
      bucket: bucket || undefined,
      overLimit,
    }),
    [station.id, asOf, customerType, bucket, overLimit],
  );
  const reportQ = useDebtorsAgeingReport(filters);
  const report = reportQ.data;
  const rows = useMemo(
    () =>
      (report?.rows ?? []).filter(
        (r) =>
          !customer.trim() || r.customerName.toLowerCase().includes(customer.trim().toLowerCase()),
      ),
    [report, customer],
  );
  const billRows = useMemo(
    () =>
      rows.flatMap((row) => row.bills.map((bill) => ({ ...bill, customerName: row.customerName }))),
    [rows],
  );

  const onCsv = () => {
    if (report) void exportCsv(CSV_COLUMNS, rows, `Sundry_Debtors_Ageing_${report.asOf}`);
  };
  const onPdf = (output: PdfOutput) => {
    if (!report) return;
    runTask(
      generateDebtorsAgeingPdf(
        station,
        report,
        {
          customer: customer || 'All customers',
          customerType: customerType || 'All types',
          bucket: bucket || 'All buckets',
          overLimitOnly: overLimit ? 'Yes' : 'No',
        },
        output,
      ),
      output === 'print'
        ? 'Could not print the debtors ageing report.'
        : 'Could not export the debtors ageing report.',
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <ControlBar
        filters={
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-[12px] text-ink-muted">
              As of
              <DatePickerButton
                value={asOf}
                onChange={setAsOf}
                aria-label="Debtors ageing as of date"
              />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-ink-muted">
              Customer
              <Input
                value={customer}
                onChange={(e) => setCustomer(e.target.value)}
                placeholder="Search customer"
              />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-ink-muted">
              Type
              <Select value={customerType} onChange={(e) => setCustomerType(e.target.value)}>
                <option value="">All types</option>
                <option value="Regular">Regular</option>
                <option value="Credit">Credit</option>
                <option value="Fleet">Fleet</option>
              </Select>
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
            <label className="mb-1 flex items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={overLimit}
                onChange={(e) => setOverLimit(e.target.checked)}
              />
              Over limit only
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
      <DataSection
        title="Sundry debtors with ageing"
        query={reportQ}
        placeholderHeight={240}
        shape="bare"
      >
        <div className="flex flex-col gap-4">
          <section className="flex flex-col gap-2">
            <SectionHeader title="Debtor balances" />
            <Panel flush>
              <InteractiveTable
                columns={SUMMARY_COLUMNS}
                rows={rows}
                rowKey={(r) => r.customerId}
                bare
                dense
                emptyMessage="No open debtor balances were found."
              />
            </Panel>
          </section>
          <section className="flex flex-col gap-2">
            <SectionHeader title="Falls due" />
            <Panel flush>
              <InteractiveTable
                columns={[
                  { id: 'window', header: 'Falls due', kind: 'text', value: (w) => w.label },
                  {
                    id: 'bills',
                    header: 'Bills',
                    kind: 'text',
                    value: (w) => String(w.bills),
                    cell: (w) => String(w.bills),
                  },
                  {
                    id: 'amount',
                    header: 'Amount',
                    kind: 'money',
                    emphasis: true,
                    value: (w) => w.amount,
                  },
                ]}
                rows={report?.due ?? []}
                rowKey={(w) => w.label}
                bare
                dense
              />
            </Panel>
          </section>
          <section className="flex flex-col gap-2">
            <SectionHeader title="Bill-wise detail" />
            <Panel flush>
              <InteractiveTable
                columns={BILL_COLUMNS}
                rows={billRows}
                rowKey={(b) => `${b.customerName}:${b.billId}`}
                bare
                dense
                emptyMessage="No open bills."
              />
            </Panel>
          </section>
        </div>
      </DataSection>
    </div>
  );
};
