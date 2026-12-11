import { useEffect, useId, useState } from 'react';
import { useT } from '../../lib/i18n';
import { Button } from './Button';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  variant?: 'primary' | 'danger';
  requireReason?: boolean;
  loading?: boolean;
  onConfirm: (reason?: string) => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  variant = 'danger',
  requireReason = false,
  loading = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const t = useT();
  const titleId = useId();
  const descId = useId();
  const reasonId = useId();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !loading) {
        onCancel();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, loading, onCancel]);

  if (!open) return null;

  function handleConfirm() {
    if (requireReason && !reason.trim()) {
      setReasonError(t('reasonRequired'));
      return;
    }
    setReasonError(null);
    onConfirm(requireReason ? reason.trim() : undefined);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={onCancel}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-overlay)]"
      >
        <h2 id={titleId} className="text-[var(--text-section)] font-semibold text-[var(--ink-primary)]">
          {title}
        </h2>
        <p id={descId} className="mt-1.5 text-sm text-[var(--ink-muted)]">
          {description}
        </p>

        {requireReason && (
          <div className="mt-4 space-y-1">
            <label htmlFor={reasonId} className="block text-xs font-medium text-[var(--ink-primary)]">
              {t('reasonLabel')}
            </label>
            <textarea
              id={reasonId}
              rows={3}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (reasonError) setReasonError(null);
              }}
              placeholder={t('reasonPlaceholder')}
              aria-invalid={reasonError ? true : undefined}
              className="sf-focus-ring w-full rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--ink-primary)]"
            />
            {reasonError && (
              <p role="alert" className="text-xs text-[var(--status-danger-ink)]">
                {reasonError}
              </p>
            )}
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" size="sm" disabled={loading} onClick={onCancel}>
            {t('cancel')}
          </Button>
          <Button variant={variant} size="sm" loading={loading} onClick={handleConfirm}>
            {confirmLabel ?? t('confirm')}
          </Button>
        </div>
      </div>
    </div>
  );
}
