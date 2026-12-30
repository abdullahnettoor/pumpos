import React, { useState } from 'react';
import { Button, Chip, Icon, StatusChip } from '../../../pump-ds/index.js';
import { cn } from '../../../pump-ds/lib/cn.js';
import type { LinkablePurchase } from '@pump/shared';
import { formatDate, formatDensity, formatQuantity } from '../../../utils/format.js';
import { countOf } from '../../../utils/ledgerWindow.js';

const PurchaseCard: React.FC<{
  purchase: LinkablePurchase;
  selected: boolean;
  onSelect: (purchaseId: string) => void;
}> = ({ purchase: p, selected: on, onSelect }) => (
  // A toggle card (pick / clear), not an action: stays a native pressed button.
  <button
    type="button"
    aria-pressed={on}
    onClick={() => onSelect(on ? '' : p.purchaseId)}
    className={cn(
      'cursor-pointer rounded-input border px-2.5 py-2 text-left text-[12px] text-ink',
      'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
      on ? 'border-brand bg-brand/10' : 'border-border-soft bg-surface hover:bg-surface-alt',
    )}
  >
    <div className="flex justify-between gap-2">
      <span className="inline-flex items-center gap-1 font-semibold">
        {on && <Icon name="check" size="xs" className="text-brand" aria-hidden="true" />}
        {p.invoiceNumber || p.documentNumber}
      </span>
      <span className="font-mono font-medium tabular-nums">
        {formatQuantity(p.invoiceQty, 'L')}
      </span>
    </div>
    <div className="flex justify-between gap-2 text-ink-muted">
      <span>
        {p.supplierName ?? '—'} · {formatDate(p.entryDate)}
      </span>
      <span className="font-mono tabular-nums">
        {p.invoiceDensity != null ? `${formatDensity(p.invoiceDensity)} kg/m³` : 'no density'}
      </span>
    </div>
    {(p.awaitingDecantation || p.linkedDecantationCount > 0) && (
      <div className="mt-1 flex gap-1">
        {p.awaitingDecantation && <StatusChip status="awaiting-decantation" size="md" />}
        {p.linkedDecantationCount > 0 && (
          <Chip tone="neutral" size="md" variant="soft">
            Linked to {p.linkedDecantationCount}
          </Chip>
        )}
      </div>
    )}
  </button>
);

/**
 * Fuel Purchase cards of one product. One invoice per product per tanker visit:
 * picking another replaces the pick; picking the picked one clears it.
 *
 * Shows awaiting invoices (plus any currently selected invoice) by default;
 * already-linked invoices stay collapsed behind a toggle for split deliveries.
 */
export const PurchaseCards: React.FC<{
  purchases: LinkablePurchase[];
  selectedId: string;
  onSelect: (purchaseId: string) => void;
  loading?: boolean;
}> = ({ purchases, selectedId, onSelect, loading }) => {
  const [showLinked, setShowLinked] = useState(false);

  if (loading) return <div className="text-[12px] text-ink-muted">Loading purchases…</div>;
  if (purchases.length === 0)
    return (
      <div className="text-[12px] text-ink-muted">
        No Fuel Purchase recorded for this product yet. You can link it later.
      </div>
    );

  const primary = purchases.filter((p) => p.awaitingDecantation || p.purchaseId === selectedId);
  const alreadyLinked = purchases.filter(
    (p) => !p.awaitingDecantation && p.purchaseId !== selectedId,
  );

  return (
    <div className="flex flex-col gap-1.5">
      {primary.length > 0 ? (
        <div className="grid grid-cols-2 gap-1.5">
          {primary.map((p) => (
            <PurchaseCard
              key={p.purchaseId}
              purchase={p}
              selected={p.purchaseId === selectedId}
              onSelect={onSelect}
            />
          ))}
        </div>
      ) : (
        <div className="text-[12px] text-ink-muted">
          No Fuel Purchase awaiting decantation for this product.
        </div>
      )}
      {alreadyLinked.length > 0 && (
        <div className="flex flex-col items-start gap-1.5">
          <Button type="button" variant="ghost" size="xs" onClick={() => setShowLinked((v) => !v)}>
            {showLinked
              ? 'Hide already-linked invoices'
              : `Show ${countOf(alreadyLinked.length, 'already-linked invoice', 'already-linked invoices')}`}
          </Button>
          {showLinked && (
            <div className="grid w-full grid-cols-2 gap-1.5">
              {alreadyLinked.map((p) => (
                <PurchaseCard
                  key={p.purchaseId}
                  purchase={p}
                  selected={p.purchaseId === selectedId}
                  onSelect={onSelect}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
