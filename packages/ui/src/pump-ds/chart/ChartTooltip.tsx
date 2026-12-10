import React from 'react';
import { Tooltip as RechartsTooltip } from 'recharts';

export type ChartTooltipProps = React.ComponentProps<typeof RechartsTooltip>;

export function ChartTooltip(props: ChartTooltipProps) {
  return <RechartsTooltip {...props} />;
}

export function ChartTooltipContent({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ name?: string; value?: number | string; color?: string }>;
  label?: string | number;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-tooltip border border-border-soft bg-surface px-3 py-2 shadow-(--shadow-tooltip)">
      {label !== undefined && label !== '' ? (
        <div className="mb-1 text-[12px] font-medium text-ink-muted">{String(label)}</div>
      ) : null}
      {payload.map((item, index) => (
        <div
          key={`${item.name ?? 'value'}-${index}`}
          className="flex items-center justify-between gap-4 text-[12px]"
        >
          <span className="flex items-center gap-1.5 text-ink-muted">
            <span className="h-2 w-2 rounded-chip bg-ink-faint" />
            {item.name}
          </span>
          <span className="font-mono tabular-nums text-ink-strong">{String(item.value)}</span>
        </div>
      ))}
    </div>
  );
}
