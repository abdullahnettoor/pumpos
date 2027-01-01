import React, { forwardRef, useRef, type FocusEvent, type KeyboardEvent } from 'react';
import { cn } from '../lib/cn.js';
import { Icon } from '../icon/Icon.js';
import type { InputSize } from '../input/Input.js';
import { formatTime12To24, parseTime24To12, type TimePeriod } from './time.js';

const HOURS_12 = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

export interface TimeInputProps {
  /** Canonical 24-hour time value (`HH:MM`), or `''` when unset. */
  value: string;
  /** Emits a canonical 24-hour time string (`HH:MM`), or `''` when cleared via `clearable`. */
  onChange: (value: string) => void;
  /** Fires when focus leaves the entire control (hour, minute, AM/PM, or clear button). */
  onBlur?: (event: FocusEvent<HTMLDivElement>) => void;
  /** Applied to the hour selector so `<Field htmlFor>` binds cleanly. */
  id?: string;
  /** Optional form field name emitted via a hidden input. */
  name?: string;
  disabled?: boolean;
  invalid?: boolean;
  required?: boolean;
  /** Show a clear button and allow Backspace/Delete to reset an optional value to `''`. */
  clearable?: boolean;
  inputSize?: InputSize;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  className?: string;
}

/**
 * TimeInput — locale-independent 12-hour (`01`–`12` : `00`–`59` `AM`/`PM`)
 * picker that accepts and emits canonical 24-hour `HH:MM` strings. Avoids the
 * OS/browser-dependent `<input type="time">` widget, which forces 24-hour entry
 * on `en-IN` / `en-GB` systems.
 *
 * States: default, hover, focus-visible / focus-within, active, disabled, error.
 * Keyboard: Tab across Hour → Minute → AM/PM (→ Clear when `clearable`);
 * arrows/typeahead on selects; Left/Right arrows switch AM/PM; Backspace/Delete
 * clears to `''` from within the control when `clearable`.
 */
