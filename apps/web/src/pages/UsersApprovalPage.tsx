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
  const [approveBranchIds, setApproveBranchIds] = useState<string[]>([]);

  const query = useQuery({
    queryKey: ['admin-users', filter],
    queryFn: () =>
      apiRequest<{ items: UserAccount[] }>(
        filter === 'pending' ? '/api/v1/users?status=pending' : '/api/v1/users',
      ),
  });

  const branches = useQuery({
    queryKey: ['branches'],
    queryFn: () => apiRequest<Array<{ id: string; code: string; name: string }>>('/api/v1/branches'),
  });

  const mutation = useMutation({
    mutationFn: ({ id, type, branchIds }: { id: string; type: 'approve' | 'reject' | 'unlock'; branchIds?: string[] }) =>
      apiRequest(`/api/v1/users/${id}/${type}`, {
        method: 'POST',
        body: type === 'approve' && branchIds && branchIds.length > 0 ? JSON.stringify({ branchIds }) : undefined,
      }),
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
                    onClick={() => {
                      setApproveBranchIds([]);
                      setConfirmAction({ user: row, type: 'approve' });
                    }}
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
            mutation.mutate({
              id: confirmAction.user.id,
              type: confirmAction.type,
              branchIds: confirmAction.type === 'approve' ? approveBranchIds : undefined,
            });
          }
        }}
      >
        {confirmAction?.type === 'approve' && (branches.data?.length ?? 0) > 0 && (
          <div className="mt-3 space-y-1.5 text-left">
            <div className="text-xs font-medium text-[var(--ink-primary)]">Assign Branches (optional for owner)</div>
            <div className="max-h-36 space-y-1 overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-2">
              {branches.data!.map((b) => (
                <label key={b.id} className="flex cursor-pointer items-center gap-2 text-xs text-[var(--ink-primary)]">
                  <input
                    type="checkbox"
                    checked={approveBranchIds.includes(b.id)}
                    onChange={() =>
                      setApproveBranchIds((prev) =>
                        prev.includes(b.id) ? prev.filter((id) => id !== b.id) : [...prev, b.id],
                      )
                    }
                  />
                  <span className="font-mono">{b.code}</span>
                  <span className="text-[var(--ink-muted)]">— {b.name}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </ConfirmDialog>
    </section>
  );
}
