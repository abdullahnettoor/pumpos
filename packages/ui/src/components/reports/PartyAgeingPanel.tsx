import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, DataSection, EmptyState, Panel } from '../../pump-ds/index.js';
import type { DebtorsAgeingReport, CreditorsAgeingReport } from '@pump/shared';
import { CloudShiftService } from '../../services/cloud.js';

const service = new CloudShiftService();

export const PartyAgeingPanel: React.FC<{ kind: 'debtors' | 'creditors'; station: any }> = ({
  kind,
  station,
}) => {
  const [asOf, setAsOf] = useState('');
  const [bucket, setBucket] = useState('');
  const [overLimit, setOverLimit] = useState(false);
  const filters = useMemo(
    () => ({
      stationId: station.id,
      asOf: asOf || undefined,
      bucket: bucket || undefined,
      overLimit,
    }),
    [station.id, asOf, bucket, overLimit],
  );
  const query = useQuery<DebtorsAgeingReport | CreditorsAgeingReport>({
    queryKey: ['party-ageing', kind, station.id, asOf, bucket, overLimit],
    queryFn: () =>
      kind === 'debtors' ? service.getDebtorsAgeing(filters) : service.getCreditorsAgeing(filters),
    staleTime: 15_000,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });

  const title = kind === 'debtors' ? 'Sundry debtors with ageing' : 'Sundry creditors with ageing';
  const rows =
    kind === 'debtors'
      ? ((query.data as DebtorsAgeingReport | undefined)?.rows ?? [])
      : ((query.data as CreditorsAgeingReport | undefined)?.rows ?? []);

  const exportCsv = () => {
    const report = query.data;
    if (!report) return;
    const header =
      kind === 'debtors'
        ? ['Party', '0-30', '31-60', '61-90', '90+', 'Total', 'Over limit', 'Overdue']
        : ['Party', '0-30', '31-60', '61-90', '90+', 'Total', 'Advance', 'Overdue'];
    const body =
      kind === 'debtors'
        ? (report as DebtorsAgeingReport).rows.map((r) => [
            r.customerName,
            r.ageing.d0_30,
            r.ageing.d31_60,
            r.ageing.d61_90,
            r.ageing.d90_plus,
            r.balance,
            r.overLimit ? 'Yes' : 'No',
            r.overdue ? 'Yes' : 'No',
          ])
        : (report as CreditorsAgeingReport).rows.map((r) => [
            r.supplierName,
            r.ageing.d0_30,
            r.ageing.d31_60,
            r.ageing.d61_90,
            r.ageing.d90_plus,
            r.balance,
            r.advance,
            r.overdue ? 'Yes' : 'No',
          ]);
    const csv =
      '\uFEFF' +
      [header, ...body]
        .map((line) => line.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(','))
        .join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${kind}-ageing-${report.asOf}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Panel title={title}>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-[12px] text-ink-muted">
          As of
          <input
            className="rounded-input border border-border-soft px-3 py-2 text-[13px]"
            type="date"
            value={asOf}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setAsOf(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-ink-muted">
          Ageing bucket
          <select
            className="rounded-input border border-border-soft px-3 py-2 text-[13px]"
            value={bucket}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setBucket(e.target.value)}
          >
            <option value="">All buckets</option>
            <option value="0-30">0–30</option>
            <option value="31-60">31–60</option>
            <option value="61-90">61–90</option>
            <option value="90+">90+</option>
          </select>
        </label>
        {kind === 'debtors' && (
          <label className="mb-1 flex items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              checked={overLimit}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setOverLimit(e.target.checked)}
            />{' '}
            Over limit
          </label>
        )}
        <Button variant="secondary" onClick={exportCsv} disabled={!query.data}>
          Excel (CSV)
        </Button>
      </div>
      {query.isLoading ? (
        <div className="p-6 text-sm text-ink-muted">Loading…</div>
      ) : query.isError ? (
        <div className="p-6 text-sm text-danger-fg">Could not load report.</div>
      ) : rows.length === 0 ? (
        <EmptyState
          title="No balances"
          description="No open party balances were found for this filter."
        />
      ) : (
        <DataSection title="Party balances" placeholderHeight={260}>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-border-soft text-left text-ink-muted">
                  <th className="p-2">Party</th>
                  <th className="p-2 text-right">0–30</th>
                  <th className="p-2 text-right">31–60</th>
                  <th className="p-2 text-right">61–90</th>
                  <th className="p-2 text-right">90+</th>
                  <th className="p-2 text-right">Total</th>
                  <th className="p-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r: any) => (
                  <tr key={r.customerId ?? r.supplierId} className="border-b border-border-soft">
                    <td className="p-2 font-medium">{r.customerName ?? r.supplierName}</td>
                    <td className="p-2 text-right font-mono">{r.ageing.d0_30}</td>
                    <td className="p-2 text-right font-mono">{r.ageing.d31_60}</td>
                    <td className="p-2 text-right font-mono">{r.ageing.d61_90}</td>
                    <td className="p-2 text-right font-mono">{r.ageing.d90_plus}</td>
                    <td className="p-2 text-right font-semibold">{r.balance}</td>
                    <td className="p-2">
                      {kind === 'debtors'
                        ? r.overLimit
                          ? 'Over limit'
                          : r.overdue
                            ? 'Overdue'
                            : ''
                        : r.overdue
                          ? 'Overdue'
                          : r.advance > 0
                            ? 'Adv'
                            : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataSection>
      )}
    </Panel>
  );
};
