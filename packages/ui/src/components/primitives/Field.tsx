import React from 'react';

/**
 * Canonical form primitives. These are the single source of truth for inputs
 * across the app — they wrap the `.input` / `.textarea` CSS classes (and re-export
 * the pump-ds `Select`),
 * forward refs so they drop straight into React Hook Form's `register`, and
 * surface a consistent invalid state. Prefer these over bespoke inline-styled
 * inputs so every form looks and behaves identically.
 *
 * Pattern:
 *   <Field label="Opening cash" error={errors.openingCash?.message} required>
 *     <MoneyInput {...register('openingCash')} invalid={!!errors.openingCash} />
 *   </Field>
 */

export interface FieldProps {
  label?: string;
  /** Optional inline element rendered beside the label (e.g. an `InfoTip`). */
  labelAction?: React.ReactNode;
  htmlFor?: string;
  required?: boolean;
  /** Muted helper text shown under the control (hidden when `error` is set). */
  hint?: string;
  /** Validation message; when set, renders in the danger colour. */
  error?: string;
  /**
   * Id for the hint / error line, so a control that `htmlFor` cannot reach
   * (a button such as `DatePickerButton`) can name it in `aria-describedby`.
   */
  messageId?: string;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

export const Field: React.FC<FieldProps> = ({
  label,
  labelAction,
  htmlFor,
  required,
  hint,
  error,
  messageId,
  children,
  className,
  style,
}) => (
  <div className={className} style={{ marginBottom: 'var(--space-4)', ...style }}>
    {label &&
      (labelAction ? (
        <div className="mb-1 flex items-center gap-1.5">
          <label className="field-label mb-0" htmlFor={htmlFor}>
            {label}
            {required && (
              <>
                <span className="field-required" aria-hidden="true">
                  *
                </span>
                {/* The asterisk is visual; a screen reader hears the word. */}
                <span className="sr-only"> (required)</span>
              </>
            )}
          </label>
          {labelAction}
        </div>
      ) : (
        <label className="field-label" htmlFor={htmlFor}>
          {label}
          {required && (
            <>
              <span className="field-required" aria-hidden="true">
                *
              </span>
              {/* The asterisk is visual; a screen reader hears the word. */}
              <span className="sr-only"> (required)</span>
            </>
          )}
        </label>
      ))}
    {children}
    {error ? (
      <span id={messageId} className="field-error">
        {error}
      </span>
    ) : hint ? (
      <span id={messageId} className="field-hint">
        {hint}
      </span>
    ) : null}
  </div>
);

const cx = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(' ');

export interface TextInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
}

export const TextInput = React.forwardRef<HTMLInputElement, TextInputProps>(
  ({ invalid, className, ...props }, ref) => (
    <input ref={ref} className={cx('input', invalid && 'input-invalid', className)} {...props} />
  ),
);
TextInput.displayName = 'TextInput';

/**
 * Native date input styled as the canonical `.input`. Keeps the OS date picker
 * (accessible, locale-aware) while matching every other field. Use instead of
 * bespoke `type="date"` inputs.
 */
export const DateField = React.forwardRef<HTMLInputElement, TextInputProps>(
  ({ invalid, className, ...props }, ref) => (
    <input
      ref={ref}
      type="date"
      className={cx('input', invalid && 'input-invalid', className)}
      {...props}
    />
  ),
);
DateField.displayName = 'DateField';

export interface NumberInputProps extends TextInputProps {
  /** When true (default), sets `min="0"` unless caller overrides. */
  nonNegative?: boolean;
}

/*
 * Number boxes start empty with a "0" placeholder rather than a typed 0 the
 * operator has to delete first (#302). Callers keep a blank value for "zero /
 * not entered"; a caller's own placeholder (spread after) wins.
 */

export const NumberInput = React.forwardRef<HTMLInputElement, NumberInputProps>(
  ({ invalid, className, nonNegative = true, min, ...props }, ref) => (
    <input
      ref={ref}
      type="number"
      inputMode="decimal"
      step="any"
      min={min ?? (nonNegative ? 0 : undefined)}
      placeholder="0"
      className={cx('input', 'input-numeric', invalid && 'input-invalid', className)}
      {...props}
    />
  ),
);
NumberInput.displayName = 'NumberInput';

/** Numeric input with a ₹ affordance; keeps figures right-aligned and mono. */
export const MoneyInput = React.forwardRef<HTMLInputElement, NumberInputProps>(
  ({ invalid, className, style, nonNegative = true, min, ...props }, ref) => (
    <div style={{ position: 'relative' }}>
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: 10,
          top: '50%',
          transform: 'translateY(-50%)',
          fontFamily: 'var(--font-mono)',
          fontSize: 13,
          color: 'var(--text-faint)',
          pointerEvents: 'none',
        }}
      >
        ₹
      </span>
      <input
        ref={ref}
        type="number"
        inputMode="decimal"
        step="any"
        min={min ?? (nonNegative ? 0 : undefined)}
        placeholder="0"
        className={cx('input', 'input-numeric', invalid && 'input-invalid', className)}
        style={{ paddingLeft: 22, ...style }}
        {...props}
      />
    </div>
  ),
);
MoneyInput.displayName = 'MoneyInput';

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ invalid, className, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cx('textarea', invalid && 'input-invalid', className)}
      {...props}
    />
  ),
);
Textarea.displayName = 'Textarea';

/**
 * The one `Select` is pump-ds's (`pump-ds/input/Select.tsx`). Re-exported here
 * so a form can take its `Field` and its `Select` from one import.
 */
export { Select } from '../../pump-ds/input/Select.js';
export type { SelectProps } from '../../pump-ds/input/Select.js';
