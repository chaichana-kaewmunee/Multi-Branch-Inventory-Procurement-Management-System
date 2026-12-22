import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, ConfirmDialog, DataTable, Drawer, Input, useToastStore } from '../components/ui';
import { apiRequest, ApiClientError } from '../lib/api';
import { useHasPermission } from '../lib/auth';
import { downloadCsv } from '../lib/csv';
import { useT } from '../lib/i18n';

interface SupplierRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  isActive: boolean;
}

export function SuppliersPage() {
  const t = useT();
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const canManage = useHasPermission('supplier.manage');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<SupplierRow | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const suppliers = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => apiRequest<{ items: SupplierRow[]; total: number } | SupplierRow[]>('/api/v1/suppliers'),
  });

  const save = useMutation({
    mutationFn: () => {
      const payload = {
        name: name.trim(),
        email: email.trim() || undefined,
        phone: phone.trim() || undefined,
      };
      if (editingId) {
        return apiRequest(`/api/v1/suppliers/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiRequest('/api/v1/suppliers', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      setFormError(null);
      setDrawerOpen(false);
      setEditingId(null);
      pushToast(editingId ? 'Supplier updated' : 'Supplier created', 'success');
      void qc.invalidateQueries({ queryKey: ['suppliers'] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const deactivate = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/v1/suppliers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: false }),
      }),
    onSuccess: () => {
      setDeactivateTarget(null);
      pushToast('Supplier deactivated', 'success');
      void qc.invalidateQueries({ queryKey: ['suppliers'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
  });

  function startCreate() {
    setEditingId(null);
    setName('');
    setEmail('');
    setPhone('');
    setFormError(null);
    setDrawerOpen(true);
  }

  function startEdit(s: SupplierRow) {
    setEditingId(s.id);
    setName(s.name);
    setEmail(s.email ?? '');
    setPhone(s.phone ?? '');
    setFormError(null);
    setDrawerOpen(true);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('Supplier name is required');
      return;
    }
    save.mutate();
  }

  const items = Array.isArray(suppliers.data) ? suppliers.data : (suppliers.data?.items ?? []);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">{t('navSuppliers')}</h1>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              downloadCsv(
                `suppliers-${new Date().toISOString().slice(0, 10)}.csv`,
                ['name', 'email', 'phone', 'active'],
                items.map((s) => [s.name, s.email ?? '', s.phone ?? '', s.isActive ? 'active' : 'inactive']),
              )
            }
            disabled={items.length === 0}
          >
            Export CSV
          </Button>
          {canManage && (
            <Button size="sm" onClick={startCreate}>
              + New Supplier
            </Button>
          )}
        </div>
      </div>

      <DataTable
        rows={items}
        rowKey={(s) => s.id}
        loading={suppliers.isLoading}
        error={suppliers.isError ? suppliers.error.message : null}
        onRetry={() => void suppliers.refetch()}
        columns={[
          {
            key: 'name',
            header: t('navSuppliers'),
            render: (s) => <span className="font-medium text-[var(--ink-primary)]">{s.name}</span>,
          },
          {
            key: 'email',
            header: t('email'),
            render: (s) => <span className="text-[var(--ink-muted)]">{s.email ?? '—'}</span>,
          },
          {
            key: 'phone',
            header: 'Phone',
            render: (s) => <span className="sf-tabular text-[var(--ink-muted)]">{s.phone ?? '—'}</span>,
          },
          {
            key: 'status',
            header: t('status'),
            render: (s) => <Badge variant={s.isActive ? 'success' : 'neutral'}>{s.isActive ? 'active' : 'inactive'}</Badge>,
          },
          {
            key: 'actions',
            header: t('actions'),
            align: 'right',
            render: (s) =>
              canManage ? (
                <div className="inline-flex gap-1.5">
                  <Button size="sm" variant="secondary" onClick={() => startEdit(s)}>
                    Edit
                  </Button>
                  {s.isActive && (
                    <Button size="sm" variant="danger" onClick={() => setDeactivateTarget(s)}>
                      Deactivate
                    </Button>
                  )}
                </div>
              ) : (
                <span className="text-xs text-[var(--ink-subtle)]">—</span>
              ),
          },
        ]}
      />

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={editingId ? 'Edit Supplier' : 'New Supplier'}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDrawerOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="supplier-form" loading={save.isPending}>
              {editingId ? 'Save Changes' : 'Create'}
            </Button>
          </div>
        }
      >
        <form id="supplier-form" onSubmit={handleSubmit} className="space-y-4">
          <Input
            label="Supplier name *"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Acme Supply Co."
          />
          <Input
            type="email"
            label={t('email')}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="sales@acme.com"
          />
          <Input
            label="Phone"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+66-2-000-0000"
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
        title="Deactivate supplier"
        description={deactivateTarget ? deactivateTarget.name : ''}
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
