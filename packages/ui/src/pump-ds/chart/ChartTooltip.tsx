import React from 'react';
import { Tooltip as RechartsTooltip } from 'recharts';

export type ChartTooltipProps = React.ComponentProps<typeof RechartsTooltip>;

export function ChartTooltip(props: ChartTooltipProps) {
  return (
    <RechartsTooltip
      cursor={{ stroke: 'var(--color-border-strong)', strokeDasharray: '3 3' }}
      {...props}
    />
  );
}

export function ChartTooltipContent({
  active,
  payload,
  label,
  format,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ name?: string; value?: number | string; color?: string }>;
  label?: string | number;
  format?: (value: number) => string;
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
            <span
              className={
                item.color?.includes('danger')
                  ? 'h-2 w-2 rounded-chip bg-danger-fg'
                  : item.color?.includes('success')
                    ? 'h-2 w-2 rounded-chip bg-success-fg'
                    : item.color?.includes('info')
                      ? 'h-2 w-2 rounded-chip bg-info-fg'
                      : item.color?.includes('warning')
                        ? 'h-2 w-2 rounded-chip bg-warning-fg'
                        : item.color?.includes('--color-ink-faint')
                          ? 'h-2 w-2 rounded-chip bg-ink-faint'
                          : item.color?.includes('--color-border-strong')
                            ? 'h-2 w-2 rounded-chip bg-border-strong'
                            : item.color?.includes('ink')
                              ? 'h-2 w-2 rounded-chip bg-ink-default'
                              : 'h-2 w-2 rounded-chip bg-brand'
              }
            />
            {item.name}
          </span>
          <span className="font-mono tabular-nums text-ink-strong">
            {typeof item.value === 'number' && format ? format(item.value) : String(item.value)}
          </span>
        </div>
      ))}
    </div>
  );
}
