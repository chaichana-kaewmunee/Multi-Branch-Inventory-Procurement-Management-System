import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, ConfirmDialog, DataTable, Drawer, Input, Select, useToastStore } from '../components/ui';
import { apiRequest, ApiClientError } from '../lib/api';
import { useHasPermission } from '../lib/auth';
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
  const canReadWarehouses = useHasPermission('warehouse.read');
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');
  const [confirmAction, setConfirmAction] = useState<{ user: UserAccount; type: 'approve' | 'reject' | 'unlock' } | null>(null);
  const [approveBranchIds, setApproveBranchIds] = useState<string[]>([]);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'owner' | 'admin' | 'manager' | 'staff' | 'auditor'>('staff');
  const [inviteBranchIds, setInviteBranchIds] = useState<string[]>([]);
  const [inviteError, setInviteError] = useState<string | null>(null);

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
    enabled: canReadWarehouses,
  });

  const inviteMember = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/users/invite', {
        method: 'POST',
        body: JSON.stringify({
          email: inviteEmail.trim(),
          roleName: inviteRole,
          branchIds: inviteBranchIds.length > 0 ? inviteBranchIds : undefined,
        }),
      }),
    onSuccess: () => {
      setInviteOpen(false);
      setInviteEmail('');
      setInviteRole('staff');
      setInviteBranchIds([]);
      setInviteError(null);
      pushToast('Invitation sent', 'success');
      void qc.invalidateQueries({ queryKey: ['org-members'] });
    },
    onError: (err) => {
      setInviteError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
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
          <Button
            size="sm"
            onClick={() => {
              setInviteEmail('');
              setInviteRole('staff');
              setInviteBranchIds([]);
              setInviteError(null);
              setInviteOpen(true);
            }}
          >
            + Invite Member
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

      <Drawer
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Invite Existing User"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setInviteOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="invite-form" loading={inviteMember.isPending}>
              Send Invite
            </Button>
          </div>
        }
      >
        <form
          id="invite-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!inviteEmail.trim()) {
              setInviteError('Email is required');
              return;
            }
            inviteMember.mutate();
          }}
          className="space-y-4"
        >
          <Input
            type="email"
            label={`${t('email')} *`}
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            placeholder="colleague@company.com"
          />
          <Select
            label="Role"
            value={inviteRole}
            onChange={(e) => setInviteRole(e.target.value as typeof inviteRole)}
          >
            {(['owner', 'admin', 'manager', 'staff', 'auditor'] as const).map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </Select>
          {(branches.data?.length ?? 0) > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-medium text-[var(--ink-primary)]">Assign Branches</div>
              <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3">
                {branches.data!.map((b) => (
                  <label key={b.id} className="flex cursor-pointer items-center gap-2 text-xs text-[var(--ink-primary)]">
                    <input
                      type="checkbox"
                      checked={inviteBranchIds.includes(b.id)}
                      onChange={() =>
                        setInviteBranchIds((prev) =>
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
          {inviteError && (
            <div role="alert" className="rounded-[var(--radius-md)] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-ink)]">
              {inviteError}
            </div>
          )}
        </form>
      </Drawer>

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
