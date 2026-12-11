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
      <h1 className="text-xl font-semibold text-[var(--ink-primary)]">{t('navTransfers')}</h1>

      {actionError && (
        <div className="rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-ink)]">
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
        <div className="overflow-x-auto rounded-xl border border-[var(--border-hairline)]">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-xs text-[var(--ink-muted)]">
              <tr>
                <th className="px-4 py-2.5">Doc No</th>
                <th className="px-4 py-2.5">{t('status')}</th>
                <th className="px-4 py-2.5">Created</th>
                <th className="px-4 py-2.5 text-right">{t('actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {items.map((tr) => (
                <tr key={tr.id} className="hover:bg-[var(--bg-surface-hover)]">
                  <td className="px-4 py-2.5 font-mono text-xs text-[var(--accent-primary)] font-medium">{tr.documentNo}</td>
                  <td className="px-4 py-2.5">
                    <span className="rounded-full bg-[var(--bg-surface-subtle)] px-2 py-0.5 text-xs text-[var(--ink-primary)]">{tr.status}</span>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-[var(--ink-muted)]">{new Date(tr.createdAt).toLocaleDateString()}</td>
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
                            className="rounded border border-[var(--status-danger-border)] px-2 py-0.5 text-xs text-[var(--status-danger-ink)] font-medium hover:bg-[var(--status-danger-bg)]"
                          >
                            Cancel
                          </button>
                        </>
                      )}
                      {tr.status === 'dispatched' && (
                        <button
                          type="button"
                          onClick={() => action.mutate({ id: tr.id, op: 'receive' })}
                          className="rounded border border-[var(--status-success-border)] px-2.5 py-1 text-xs font-medium text-[var(--status-success-ink)] hover:bg-[var(--status-success-bg)]"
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
