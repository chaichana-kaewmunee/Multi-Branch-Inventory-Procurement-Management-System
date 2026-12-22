import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, ConfirmDialog, DataTable, useToastStore } from '../components/ui';
import { apiRequest, ApiClientError } from '../lib/api';
import { useT } from '../lib/i18n';

interface SessionRow {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt?: string | null;
}

function getSessionStatus(s: SessionRow): 'active' | 'revoked' | 'expired' {
  if (s.revokedAt) return 'revoked';
  if (new Date(s.expiresAt).getTime() <= Date.now()) return 'expired';
  return 'active';
}

export function SessionsPage() {
  const t = useT();
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [revokeId, setRevokeId] = useState<string | null>(null);

  const sessions = useQuery({
    queryKey: ['auth', 'sessions'],
    queryFn: () => apiRequest<SessionRow[]>('/api/v1/auth/sessions'),
  });

  const revoke = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/auth/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      pushToast(t('revoke'), 'success');
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
    onSettled: () => {
      setRevokeId(null);
      void qc.invalidateQueries({ queryKey: ['auth', 'sessions'] });
    },
  });

  return (
    <div className="space-y-4">
      <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">
        {t('sessionsTitle')}
      </h1>

      <DataTable
        rows={sessions.data ?? []}
        rowKey={(r) => r.id}
        loading={sessions.isLoading}
        error={sessions.isError ? sessions.error.message : null}
        onRetry={() => void sessions.refetch()}
        columns={[
          {
            key: 'id',
            header: 'Session ID',
            numeric: true,
            render: (r) => <span className="font-mono text-xs">{r.id.slice(0, 8)}…</span>,
          },
          {
            key: 'createdAt',
            header: t('createdAt'),
            render: (r) => new Date(r.createdAt).toLocaleString(),
          },
          {
            key: 'expiresAt',
            header: t('expiresAt'),
            render: (r) => new Date(r.expiresAt).toLocaleString(),
          },
          {
            key: 'status',
            header: t('status'),
            render: (r) => {
              const st = getSessionStatus(r);
              return (
                <Badge variant={st === 'active' ? 'success' : st === 'revoked' ? 'danger' : 'neutral'}>
                  {st}
                </Badge>
              );
            },
          },
          {
            key: 'actions',
            header: t('actions'),
            align: 'right',
            render: (r) =>
              getSessionStatus(r) === 'active' ? (
                <Button variant="danger" size="sm" onClick={() => setRevokeId(r.id)}>
                  {t('revoke')}
                </Button>
              ) : (
                <span className="text-xs text-[var(--ink-subtle)]">—</span>
              ),
          },
        ]}
      />

      <ConfirmDialog
        open={Boolean(revokeId)}
        title={t('revoke')}
        description={t('sessionsTitle')}
        confirmLabel={t('revoke')}
        loading={revoke.isPending}
        onCancel={() => setRevokeId(null)}
        onConfirm={() => {
          if (revokeId) revoke.mutate(revokeId);
        }}
      />
    </div>
  );
}
