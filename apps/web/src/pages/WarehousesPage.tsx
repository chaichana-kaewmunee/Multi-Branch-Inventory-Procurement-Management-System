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
        <h1 className="text-xl font-semibold text-white">{t('navWarehouses')}</h1>
        <button
          type="button"
          onClick={() => {
            setBranchId(branches.data?.[0]?.id ?? '');
            setShowForm(true);
          }}
          className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
        >
          + New Warehouse
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="grid gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4 sm:grid-cols-3">
          <select
            value={branchId || branches.data?.[0]?.id || ''}
            onChange={(e) => setBranchId(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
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
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
          />
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Warehouse name *"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
          />
          <div className="flex gap-2 sm:col-span-3">
            <button
              type="submit"
              disabled={create.isPending}
              className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              Create
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {actionError && (
        <div className="rounded-lg border border-rose-800 bg-rose-950/50 px-3 py-2 text-xs text-rose-300">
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
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 bg-slate-900/80 text-xs text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Code</th>
                <th className="px-4 py-2.5">{t('warehouse')}</th>
                <th className="px-4 py-2.5">{t('status')}</th>
                <th className="px-4 py-2.5 text-right">{t('actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {items.map((w) => (
                <tr key={w.id} className="hover:bg-slate-900/40">
                  <td className="px-4 py-2.5 font-mono text-xs text-emerald-300">{w.code}</td>
                  <td className="px-4 py-2.5 text-white">{w.name}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${
                        w.isActive ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-800 text-slate-400'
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
                        className="rounded border border-rose-800 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-950/60 disabled:opacity-40"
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
