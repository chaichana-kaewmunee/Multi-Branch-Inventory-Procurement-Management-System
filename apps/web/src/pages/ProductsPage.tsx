import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, ConfirmDialog, DataTable, Drawer, Input, Select, statusToBadgeVariant, useToastStore } from '../components/ui';
import { apiRequest, ApiClientError } from '../lib/api';
import { downloadCsv } from '../lib/csv';
import { useT } from '../lib/i18n';

interface ProductRow {
  id: string;
  sku: string;
  name: string;
  unitId: string;
  unitCost: string;
  status: string;
  createdAt: string;
}

interface UnitRow {
  id: string;
  name: string;
}

export function ProductsPage() {
  const t = useT();
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<ProductRow | null>(null);
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [unitId, setUnitId] = useState('');
  const [unitCost, setUnitCost] = useState('0');
  const [formError, setFormError] = useState<string | null>(null);

  const params = new URLSearchParams({ page: String(page), limit: '20' });
  if (search.trim()) params.set('search', search.trim());

  const products = useQuery({
    queryKey: ['products', search, page],
    queryFn: () => apiRequest<{ items: ProductRow[]; total: number }>(`/api/v1/products?${params.toString()}`),
  });

  const units = useQuery({
    queryKey: ['units'],
    queryFn: () => apiRequest<UnitRow[]>('/api/v1/units'),
  });

  const save = useMutation({
    mutationFn: () => {
      if (editingId) {
        return apiRequest(`/api/v1/products/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: name.trim(), unitCost }),
        });
      }
      return apiRequest('/api/v1/products', {
        method: 'POST',
        body: JSON.stringify({
          sku: sku.trim(),
          name: name.trim(),
          unitId: unitId || units.data?.[0]?.id,
          unitCost,
        }),
      });
    },
    onSuccess: () => {
      setFormError(null);
      setDrawerOpen(false);
      setEditingId(null);
      pushToast(editingId ? 'Product updated' : 'Product created', 'success');
      void qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const deactivate = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/products/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeactivateTarget(null);
      pushToast('Product deactivated', 'success');
      void qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
  });

  function startCreate() {
    setEditingId(null);
    setSku('');
    setName('');
    setUnitId(units.data?.[0]?.id ?? '');
    setUnitCost('0');
    setFormError(null);
    setDrawerOpen(true);
  }

  function startEdit(p: ProductRow) {
    setEditingId(p.id);
    setSku(p.sku);
    setName(p.name);
    setUnitId(p.unitId);
    setUnitCost(p.unitCost);
    setFormError(null);
    setDrawerOpen(true);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || (!editingId && !sku.trim())) {
      setFormError('SKU and product name are required');
      return;
    }
    save.mutate();
  }

  const items = products.data?.items ?? [];
  const total = products.data?.total ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">{t('navProducts')}</h1>
        <div className="flex items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={`${t('sku')} / ${t('product')}...`}
            className="sf-focus-ring w-56 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-subtle)]"
          />
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              downloadCsv(
                `products-${new Date().toISOString().slice(0, 10)}.csv`,
                ['sku', 'name', 'status', 'createdAt'],
                items.map((p) => [p.sku, p.name, p.status, p.createdAt]),
              )
            }
            disabled={items.length === 0}
          >
            Export CSV
          </Button>
          <Button size="sm" onClick={startCreate}>
            + New Product
          </Button>
        </div>
      </div>

      <DataTable
        rows={items}
        rowKey={(p) => p.id}
        loading={products.isLoading}
        error={products.isError ? products.error.message : null}
        onRetry={() => void products.refetch()}
        pagination={{ page, limit: 20, total, onPageChange: setPage }}
        columns={[
          {
            key: 'sku',
            header: t('sku'),
            render: (p) => <span className="font-mono text-xs font-medium text-[var(--accent-primary)]">{p.sku}</span>,
          },
          {
            key: 'name',
            header: t('product'),
            render: (p) => <span className="font-medium text-[var(--ink-primary)]">{p.name}</span>,
          },
          {
            key: 'status',
            header: t('status'),
            render: (p) => <Badge variant={statusToBadgeVariant(p.status)}>{p.status}</Badge>,
          },
          {
            key: 'actions',
            header: t('actions'),
            align: 'right',
            render: (p) => (
              <div className="inline-flex gap-1.5">
                <Button size="sm" variant="secondary" onClick={() => startEdit(p)}>
                  Edit
                </Button>
                {p.status === 'active' && (
                  <Button size="sm" variant="danger" onClick={() => setDeactivateTarget(p)}>
                    Deactivate
                  </Button>
                )}
              </div>
            ),
          },
        ]}
      />

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={editingId ? 'Edit Product' : 'New Product'}
        subtitle={editingId ? sku : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDrawerOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="product-form" loading={save.isPending}>
              {editingId ? 'Save Changes' : 'Create'}
            </Button>
          </div>
        }
      >
        <form id="product-form" onSubmit={handleSubmit} className="space-y-4">
          <Input
            label={`${t('sku')} *`}
            value={sku}
            disabled={Boolean(editingId)}
            onChange={(e) => setSku(e.target.value)}
            placeholder="SKU-001"
          />
          <Input
            label={`${t('product')} *`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Product name"
          />
          <Select
            label="Unit"
            value={unitId || units.data?.[0]?.id || ''}
            disabled={Boolean(editingId)}
            onChange={(e) => setUnitId(e.target.value)}
          >
            {(units.data ?? []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
          <Input
            type="number"
            min="0"
            step="0.001"
            label={t('unitCost')}
            value={unitCost}
            onChange={(e) => setUnitCost(e.target.value)}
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
        title="Deactivate product"
        description={deactivateTarget ? `${deactivateTarget.sku} — ${deactivateTarget.name}` : ''}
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
