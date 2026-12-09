import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, DataSection, EmptyState, Panel } from '../../pump-ds/index.js';
import type { DebtorsAgeingReport } from '@pump/shared';
import { CloudShiftService } from '../../services/cloud.js';

const service = new CloudShiftService();

export const PartyAgeingPanel: React.FC<{ station: { id: string } }> = ({ station }) => {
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
  const query = useQuery<DebtorsAgeingReport>({
    queryKey: ['debtors-ageing', station.id, asOf, bucket, overLimit],
    queryFn: () => service.getDebtorsAgeing(filters),
    staleTime: 15_000,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const rows = query.data?.rows ?? [];

  return (
    <Panel title="Sundry debtors with ageing">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-[12px] text-ink-muted">
          As of
          <input
            className="rounded-input border border-border-soft px-3 py-2 text-[13px]"
            type="date"
            value={asOf}
            onChange={(e) => setAsOf(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-ink-muted">
          Ageing bucket
          <select
            className="rounded-input border border-border-soft px-3 py-2 text-[13px]"
            value={bucket}
            onChange={(e) => setBucket(e.target.value)}
          >
            <option value="">All buckets</option>
            <option value="0-30">0–30</option>
            <option value="31-60">31–60</option>
            <option value="61-90">61–90</option>
            <option value="90+">90+</option>
          </select>
        </label>
        <label className="mb-1 flex items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={overLimit}
            onChange={(e) => setOverLimit(e.target.checked)}
          />{' '}
          Over limit
        </label>
        <Button variant="secondary" disabled={!query.data}>
          Excel (CSV)
        </Button>
      </div>
      {query.isLoading ? (
        <div className="p-6 text-sm text-ink-muted">Loading…</div>
      ) : query.isError ? (
        <div className="p-6 text-sm text-danger-fg">Could not load report.</div>
      ) : rows.length === 0 ? (
        <EmptyState title="No balances" description="No open debtor balances were found." />
      ) : (
        <DataSection title="Debtor balances" placeholderHeight={260}>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-border-soft text-left text-ink-muted">
                  <th className="p-2">Customer</th>
                  <th className="p-2 text-right">0–30</th>
                  <th className="p-2 text-right">31–60</th>
                  <th className="p-2 text-right">61–90</th>
                  <th className="p-2 text-right">90+</th>
                  <th className="p-2 text-right">Total</th>
                  <th className="p-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.customerId} className="border-b border-border-soft">
                    <td className="p-2 font-medium">{r.customerName}</td>
                    <td className="p-2 text-right font-mono">{r.ageing.d0_30}</td>
                    <td className="p-2 text-right font-mono">{r.ageing.d31_60}</td>
                    <td className="p-2 text-right font-mono">{r.ageing.d61_90}</td>
                    <td className="p-2 text-right font-mono">{r.ageing.d90_plus}</td>
                    <td className="p-2 text-right font-mono font-semibold">{r.balance}</td>
                    <td className="p-2">
                      {r.overLimit ? 'Over limit' : r.overdue ? 'Overdue' : ''}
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