export const TimeInput = forwardRef<HTMLDivElement, TimeInputProps>(function TimeInput(
  {
    value,
    onChange,
    onBlur,
    id,
    name,
    disabled = false,
    invalid = false,
    required = false,
    clearable = false,
    inputSize = 'md',
    'aria-label': ariaLabel,
    'aria-labelledby': ariaLabelledBy,
    'aria-describedby': ariaDescribedBy,
    className,
  },
  ref,
) {
  const groupRef = useRef<HTMLDivElement | null>(null);
  const hourRef = useRef<HTMLSelectElement | null>(null);
  const amRef = useRef<HTMLButtonElement | null>(null);
  const pmRef = useRef<HTMLButtonElement | null>(null);

  const parsed = parseTime24To12(value);
  const hour = parsed?.hour ?? '';
  const minute = parsed?.minute ?? '';
  const period: TimePeriod = parsed?.period ?? 'AM';
  const canClear = clearable && !disabled && value !== '';

  const setRef = (node: HTMLDivElement | null) => {
    groupRef.current = node;
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  };

  const emit = (next: { hour?: string; minute?: string; period?: TimePeriod }) => {
    const h = next.hour ?? (hour || '12');
    const m = next.minute ?? (minute || '00');
    const p = next.period ?? period;
    if (!h || !m) return;
    onChange(formatTime12To24({ hour: h, minute: m, period: p }));
  };

  const handleClear = () => {
    if (!canClear) return;
    onChange('');
    hourRef.current?.focus();
  };

  const handleGroupKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!canClear) return;
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      handleClear();
    }
  };

  const handleBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (!onBlur) return;
    const nextFocus = e.relatedTarget as Node | null;
    if (nextFocus && groupRef.current?.contains(nextFocus)) return;
    onBlur(e);
  };

  const handlePeriodKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (
      e.key === 'ArrowRight' ||
      e.key === 'ArrowDown' ||
      e.key === 'ArrowLeft' ||
      e.key === 'ArrowUp'
    ) {
      e.preventDefault();
      const next: TimePeriod = period === 'AM' ? 'PM' : 'AM';
      emit({ period: next });
      (next === 'AM' ? amRef : pmRef).current?.focus();
    }
  };

  const isSm = inputSize === 'sm';
  // Surface/border/focus overrides live in unlayered index.css (`select.time-input-select`)
  // so they beat the global unlayered `select` and `select:focus` rules.
  const selectCls = cn(
    'time-input-select appearance-none font-mono tabular-nums text-ink-strong',
    'cursor-pointer active:bg-surface-alt',
    'disabled:cursor-not-allowed disabled:text-ink-muted',
    isSm ? 'time-input-select--sm text-[12px]' : 'text-[13px]',
  );

  const periodBtnCls = (active: boolean) =>
    cn(
      'h-full rounded-button px-2 text-[12px] font-medium transition-colors',
      'cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand',
      'active:bg-surface-alt',
      'disabled:cursor-not-allowed disabled:text-ink-muted',
      active
        ? 'bg-surface text-ink-strong ring-1 ring-border-soft'
        : 'text-ink-muted hover:text-ink-strong',
    );

  return (
    <div
      ref={setRef}
      role="group"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      aria-invalid={invalid || undefined}
      onBlur={handleBlur}
      onKeyDown={handleGroupKeyDown}
      className={cn(
        'inline-flex w-fit items-center gap-1 rounded-input border bg-surface px-1.5 font-sans text-ink-strong transition-colors',
        isSm ? 'h-7' : 'h-9',
        invalid
          ? 'border-danger-fg focus-within:border-danger-fg focus-within:ring-2 focus-within:ring-[color-mix(in_oklab,var(--color-danger-fg)_18%,transparent)]'
          : disabled
            ? 'border-border-soft bg-surface-alt text-ink-muted cursor-not-allowed'
            : 'border-border-strong hover:border-ink-muted focus-within:border-brand focus-within:ring-2 focus-within:ring-[color-mix(in_oklab,var(--color-brand)_18%,transparent)]',
        className,
      )}
    >
      {name && <input type="hidden" name={name} value={value} />}
      <select
        ref={hourRef}
        id={id}
        aria-label={ariaLabel ? `${ariaLabel} hour` : 'Hour'}
        aria-invalid={invalid || undefined}
        value={hour}
        required={required}
        disabled={disabled}
        onChange={(e) => emit({ hour: e.target.value })}
        className={selectCls}
      >
        {!hour && (
          <option value="" disabled>
            --
          </option>
        )}
        {HOURS_12.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
      <span
        aria-hidden="true"
        className={cn('select-none font-mono text-ink-faint', isSm ? 'text-[12px]' : 'text-[13px]')}
      >
        :
      </span>
      <select
        aria-label={ariaLabel ? `${ariaLabel} minute` : 'Minute'}
        aria-invalid={invalid || undefined}
        value={minute}
        required={required}
        disabled={disabled}
        onChange={(e) => emit({ minute: e.target.value })}
        className={selectCls}
      >
        {!minute && (
          <option value="" disabled>
            --
          </option>
        )}
        {MINUTES.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      <div
        role="radiogroup"
        aria-label={ariaLabel ? `${ariaLabel} AM or PM` : 'AM or PM'}
        onKeyDown={handlePeriodKeyDown}
        className={cn(
          'ml-1 inline-flex items-center gap-0.5 rounded-button border border-border-soft bg-surface-alt p-0.5',
          isSm ? 'h-5' : 'h-6',
          disabled && 'opacity-60',
        )}
      >
        <button
          ref={amRef}
          type="button"
          role="radio"
          aria-checked={period === 'AM'}
          tabIndex={period === 'AM' ? 0 : -1}
          disabled={disabled}
          onClick={() => emit({ period: 'AM' })}
          className={periodBtnCls(period === 'AM')}
        >
          AM
        </button>
        <button
          ref={pmRef}
          type="button"
          role="radio"
          aria-checked={period === 'PM'}
          tabIndex={period === 'PM' ? 0 : -1}
          disabled={disabled}
          onClick={() => emit({ period: 'PM' })}
          className={periodBtnCls(period === 'PM')}
        >
          PM
        </button>
      </div>
      {canClear && (
        <button
          type="button"
          aria-label={ariaLabel ? `Clear ${ariaLabel}` : 'Clear time'}
          onClick={handleClear}
          className={cn(
            'ml-0.5 inline-flex shrink-0 cursor-pointer items-center justify-center rounded-button text-ink-muted transition-colors',
            'hover:bg-surface-alt hover:text-ink-strong active:bg-surface-alt',
            'focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-brand',
            isSm ? 'size-5' : 'size-6',
          )}
        >
          <Icon name="x" size="xs" />
        </button>
      )}
    </div>
  );
});
