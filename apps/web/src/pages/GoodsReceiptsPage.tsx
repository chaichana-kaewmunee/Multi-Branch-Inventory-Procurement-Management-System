import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EmptyState, ErrorState, LoadingState } from '../components/AsyncState';
import { apiRequest, ApiClientError } from '../lib/api';
import { useT } from '../lib/i18n';

interface GoodsReceiptRow {
  id: string;
  documentNo: string;
  status: string;
  receivedAt: string;
}

export function GoodsReceiptsPage() {
  const t = useT();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [actionError, setActionError] = useState<string | null>(null);

  const grns = useQuery({
    queryKey: ['goods-receipts', page],
    queryFn: () => apiRequest<{ items: GoodsReceiptRow[]; total: number }>(`/api/v1/goods-receipts?page=${page}&limit=20`),
  });

  const action = useMutation({
    mutationFn: ({ id, op }: { id: string; op: 'post' | 'cancel' }) =>
      apiRequest(`/api/v1/goods-receipts/${id}/${op}`, {
        method: 'POST',
        headers: op === 'post' ? { 'idempotency-key': `web-${id}` } : undefined,
        body: JSON.stringify({}),
      }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['goods-receipts'] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const items = grns.data?.items ?? [];
  const total = grns.data?.total ?? 0;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold text-white">{t('navGoodsReceipts')}</h1>

      {actionError && (
        <div className="rounded-lg border border-rose-800 bg-rose-950/50 px-3 py-2 text-xs text-rose-300">
          {actionError}
        </div>
      )}

      {grns.isLoading ? (
        <LoadingState />
      ) : grns.isError ? (
        <ErrorState message={grns.error.message} onRetry={() => void grns.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 bg-slate-900/80 text-xs text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Doc No</th>
                <th className="px-4 py-2.5">{t('status')}</th>
                <th className="px-4 py-2.5">Received At</th>
                <th className="px-4 py-2.5 text-right">{t('actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {items.map((g) => (
                <tr key={g.id} className="hover:bg-slate-900/40">
                  <td className="px-4 py-2.5 font-mono text-xs text-emerald-300">{g.documentNo}</td>
                  <td className="px-4 py-2.5">
                    <span className="rounded-full bg-slate-800 px-2 py-0.5 text-xs text-slate-200">{g.status}</span>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-400">{new Date(g.receivedAt).toLocaleDateString()}</td>
                  <td className="px-4 py-2.5 text-right">
                    {g.status === 'recorded' && (
                      <div className="inline-flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => action.mutate({ id: g.id, op: 'post' })}
                          className="rounded border border-emerald-700 px-2 py-0.5 text-xs text-emerald-300 hover:bg-emerald-950/60"
                        >
                          Post
                        </button>
                        <button
                          type="button"
                          onClick={() => action.mutate({ id: g.id, op: 'cancel' })}
                          className="rounded border border-rose-800 px-2 py-0.5 text-xs text-rose-300 hover:bg-rose-950/60"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>{t('page')} {page} ({total})</span>
        <div className="flex gap-2">
          <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="rounded border border-slate-700 px-2.5 py-1 disabled:opacity-40">
            {t('previous')}
          </button>
          <button type="button" disabled={page * 20 >= total} onClick={() => setPage((p) => p + 1)} className="rounded border border-slate-700 px-2.5 py-1 disabled:opacity-40">
            {t('next')}
          </button>
        </div>
      </div>
    </div>
  );
}
