import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, DataTable, Drawer, Select, useToastStore } from '../components/ui';
import { apiRequest, ApiClientError } from '../lib/api';
import { useT } from '../lib/i18n';

interface MemberRow {
  membershipId: string;
  userId: string;
  email: string;
  displayName: string;
  status: string;
  roles: string[];
  branchIds: string[];
}

interface BranchRow {
  id: string;
  code: string;
  name: string;
}

const ROLE_OPTIONS = ['owner', 'admin', 'manager', 'staff', 'auditor'] as const;

export function RolesAccessPage() {
  const t = useT();
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const [editing, setEditing] = useState<MemberRow | null>(null);
  const [roleName, setRoleName] = useState<string>('staff');
  const [selectedBranches, setSelectedBranches] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);

  const members = useQuery({
    queryKey: ['org-members'],
    queryFn: () => apiRequest<{ items: MemberRow[] }>('/api/v1/users/members'),
  });

  const branches = useQuery({
    queryKey: ['branches'],
    queryFn: () => apiRequest<BranchRow[]>('/api/v1/branches'),
  });

  const updateAccess = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/users/members/${editing!.membershipId}`, {
        method: 'PATCH',
        body: JSON.stringify({ roleName, branchIds: selectedBranches }),
      }),
    onSuccess: () => {
      setEditing(null);
      setFormError(null);
      pushToast('Member role & branch access updated', 'success');
      void qc.invalidateQueries({ queryKey: ['org-members'] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  function startEdit(m: MemberRow) {
    setEditing(m);
    setRoleName(m.roles[0] ?? 'staff');
    setSelectedBranches(m.branchIds);
    setFormError(null);
  }

  function toggleBranch(id: string) {
    setSelectedBranches((prev) => (prev.includes(id) ? prev.filter((b) => b !== id) : [...prev, id]));
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    updateAccess.mutate();
  }

  const branchMap = new Map((branches.data ?? []).map((b) => [b.id, `${b.code} — ${b.name}`]));

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">
          {t('navRolesAccess')}
        </h1>
        <p className="text-xs text-[var(--ink-muted)]">{t('rolesAccessSubtitle')}</p>
      </div>

      <DataTable
        rows={members.data?.items ?? []}
        rowKey={(m) => m.membershipId}
        loading={members.isLoading}
        error={members.isError ? members.error.message : null}
        onRetry={() => void members.refetch()}
        columns={[
          {
            key: 'displayName',
            header: t('displayName'),
            render: (m) => <span className="font-medium text-[var(--ink-primary)]">{m.displayName}</span>,
          },
          {
            key: 'email',
            header: t('email'),
            render: (m) => <span className="font-mono text-xs text-[var(--ink-muted)]">{m.email}</span>,
          },
          {
            key: 'roles',
            header: 'Role',
            render: (m) => (
              <div className="flex flex-wrap gap-1">
                {m.roles.map((r) => (
                  <Badge key={r} variant={r === 'owner' || r === 'admin' ? 'info' : 'neutral'}>
                    {r}
                  </Badge>
                ))}
              </div>
            ),
          },
          {
            key: 'branches',
            header: 'Branches',
            render: (m) => (
              <span className="text-xs text-[var(--ink-muted)]">
                {m.branchIds.length === 0
                  ? 'All branches'
                  : m.branchIds.map((id) => branchMap.get(id) ?? id.slice(0, 8)).join(', ')}
              </span>
            ),
          },
          {
            key: 'actions',
            header: t('actions'),
            align: 'right',
            render: (m) => (
              <Button size="sm" variant="secondary" onClick={() => startEdit(m)}>
                Manage
              </Button>
            ),
          },
        ]}
      />

      <Drawer
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={t('navRolesAccess')}
        subtitle={editing ? `${editing.displayName} (${editing.email})` : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditing(null)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="role-access-form" loading={updateAccess.isPending}>
              Save Changes
            </Button>
          </div>
        }
      >
        <form id="role-access-form" onSubmit={handleSubmit} className="space-y-4">
          <Select label="Role" value={roleName} onChange={(e) => setRoleName(e.target.value)}>
            {ROLE_OPTIONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>

          <div className="space-y-2">
            <div className="text-xs font-medium text-[var(--ink-primary)]">
              Branch Access (required for non-owner roles; only owner has org-wide access)
            </div>
            <div className="space-y-1.5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3">
              {(branches.data ?? []).map((b) => (
                <label key={b.id} className="flex cursor-pointer items-center gap-2 text-xs text-[var(--ink-primary)]">
                  <input
                    type="checkbox"
                    checked={selectedBranches.includes(b.id)}
                    onChange={() => toggleBranch(b.id)}
                  />
                  <span className="font-mono">{b.code}</span>
                  <span className="text-[var(--ink-muted)]">— {b.name}</span>
                </label>
              ))}
            </div>
          </div>

          {formError && (
            <div
              role="alert"
              className="rounded-[var(--radius-md)] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-ink)]"
            >
              {formError}
            </div>
          )}
        </form>
      </Drawer>
    </section>
  );
}
