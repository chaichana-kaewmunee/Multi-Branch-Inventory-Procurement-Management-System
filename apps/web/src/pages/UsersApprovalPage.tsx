import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, ConfirmDialog, DataTable, useToastStore } from '../components/ui';
import { apiRequest, ApiClientError } from '../lib/api';
import { useT } from '../lib/i18n';

interface UserAccount {
  id: string;
  email: string;
  displayName: string;
  status: 'pending' | 'active' | 'rejected';
  approvedAt: string | null;
  createdAt: string;
}

export function UsersApprovalPage() {
  const t = useT();
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');
  const [confirmAction, setConfirmAction] = useState<{ user: UserAccount; type: 'approve' | 'reject' | 'unlock' } | null>(null);

  const query = useQuery({
    queryKey: ['admin-users', filter],
    queryFn: () =>
      apiRequest<{ items: UserAccount[] }>(
        filter === 'pending' ? '/api/v1/users?status=pending' : '/api/v1/users',
      ),
  });

  const mutation = useMutation({
    mutationFn: ({ id, type }: { id: string; type: 'approve' | 'reject' | 'unlock' }) =>
      apiRequest(`/api/v1/users/${id}/${type}`, { method: 'POST' }),
    onSuccess: (_data, vars) => {
      const msg =
        vars.type === 'approve'
          ? t('approvedEmailSent')
          : vars.type === 'unlock'
            ? 'Account unlocked'
            : t('rejectedSuccess');
      pushToast(msg, 'success');
      setConfirmAction(null);
      void qc.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
  });

  const statusBadge = (status: UserAccount['status']) => {
    if (status === 'active') return <Badge variant="success">{t('statusActive')}</Badge>;
    if (status === 'rejected') return <Badge variant="danger">{t('statusRejected')}</Badge>;
    return <Badge variant="warning">{t('statusPending')}</Badge>;
  };

  const items = query.data?.items ?? [];

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">
            {t('userApprovalsTitle')}
          </h1>
          <p className="text-xs text-[var(--ink-muted)]">{t('userApprovalsSubtitle')}</p>
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant={filter === 'pending' ? 'primary' : 'secondary'}
            onClick={() => setFilter('pending')}
          >
            {t('statusPending')}
          </Button>
          <Button
            size="sm"
            variant={filter === 'all' ? 'primary' : 'secondary'}
            onClick={() => setFilter('all')}
          >
            {t('all')}
          </Button>
        </div>
      </div>

      <DataTable
        rows={items}
        rowKey={(r) => r.id}
        loading={query.isLoading}
        error={query.isError ? query.error.message : null}
        onRetry={() => void query.refetch()}
        columns={[
          {
            key: 'displayName',
            header: t('displayName'),
            render: (row) => <span className="font-medium text-[var(--ink-primary)]">{row.displayName}</span>,
          },
          {
            key: 'email',
            header: t('email'),
            render: (row) => <span className="font-mono text-xs text-[var(--ink-muted)]">{row.email}</span>,
          },
          {
            key: 'status',
            header: t('status'),
            render: (row) => statusBadge(row.status),
          },
          {
            key: 'createdAt',
            header: t('createdAt'),
            render: (row) => <span className="sf-tabular text-xs">{new Date(row.createdAt).toLocaleString()}</span>,
          },
          {
            key: 'actions',
            header: t('actions'),
            align: 'right',
            render: (row) =>
              row.status === 'pending' ? (
                <div className="flex justify-end gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setConfirmAction({ user: row, type: 'approve' })}
                  >
                    {t('approve')}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setConfirmAction({ user: row, type: 'reject' })}
                  >
                    {t('reject')}
                  </Button>
                </div>
              ) : row.status === 'active' ? (
                <div className="flex justify-end gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setConfirmAction({ user: row, type: 'unlock' })}
                  >
                    Unlock
                  </Button>
                </div>
              ) : (
                <span className="text-xs text-[var(--ink-subtle)]">—</span>
              ),
          },
        ]}
      />

      <ConfirmDialog
        open={confirmAction !== null}
        title={
          confirmAction?.type === 'approve'
            ? t('approve')
            : confirmAction?.type === 'unlock'
              ? 'Unlock Account'
              : t('reject')
        }
        description={
          confirmAction
            ? `${confirmAction.user.displayName} (${confirmAction.user.email})`
            : ''
        }
        confirmLabel={
          confirmAction?.type === 'approve'
            ? t('approve')
            : confirmAction?.type === 'unlock'
              ? 'Unlock'
              : t('reject')
        }
        loading={mutation.isPending}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => {
          if (confirmAction) {
            mutation.mutate({ id: confirmAction.user.id, type: confirmAction.type });
          }
        }}
      />
    </section>
  );
}
