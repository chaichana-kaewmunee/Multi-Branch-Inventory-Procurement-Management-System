import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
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
  children?: ReactNode;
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
  children,
}: ConfirmDialogProps) {
  const t = useT();
  const titleId = useId();
  const descId = useId();
  const reasonId = useId();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setReason('');
      setReasonError(null);
      return;
    }
    const prevFocused = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !loading) {
        onCancel();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (focusable.length === 0) return;
        const first = focusable[0]!;
        const last = focusable[focusable.length - 1]!;
        if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
      prevFocused?.focus();
    };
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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      onClick={() => {
        if (!loading) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-overlay)] outline-none"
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

        {children}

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
