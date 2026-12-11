import type { ReactNode } from 'react';
import { useT } from '../lib/i18n';

export function LoadingState({ label }: { label?: string }) {
  const t = useT();
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-center rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-sm text-[var(--ink-muted)]"
    >
      <span className="mr-2 inline-block h-2 w-2 animate-pulse rounded-full bg-[var(--accent-primary)]" />
      {label ?? t('loading')}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message?: string;
  onRetry?: () => void;
}) {
  const t = useT();
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center gap-3 rounded-[var(--radius-lg)] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-8 text-center"
    >
      <p className="text-sm text-[var(--status-danger-ink)]">{message || t('errorGeneric')}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="sf-focus-ring rounded-[var(--radius-sm)] border border-[var(--status-danger-border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--status-danger-ink)] hover:bg-[var(--bg-surface-hover)]"
        >
          {t('retry')}
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  label,
  description,
  action,
}: {
  label?: string;
  description?: string;
  action?: ReactNode;
}) {
  const t = useT();
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-10 text-center">
      <p className="text-sm font-medium text-[var(--ink-primary)]">{label ?? t('empty')}</p>
      <p className="text-xs text-[var(--ink-muted)]">{description ?? t('emptyDescription')}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
