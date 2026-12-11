import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EmptyState, ErrorState, LoadingState } from '../components/AsyncState';
import { apiRequest, ApiClientError } from '../lib/api';
import { useT } from '../lib/i18n';

interface ProductRow {
  id: string;
  sku: string;
  name: string;
  unitId: string;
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
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [unitId, setUnitId] = useState('');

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
          body: JSON.stringify({ name: name.trim() }),
        });
      }
      return apiRequest('/api/v1/products', {
        method: 'POST',
        body: JSON.stringify({
          sku: sku.trim(),
          name: name.trim(),
          unitId: unitId || units.data?.[0]?.id,
        }),
      });
    },
    onSuccess: () => {
      setActionError(null);
      setShowForm(false);
      setEditingId(null);
      setSku('');
      setName('');
      void qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const deactivate = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/products/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  function startCreate() {
    setEditingId(null);
    setSku('');
    setName('');
    setUnitId(units.data?.[0]?.id ?? '');
    setShowForm(true);
  }

  function startEdit(p: ProductRow) {
    setEditingId(p.id);
    setSku(p.sku);
    setName(p.name);
    setUnitId(p.unitId);
    setShowForm(true);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || (!editingId && !sku.trim())) {
      setActionError('SKU and product name are required');
      return;
    }
    save.mutate();
  }

  const items = products.data?.items ?? [];
  const total = products.data?.total ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-[var(--ink-primary)]">{t('navProducts')}</h1>
        <div className="flex items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={`${t('sku')} / ${t('product')}...`}
            className="w-56 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
          />
          <button
            type="button"
            onClick={startCreate}
            className="rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-on-accent)] hover:bg-[var(--accent-primary-hover)]"
          >
            + New Product
          </button>
        </div>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="grid gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:grid-cols-3">
          <input
            value={sku}
            disabled={Boolean(editingId)}
            onChange={(e) => setSku(e.target.value)}
            placeholder="SKU *"
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)] disabled:opacity-50"
          />
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Product name *"
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]"
          />
          <select
            value={unitId || units.data?.[0]?.id || ''}
            disabled={Boolean(editingId)}
            onChange={(e) => setUnitId(e.target.value)}
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)] disabled:opacity-50"
          >
            {(units.data ?? []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <div className="flex gap-2 sm:col-span-3">
            <button
              type="submit"
              disabled={save.isPending}
              className="rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-on-accent)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-50"
            >
              {editingId ? 'Save Changes' : 'Create'}
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs text-[var(--ink-muted)] hover:bg-[var(--bg-surface-hover)]"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {actionError && (
        <div className="rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-ink)]">
          {actionError}
        </div>
      )}

      {products.isLoading ? (
        <LoadingState />
      ) : products.isError ? (
        <ErrorState message={products.error.message} onRetry={() => void products.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[var(--border-hairline)]">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-xs text-[var(--ink-muted)]">
              <tr>
                <th className="px-4 py-2.5">{t('sku')}</th>
                <th className="px-4 py-2.5">{t('product')}</th>
                <th className="px-4 py-2.5">{t('status')}</th>
                <th className="px-4 py-2.5 text-right">{t('actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {items.map((p) => (
                <tr key={p.id} className="hover:bg-[var(--bg-surface-hover)]">
                  <td className="px-4 py-2.5 font-mono text-xs text-[var(--accent-primary)] font-medium">{p.sku}</td>
                  <td className="px-4 py-2.5 text-[var(--ink-primary)]">{p.name}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${
                        p.status === 'active'
                          ? 'border border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-ink)] font-medium'
                          : 'bg-[var(--bg-surface-subtle)] text-[var(--ink-muted)]'
                      }`}
                    >
                      {p.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => startEdit(p)}
                        className="rounded border border-[var(--border-strong)] px-2.5 py-1 text-xs text-[var(--ink-primary)] hover:bg-[var(--bg-surface-hover)]"
                      >
                        Edit
                      </button>
                      {p.status === 'active' && (
                        <button
                          type="button"
                          disabled={deactivate.isPending}
                          onClick={() => deactivate.mutate(p.id)}
                          className="rounded border border-[var(--status-danger-border)] px-2.5 py-1 text-xs font-medium text-[var(--status-danger-ink)] hover:bg-[var(--status-danger-bg)] disabled:opacity-40"
                        >
                          Deactivate
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
        <span>{t('page')} {page} ({total})</span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded border border-[var(--border-strong)] px-2.5 py-1 disabled:opacity-40"
          >
            {t('previous')}
          </button>
          <button
            type="button"
            disabled={page * 20 >= total}
            onClick={() => setPage((p) => p + 1)}
            className="rounded border border-[var(--border-strong)] px-2.5 py-1 disabled:opacity-40"
          >
            {t('next')}
          </button>
        </div>
      </div>
    </div>
  );
}
