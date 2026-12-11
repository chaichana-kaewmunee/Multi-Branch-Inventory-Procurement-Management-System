import { useId, type InputHTMLAttributes, type SelectHTMLAttributes } from 'react';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string;
  helperText?: string;
}

export function Input({ label, error, helperText, id, className = '', ...rest }: InputProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const descId = error || helperText ? `${inputId}-desc` : undefined;

  return (
    <div className="space-y-1">
      <label htmlFor={inputId} className="block text-xs font-medium text-[var(--ink-primary)]">
        {label}
      </label>
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={descId}
        className={`sf-focus-ring w-full rounded-[var(--radius-md)] border bg-[var(--bg-surface)] px-3 py-1.5 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-subtle)] disabled:bg-[var(--bg-surface-subtle)] disabled:opacity-60 ${
          error ? 'border-[var(--status-danger-ink)]' : 'border-[var(--border-hairline)]'
        } ${className}`}
        {...rest}
      />
      {error ? (
        <p id={descId} role="alert" className="text-xs text-[var(--status-danger-ink)]">
          {error}
        </p>
      ) : helperText ? (
        <p id={descId} className="text-xs text-[var(--ink-subtle)]">
          {helperText}
        </p>
      ) : null}
    </div>
  );
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  error?: string;
  helperText?: string;
}

export function Select({ label, error, helperText, id, className = '', children, ...rest }: SelectProps) {
  const autoId = useId();
  const selectId = id ?? autoId;
  const descId = error || helperText ? `${selectId}-desc` : undefined;

  return (
    <div className="space-y-1">
      <label htmlFor={selectId} className="block text-xs font-medium text-[var(--ink-primary)]">
        {label}
      </label>
      <select
        id={selectId}
        aria-invalid={error ? true : undefined}
        aria-describedby={descId}
        className={`sf-focus-ring w-full rounded-[var(--radius-md)] border bg-[var(--bg-surface)] px-3 py-1.5 text-sm text-[var(--ink-primary)] disabled:bg-[var(--bg-surface-subtle)] disabled:opacity-60 ${
          error ? 'border-[var(--status-danger-ink)]' : 'border-[var(--border-hairline)]'
        } ${className}`}
        {...rest}
      >
        {children}
      </select>
      {error ? (
        <p id={descId} role="alert" className="text-xs text-[var(--status-danger-ink)]">
          {error}
        </p>
      ) : helperText ? (
        <p id={descId} className="text-xs text-[var(--ink-subtle)]">
          {helperText}
        </p>
      ) : null}
    </div>
  );
}
