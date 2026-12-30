import React, { forwardRef, type ButtonHTMLAttributes } from 'react';
import { Icon } from '../icon/index.js';
import { cn } from '../lib/cn.js';

export interface ToggleChipProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'aria-pressed'
> {
  /** Whether the chip is currently selected. */
  pressed: boolean;
}

/**
 * Multi-select toggle chip primitive for pump-ds. Carries all interactive states
 * (default, hover, focus-visible, pressed, disabled) through design tokens.
 */
export const ToggleChip = forwardRef<HTMLButtonElement, ToggleChipProps>(function ToggleChip(
  { pressed, disabled, className, children, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      className={cn(
        'inline-flex cursor-pointer items-center gap-1 rounded-chip border px-2.5 py-1 text-[12px] transition-colors',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
        'disabled:cursor-not-allowed disabled:opacity-50',
        pressed
          ? 'border-brand bg-brand/10 font-medium text-ink active:bg-brand/15'
          : 'border-border-soft bg-surface text-ink-muted hover:bg-surface-alt hover:text-ink active:bg-surface-alt',
        className,
      )}
      {...rest}
    >
      {pressed && <Icon name="check" size="xs" className="text-brand" aria-hidden="true" />}
      {children}
    </button>
  );
});
