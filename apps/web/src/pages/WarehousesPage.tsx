import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, ConfirmDialog, DataTable, Drawer, Input, Select, useToastStore } from '../components/ui';
import { apiRequest, ApiClientError } from '../lib/api';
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

  const [drawerOpen, setDrawerOpen] = useState(false);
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
        <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">{t('navWarehouses')}</h1>
        <div className="flex items-center gap-2">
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
        </div>
      </div>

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
              w.isActive ? (
                <Button size="sm" variant="danger" onClick={() => setDeactivateTarget(w)}>
                  Deactivate
                </Button>
              ) : (
                <span className="text-xs text-[var(--ink-subtle)]">—</span>
              ),
          },
        ]}
      />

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
