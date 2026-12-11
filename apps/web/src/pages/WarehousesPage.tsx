import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EmptyState, ErrorState, LoadingState } from '../components/AsyncState';
import { apiRequest, ApiClientError } from '../lib/api';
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
  const [actionError, setActionError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [branchId, setBranchId] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');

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
      setActionError(null);
      setShowForm(false);
      setCode('');
      setName('');
      void qc.invalidateQueries({ queryKey: ['warehouses'] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const deactivate = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/warehouses/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['warehouses'] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!code.trim() || !name.trim()) {
      setActionError('Code and warehouse name are required');
      return;
    }
    create.mutate();
  }

  const items = warehouses.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-[var(--ink-primary)]">{t('navWarehouses')}</h1>
        <button
          type="button"
          onClick={() => {
            setBranchId(branches.data?.[0]?.id ?? '');
            setShowForm(true);
          }}
          className="rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-on-accent)] hover:bg-[var(--accent-primary-hover)]"
        >
          + New Warehouse
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="grid gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:grid-cols-3">
          <select
            value={branchId || branches.data?.[0]?.id || ''}
            onChange={(e) => setBranchId(e.target.value)}
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]"
          >
            {(branches.data ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.code} — {b.name}
              </option>
            ))}
          </select>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Code (e.g. WH-02) *"
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]"
          />
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Warehouse name *"
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]"
          />
          <div className="flex gap-2 sm:col-span-3">
            <button
              type="submit"
              disabled={create.isPending}
              className="rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-on-accent)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-50"
            >
              Create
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

      {warehouses.isLoading ? (
        <LoadingState />
      ) : warehouses.isError ? (
        <ErrorState message={warehouses.error.message} onRetry={() => void warehouses.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[var(--border-hairline)]">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-xs text-[var(--ink-muted)]">
              <tr>
                <th className="px-4 py-2.5">Code</th>
                <th className="px-4 py-2.5">{t('warehouse')}</th>
                <th className="px-4 py-2.5">{t('status')}</th>
                <th className="px-4 py-2.5 text-right">{t('actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {items.map((w) => (
                <tr key={w.id} className="hover:bg-[var(--bg-surface-hover)]">
                  <td className="px-4 py-2.5 font-mono text-xs text-[var(--accent-primary)] font-medium">{w.code}</td>
                  <td className="px-4 py-2.5 text-[var(--ink-primary)]">{w.name}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${
                        w.isActive ? 'border border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-ink)] font-medium' : 'bg-[var(--bg-surface-subtle)] text-[var(--ink-muted)]'
                      }`}
                    >
                      {w.isActive ? 'active' : 'inactive'}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {w.isActive && (
                      <button
                        type="button"
                        disabled={deactivate.isPending}
                        onClick={() => deactivate.mutate(w.id)}
                        className="rounded border border-[var(--status-danger-border)] px-2.5 py-1 text-xs font-medium text-[var(--status-danger-ink)] hover:bg-[var(--status-danger-bg)] disabled:opacity-40"
                      >
                        Deactivate
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
