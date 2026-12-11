import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EmptyState, ErrorState, LoadingState } from '../components/AsyncState';
import { apiRequest, ApiClientError } from '../lib/api';
import { useT } from '../lib/i18n';

interface TransferRow {
  id: string;
  documentNo: string;
  status: string;
  createdAt: string;
}

export function TransfersPage() {
  const t = useT();
  const qc = useQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);

  const transfers = useQuery({
    queryKey: ['transfers'],
    queryFn: () => apiRequest<{ items: TransferRow[] }>('/inventory/transfers'),
  });

  const action = useMutation({
    mutationFn: ({ id, op }: { id: string; op: 'dispatch' | 'receive' | 'cancel' }) =>
      apiRequest(`/inventory/transfers/${id}/${op}`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['transfers'] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const items = transfers.data?.items ?? [];

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold text-white">{t('navTransfers')}</h1>

      {actionError && (
        <div className="rounded-lg border border-rose-800 bg-rose-950/50 px-3 py-2 text-xs text-rose-300">
          {actionError}
        </div>
      )}

      {transfers.isLoading ? (
        <LoadingState />
      ) : transfers.isError ? (
        <ErrorState message={transfers.error.message} onRetry={() => void transfers.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 bg-slate-900/80 text-xs text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Doc No</th>
                <th className="px-4 py-2.5">{t('status')}</th>
                <th className="px-4 py-2.5">Created</th>
                <th className="px-4 py-2.5 text-right">{t('actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {items.map((tr) => (
                <tr key={tr.id} className="hover:bg-slate-900/40">
                  <td className="px-4 py-2.5 font-mono text-xs text-emerald-300">{tr.documentNo}</td>
                  <td className="px-4 py-2.5">
                    <span className="rounded-full bg-slate-800 px-2 py-0.5 text-xs text-slate-200">{tr.status}</span>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-400">{new Date(tr.createdAt).toLocaleDateString()}</td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex gap-1.5">
                      {tr.status === 'draft' && (
                        <>
                          <button
                            type="button"
                            onClick={() => action.mutate({ id: tr.id, op: 'dispatch' })}
                            className="rounded border border-sky-700 px-2 py-0.5 text-xs text-sky-300 hover:bg-sky-950/60"
                          >
                            Dispatch
                          </button>
                          <button
                            type="button"
                            onClick={() => action.mutate({ id: tr.id, op: 'cancel' })}
                            className="rounded border border-rose-800 px-2 py-0.5 text-xs text-rose-300 hover:bg-rose-950/60"
                          >
                            Cancel
                          </button>
                        </>
                      )}
                      {tr.status === 'dispatched' && (
                        <button
                          type="button"
                          onClick={() => action.mutate({ id: tr.id, op: 'receive' })}
                          className="rounded border border-emerald-700 px-2 py-0.5 text-xs text-emerald-300 hover:bg-emerald-950/60"
                        >
                          Receive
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
    </div>
  );
}
