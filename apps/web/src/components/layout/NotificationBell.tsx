import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../../lib/api';
import { useHasPermission } from '../../lib/auth';
import { useT } from '../../lib/i18n';

interface NotificationRow {
  id: string;
  title: string;
  body: string;
  isRead: boolean;
  createdAt: string;
}

export function NotificationBell() {
  const t = useT();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const canReadInventory = useHasPermission('inventory.read');

  const query = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiRequest<{ items: NotificationRow[] }>('/api/v1/notifications'),
    enabled: canReadInventory,
  });

  const markRead = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/notifications/${id}/read`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const items = query.data?.items ?? [];
  const unread = items.filter((n) => !n.isRead).length;

  return (
    <div className="relative">
      <span
        role="button"
        tabIndex={0}
        aria-label={t('notifications')}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen((o) => !o);
          }
        }}
        className="sf-focus-ring inline-flex cursor-pointer items-center gap-1 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-surface-hover)]"
      >
        <span>{t('notifications')}</span>
        {unread > 0 && (
          <span className="sf-tabular rounded-full bg-[var(--accent-primary)] px-1.5 py-0.2 text-[10px] font-semibold text-white">
            {unread}
          </span>
        )}
      </span>

      {open && (
        <div className="absolute right-0 z-30 mt-2 w-80 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 shadow-[var(--shadow-overlay)]">
          <div className="mb-2 flex items-center justify-between border-b border-[var(--border-hairline)] pb-2 text-xs font-semibold text-[var(--ink-primary)]">
            <span>{t('notifications')}</span>
            <span className="cursor-pointer text-[var(--ink-muted)] hover:text-[var(--ink-primary)]" onClick={() => setOpen(false)}>
              ✕
            </span>
          </div>
          {items.length === 0 ? (
            <p className="py-4 text-center text-xs text-[var(--ink-muted)]">{t('noNotifications')}</p>
          ) : (
            <ul className="max-h-64 divide-y divide-[var(--border-hairline)] overflow-y-auto">
              {items.map((n) => (
                <li key={n.id} className="flex items-start justify-between gap-2 py-2 text-xs">
                  <div>
                    <div className={`font-medium ${n.isRead ? 'text-[var(--ink-muted)]' : 'text-[var(--ink-primary)]'}`}>
                      {n.title}
                    </div>
                    <p className="mt-0.5 text-[var(--ink-muted)]">{n.body}</p>
                  </div>
                  {!n.isRead && (
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={() => markRead.mutate(n.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') markRead.mutate(n.id);
                      }}
                      className="shrink-0 cursor-pointer text-[11px] font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      {t('markRead')}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
