import type { ReactNode } from 'react';

export type BadgeVariant = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export interface BadgeProps {
  variant?: BadgeVariant;
  children: ReactNode;
  className?: string;
}

const VARIANT_STYLES: Record<BadgeVariant, string> = {
  neutral: 'bg-[var(--status-neutral-bg)] text-[var(--status-neutral-ink)] border-[var(--status-neutral-border)]',
  info: 'bg-[var(--status-info-bg)] text-[var(--status-info-ink)] border-[var(--status-info-border)]',
  success: 'bg-[var(--status-success-bg)] text-[var(--status-success-ink)] border-[var(--status-success-border)]',
  warning: 'bg-[var(--status-warning-bg)] text-[var(--status-warning-ink)] border-[var(--status-warning-border)]',
  danger: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-ink)] border-[var(--status-danger-border)]',
};

export function statusToBadgeVariant(status: string): BadgeVariant {
  switch (status.toLowerCase()) {
    case 'active':
    case 'approved':
    case 'posted':
    case 'received':
    case 'fully_received':
    case 'reconciled':
    case 'closed':
    case 'converted_to_po':
    case 'claimed':
    case 'returned':
      return 'success';
    case 'submitted':
    case 'counting':
    case 'dispatched':
    case 'recorded':
      return 'info';
    case 'partially_received':
    case 'low':
    case 'open':
      return 'warning';
    case 'cancelled':
    case 'rejected':
    case 'suspended':
    case 'written_off':
      return 'danger';
    default:
      return 'neutral';
  }
}

export function Badge({ variant = 'neutral', children, className = '' }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center rounded-[var(--radius-sm)] border px-2 py-0.5 text-xs font-medium leading-4 ${VARIANT_STYLES[variant]} ${className}`}
    >
      {children}
    </span>
  );
}
