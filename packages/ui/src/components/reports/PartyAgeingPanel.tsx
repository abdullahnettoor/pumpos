import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, DataSection, EmptyState, Panel } from '../../pump-ds/index.js';
import type { CreditorsAgeingReport } from '@pump/shared';
import { CloudShiftService } from '../../services/cloud.js';

const service = new CloudShiftService();

export const PartyAgeingPanel: React.FC<{ station: { id: string } }> = ({ station }) => {
  const [asOf, setAsOf] = useState('');
  const [bucket, setBucket] = useState('');
  const filters = useMemo(
    () => ({ stationId: station.id, asOf: asOf || undefined, bucket: bucket || undefined }),
    [station.id, asOf, bucket],
  );
  const query = useQuery<CreditorsAgeingReport>({
    queryKey: ['creditors-ageing', station.id, asOf, bucket],
    queryFn: () => service.getCreditorsAgeing(filters),
    staleTime: 15_000,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const rows = query.data?.rows ?? [];

  return (
    <Panel title="Sundry creditors with ageing">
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
        <Button variant="secondary" disabled={!query.data}>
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
          description="No open creditor balances or advances were found."
        />
      ) : (
        <DataSection title="Creditor balances" placeholderHeight={260}>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-border-soft text-left text-ink-muted">
                  <th className="p-2">Supplier</th>
                  <th className="p-2 text-right">0–30</th>
                  <th className="p-2 text-right">31–60</th>
                  <th className="p-2 text-right">61–90</th>
                  <th className="p-2 text-right">90+</th>
                  <th className="p-2 text-right">Payable</th>
                  <th className="p-2 text-right">Advance</th>
                  <th className="p-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.supplierId} className="border-b border-border-soft">
                    <td className="p-2 font-medium">{r.supplierName}</td>
                    <td className="p-2 text-right font-mono">{r.ageing.d0_30}</td>
                    <td className="p-2 text-right font-mono">{r.ageing.d31_60}</td>
                    <td className="p-2 text-right font-mono">{r.ageing.d61_90}</td>
                    <td className="p-2 text-right font-mono">{r.ageing.d90_plus}</td>
                    <td className="p-2 text-right font-mono font-semibold">{r.balance}</td>
                    <td className="p-2 text-right font-mono">{r.advance}</td>
                    <td className="p-2">{r.overdue ? 'Overdue' : r.advance > 0 ? 'Adv' : ''}</td>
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
