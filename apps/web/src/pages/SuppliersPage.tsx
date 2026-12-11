import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EmptyState, ErrorState, LoadingState } from '../components/AsyncState';
import { apiRequest, ApiClientError } from '../lib/api';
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
  const [actionError, setActionError] = useState<string | null>(null);

  const suppliers = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => apiRequest<SupplierRow[]>('/api/v1/suppliers'),
  });

  const deactivate = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/suppliers/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['suppliers'] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const items = suppliers.data ?? [];

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold text-white">{t('navSuppliers')}</h1>

      {actionError && (
        <div className="rounded-lg border border-rose-800 bg-rose-950/50 px-3 py-2 text-xs text-rose-300">
          {actionError}
        </div>
      )}

      {suppliers.isLoading ? (
        <LoadingState />
      ) : suppliers.isError ? (
        <ErrorState message={suppliers.error.message} onRetry={() => void suppliers.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 bg-slate-900/80 text-xs text-slate-400">
              <tr>
                <th className="px-4 py-2.5">{t('navSuppliers')}</th>
                <th className="px-4 py-2.5">{t('email')}</th>
                <th className="px-4 py-2.5">Phone</th>
                <th className="px-4 py-2.5">{t('status')}</th>
                <th className="px-4 py-2.5 text-right">{t('actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {items.map((s) => (
                <tr key={s.id} className="hover:bg-slate-900/40">
                  <td className="px-4 py-2.5 font-medium text-white">{s.name}</td>
                  <td className="px-4 py-2.5 text-slate-300">{s.email ?? '—'}</td>
                  <td className="px-4 py-2.5 text-slate-300">{s.phone ?? '—'}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${
                        s.isActive ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {s.isActive ? 'active' : 'inactive'}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {s.isActive && (
                      <button
                        type="button"
                        disabled={deactivate.isPending}
                        onClick={() => deactivate.mutate(s.id)}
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
