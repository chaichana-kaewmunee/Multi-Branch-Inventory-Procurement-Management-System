import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EmptyState, ErrorState, LoadingState } from '../components/AsyncState';
import { apiRequest, ApiClientError } from '../lib/api';
import { useT } from '../lib/i18n';

interface StockCountRow {
  id: string;
  referencePeriod: string;
  status: string;
  createdAt: string;
}

interface WarehouseRow { id: string; code: string; name: string; isActive: boolean }

export function StockCountsPage() {
  const t = useT();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [warehouseId, setWarehouseId] = useState('');
  const [referencePeriod, setReferencePeriod] = useState('2026-12');

  const counts = useQuery({
    queryKey: ['stock-counts', page],
    queryFn: () => apiRequest<{ items: StockCountRow[]; total: number }>(`/api/v1/stock-counts?page=${page}&limit=20`),
  });

  const warehouses = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiRequest<WarehouseRow[]>('/api/v1/warehouses'),
    enabled: showForm,
  });

  const warehouseList = (warehouses.data ?? []).filter((w) => w.isActive);

  const createCount = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/stock-counts', {
        method: 'POST',
        body: JSON.stringify({
          warehouseId: warehouseId || warehouseList[0]?.id,
          referencePeriod: referencePeriod.trim(),
        }),
      }),
    onSuccess: () => {
      setActionError(null);
      setShowForm(false);
      void qc.invalidateQueries({ queryKey: ['stock-counts'] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const action = useMutation({
    mutationFn: ({ id, op }: { id: string; op: 'submit' | 'reconcile' | 'cancel' }) =>
      apiRequest(`/api/v1/stock-counts/${id}/${op}`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['stock-counts'] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!referencePeriod.trim()) {
      setActionError('Reference period is required');
      return;
    }
    createCount.mutate();
  }

  const items = counts.data?.items ?? [];
  const total = counts.data?.total ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-[var(--ink-primary)]">{t('navStockCounts')}</h1>
        <button
          type="button"
          onClick={() => setShowForm(true)}
          className="rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-on-accent)] hover:bg-[var(--accent-primary-hover)]"
        >
          + New Stock Count
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="grid gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:grid-cols-2">
          <select value={warehouseId || warehouseList[0]?.id || ''} onChange={(e) => setWarehouseId(e.target.value)} className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]">
            {warehouseList.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
          </select>
          <input value={referencePeriod} onChange={(e) => setReferencePeriod(e.target.value)} placeholder="Period (e.g. 2026-12)" className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]" />
          <div className="flex gap-2 sm:col-span-2">
            <button type="submit" disabled={createCount.isPending} className="rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-on-accent)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-50">
              Create Stock Count
            </button>
            <button type="button" onClick={() => setShowForm(false)} className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs text-[var(--ink-muted)] hover:bg-[var(--bg-surface-hover)]">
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

      {counts.isLoading ? (
        <LoadingState />
      ) : counts.isError ? (
        <ErrorState message={counts.error.message} onRetry={() => void counts.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[var(--border-hairline)]">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-xs text-[var(--ink-muted)]">
              <tr>
                <th className="px-4 py-2.5">Period</th>
                <th className="px-4 py-2.5">{t('status')}</th>
                <th className="px-4 py-2.5">Created</th>
                <th className="px-4 py-2.5 text-right">{t('actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {items.map((c) => (
                <tr key={c.id} className="hover:bg-[var(--bg-surface-hover)]">
                  <td className="px-4 py-2.5 font-mono text-xs text-[var(--accent-primary)] font-medium">{c.referencePeriod}</td>
                  <td className="px-4 py-2.5">
                    <span className="rounded-full bg-[var(--bg-surface-subtle)] px-2 py-0.5 text-xs text-[var(--ink-primary)]">{c.status}</span>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-[var(--ink-muted)]">{new Date(c.createdAt).toLocaleDateString()}</td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex gap-1.5">
                      {(c.status === 'draft' || c.status === 'counting') && (
                        <button
                          type="button"
                          onClick={() => action.mutate({ id: c.id, op: 'submit' })}
                          className="rounded border border-sky-700 px-2 py-0.5 text-xs text-sky-300 hover:bg-sky-950/60"
                        >
                          Submit
                        </button>
                      )}
                      {c.status === 'submitted' && (
                        <button
                          type="button"
                          onClick={() => action.mutate({ id: c.id, op: 'reconcile' })}
                          className="rounded border border-[var(--status-success-border)] px-2.5 py-1 text-xs font-medium text-[var(--status-success-ink)] hover:bg-[var(--status-success-bg)]"
                        >
                          Reconcile
                        </button>
                      )}
                      {['draft', 'counting', 'submitted'].includes(c.status) && (
                        <button
                          type="button"
                          onClick={() => action.mutate({ id: c.id, op: 'cancel' })}
                          className="rounded border border-[var(--status-danger-border)] px-2 py-0.5 text-xs text-[var(--status-danger-ink)] font-medium hover:bg-[var(--status-danger-bg)]"
                        >
                          Cancel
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
          <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="rounded border border-[var(--border-strong)] px-2.5 py-1 disabled:opacity-40">
            {t('previous')}
          </button>
          <button type="button" disabled={page * 20 >= total} onClick={() => setPage((p) => p + 1)} className="rounded border border-[var(--border-strong)] px-2.5 py-1 disabled:opacity-40">
            {t('next')}
          </button>
        </div>
      </div>
    </div>
  );
}
