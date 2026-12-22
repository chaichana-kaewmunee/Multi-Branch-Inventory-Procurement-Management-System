import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, ConfirmDialog, DataTable, Drawer, Input, Select, useToastStore } from '../components/ui';
import { apiRequest, ApiClientError } from '../lib/api';
import { useHasPermission } from '../lib/auth';
import { downloadCsv } from '../lib/csv';
import { useT } from '../lib/i18n';

interface WarehouseRow {
  id: string;
  code: string;
  name: string;
  branchId: string;
  isActive: boolean;
}

interface BranchRow {
  id: string;
  code: string;
  name: string;
}

export function WarehousesPage() {
  const t = useT();
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const canManageWh = useHasPermission('warehouse.manage');
  const canManageBranch = useHasPermission('branch.manage');

  const [tab, setTab] = useState<'warehouses' | 'branches'>('warehouses');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [branchDrawerOpen, setBranchDrawerOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState<BranchRow | null>(null);
  const [branchCode, setBranchCode] = useState('');
  const [branchName, setBranchName] = useState('');
  const [branchError, setBranchError] = useState<string | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<WarehouseRow | null>(null);
  const [branchId, setBranchId] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const warehouses = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiRequest<WarehouseRow[]>('/api/v1/warehouses'),
  });

  const branches = useQuery({
    queryKey: ['branches'],
    queryFn: () => apiRequest<BranchRow[]>('/api/v1/branches'),
  });

  const create = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/warehouses', {
        method: 'POST',
        body: JSON.stringify({
          branchId: branchId || branches.data?.[0]?.id,
          code: code.trim(),
          name: name.trim(),
        }),
      }),
    onSuccess: () => {
      setFormError(null);
      setDrawerOpen(false);
      setCode('');
      setName('');
      pushToast('Warehouse created', 'success');
      void qc.invalidateQueries({ queryKey: ['warehouses'] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const deactivate = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/warehouses/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeactivateTarget(null);
      pushToast('Warehouse deactivated', 'success');
      void qc.invalidateQueries({ queryKey: ['warehouses'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
  });

  const saveBranch = useMutation({
    mutationFn: () => {
      if (editingBranch) {
        return apiRequest(`/api/v1/branches/${editingBranch.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ code: branchCode.trim(), name: branchName.trim() }),
        });
      }
      return apiRequest('/api/v1/branches', {
        method: 'POST',
        body: JSON.stringify({ code: branchCode.trim(), name: branchName.trim() }),
      });
    },
    onSuccess: () => {
      setBranchError(null);
      setBranchDrawerOpen(false);
      setEditingBranch(null);
      pushToast(editingBranch ? 'Branch updated' : 'Branch created', 'success');
      void qc.invalidateQueries({ queryKey: ['branches'] });
    },
    onError: (err) => {
      setBranchError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  function handleBranchSubmit(e: FormEvent) {
    e.preventDefault();
    if (!branchCode.trim() || !branchName.trim()) {
      setBranchError('Branch code and name are required');
      return;
    }
    saveBranch.mutate();
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!code.trim() || !name.trim()) {
      setFormError('Code and warehouse name are required');
      return;
    }
    create.mutate();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">{t('navWarehouses')}</h1>
          <div className="inline-flex rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setTab('warehouses')}
              className={`rounded-[var(--radius-sm)] px-2.5 py-1 font-medium ${tab === 'warehouses' ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]' : 'text-[var(--ink-muted)]'}`}
            >
              Warehouses
            </button>
            <button
              type="button"
              onClick={() => setTab('branches')}
              className={`rounded-[var(--radius-sm)] px-2.5 py-1 font-medium ${tab === 'branches' ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]' : 'text-[var(--ink-muted)]'}`}
            >
              Branches
            </button>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {tab === 'warehouses' ? (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  downloadCsv(
                    `warehouses-${new Date().toISOString().slice(0, 10)}.csv`,
                    ['code', 'name', 'active'],
                    (warehouses.data ?? []).map((w) => [w.code, w.name, w.isActive ? 'active' : 'inactive']),
                  )
                }
                disabled={(warehouses.data ?? []).length === 0}
              >
                Export CSV
              </Button>
              {canManageWh && (
                <Button
                  size="sm"
                  onClick={() => {
                    setBranchId(branches.data?.[0]?.id ?? '');
                    setCode('');
                    setName('');
                    setFormError(null);
                    setDrawerOpen(true);
                  }}
                >
                  + New Warehouse
                </Button>
              )}
            </>
          ) : canManageBranch ? (
            <Button
              size="sm"
              onClick={() => {
                setEditingBranch(null);
                setBranchCode('');
                setBranchName('');
                setBranchError(null);
                setBranchDrawerOpen(true);
              }}
            >
              + New Branch
            </Button>
          ) : null}
        </div>
      </div>

      {tab === 'warehouses' ? (
        <DataTable
          rows={warehouses.data ?? []}
          rowKey={(w) => w.id}
          loading={warehouses.isLoading}
          error={warehouses.isError ? warehouses.error.message : null}
          onRetry={() => void warehouses.refetch()}
          columns={[
            {
              key: 'code',
              header: 'Code',
              render: (w) => <span className="font-mono text-xs font-medium text-[var(--accent-primary)]">{w.code}</span>,
            },
            {
              key: 'name',
              header: t('warehouse'),
              render: (w) => <span className="font-medium text-[var(--ink-primary)]">{w.name}</span>,
            },
            {
              key: 'status',
              header: t('status'),
              render: (w) => <Badge variant={w.isActive ? 'success' : 'neutral'}>{w.isActive ? 'active' : 'inactive'}</Badge>,
            },
            {
              key: 'actions',
              header: t('actions'),
              align: 'right',
              render: (w) =>
                canManageWh && w.isActive ? (
                  <Button size="sm" variant="danger" onClick={() => setDeactivateTarget(w)}>
                    Deactivate
                  </Button>
                ) : (
                  <span className="text-xs text-[var(--ink-subtle)]">—</span>
                ),
            },
          ]}
        />
      ) : (
        <DataTable
          rows={branches.data ?? []}
          rowKey={(b) => b.id}
          loading={branches.isLoading}
          error={branches.isError ? branches.error.message : null}
          onRetry={() => void branches.refetch()}
          columns={[
            {
              key: 'code',
              header: 'Code',
              render: (b) => <span className="font-mono text-xs font-medium text-[var(--accent-primary)]">{b.code}</span>,
            },
            {
              key: 'name',
              header: 'Branch Name',
              render: (b) => <span className="font-medium text-[var(--ink-primary)]">{b.name}</span>,
            },
            {
              key: 'actions',
              header: t('actions'),
              align: 'right',
              render: (b) =>
                canManageBranch ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setEditingBranch(b);
                      setBranchCode(b.code);
                      setBranchName(b.name);
                      setBranchError(null);
                      setBranchDrawerOpen(true);
                    }}
                  >
                    Edit
                  </Button>
                ) : (
                  <span className="text-xs text-[var(--ink-subtle)]">—</span>
                ),
            },
          ]}
        />
      )}

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="New Warehouse"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDrawerOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="warehouse-form" loading={create.isPending}>
              Create
            </Button>
          </div>
        }
      >
        <form id="warehouse-form" onSubmit={handleSubmit} className="space-y-4">
          <Select
            label="Branch"
            value={branchId || branches.data?.[0]?.id || ''}
            onChange={(e) => setBranchId(e.target.value)}
          >
            {(branches.data ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.code} — {b.name}
              </option>
            ))}
          </Select>
          <Input
            label="Code *"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="WH-02"
          />
          <Input
            label={`${t('warehouse')} *`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Warehouse name"
          />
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

      <Drawer
        open={branchDrawerOpen}
        onClose={() => setBranchDrawerOpen(false)}
        title={editingBranch ? 'Edit Branch' : 'New Branch'}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setBranchDrawerOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="branch-form" loading={saveBranch.isPending}>
              {editingBranch ? 'Save Changes' : 'Create'}
            </Button>
          </div>
        }
      >
        <form id="branch-form" onSubmit={handleBranchSubmit} className="space-y-4">
          <Input
            label="Code *"
            value={branchCode}
            onChange={(e) => setBranchCode(e.target.value)}
            placeholder="BKK-01"
          />
          <Input
            label="Branch Name *"
            value={branchName}
            onChange={(e) => setBranchName(e.target.value)}
            placeholder="Bangkok Main Branch"
          />
          {branchError && (
            <div
              role="alert"
              className="rounded-[var(--radius-md)] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-ink)]"
            >
              {branchError}
            </div>
          )}
        </form>
      </Drawer>

      <ConfirmDialog
        open={deactivateTarget !== null}
        title="Deactivate warehouse"
        description={deactivateTarget ? `${deactivateTarget.code} — ${deactivateTarget.name}` : ''}
        confirmLabel="Deactivate"
        loading={deactivate.isPending}
        onCancel={() => setDeactivateTarget(null)}
        onConfirm={() => {
          if (deactivateTarget) deactivate.mutate(deactivateTarget.id);
        }}
      />
    </div>
  );
}
