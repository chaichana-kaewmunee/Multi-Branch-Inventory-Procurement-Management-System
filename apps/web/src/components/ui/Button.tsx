import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { useT } from '../../lib/i18n';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  children: ReactNode;
}

const VARIANT_STYLES: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--accent-primary)] text-[var(--ink-on-accent)] border border-transparent hover:bg-[var(--accent-primary-hover)]',
  secondary:
    'bg-[var(--bg-surface)] text-[var(--ink-primary)] border border-[var(--border-hairline)] hover:bg-[var(--bg-surface-hover)]',
  ghost:
    'bg-transparent text-[var(--ink-muted)] border border-transparent hover:bg-[var(--bg-surface-hover)] hover:text-[var(--ink-primary)]',
  danger:
    'bg-[var(--status-danger-bg)] text-[var(--status-danger-ink)] border border-[var(--status-danger-border)] hover:brightness-95',
};

const SIZE_STYLES: Record<ButtonSize, string> = {
  sm: 'px-2.5 py-1 text-xs rounded-[var(--radius-sm)]',
  md: 'px-3.5 py-2 text-sm rounded-[var(--radius-md)]',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  className = '',
  type = 'button',
  children,
  ...rest
}: ButtonProps) {
  const t = useT();
  const isDisabled = Boolean(disabled || loading);

  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={`sf-focus-ring inline-flex items-center justify-center gap-1.5 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${VARIANT_STYLES[variant]} ${SIZE_STYLES[size]} ${className}`}
      {...rest}
    >
      {loading ? t('processing') : children}
    </button>
  );
}
