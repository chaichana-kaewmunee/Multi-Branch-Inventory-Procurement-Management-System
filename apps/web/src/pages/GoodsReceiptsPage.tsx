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
      <h1 className="text-xl font-semibold text-[var(--ink-primary)]">{t('navGoodsReceipts')}</h1>

      {actionError && (
        <div className="rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-ink)]">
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
        <div className="overflow-x-auto rounded-xl border border-[var(--border-hairline)]">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-xs text-[var(--ink-muted)]">
              <tr>
                <th className="px-4 py-2.5">Doc No</th>
                <th className="px-4 py-2.5">{t('status')}</th>
                <th className="px-4 py-2.5">Received At</th>
                <th className="px-4 py-2.5 text-right">{t('actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {items.map((g) => (
                <tr key={g.id} className="hover:bg-[var(--bg-surface-hover)]">
                  <td className="px-4 py-2.5 font-mono text-xs text-[var(--accent-primary)] font-medium">{g.documentNo}</td>
                  <td className="px-4 py-2.5">
                    <span className="rounded-full bg-[var(--bg-surface-subtle)] px-2 py-0.5 text-xs text-[var(--ink-primary)]">{g.status}</span>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-[var(--ink-muted)]">{new Date(g.receivedAt).toLocaleDateString()}</td>
                  <td className="px-4 py-2.5 text-right">
                    {g.status === 'recorded' && (
                      <div className="inline-flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => action.mutate({ id: g.id, op: 'post' })}
                          className="rounded border border-[var(--status-success-border)] px-2.5 py-1 text-xs font-medium text-[var(--status-success-ink)] hover:bg-[var(--status-success-bg)]"
                        >
                          Post
                        </button>
                        <button
                          type="button"
                          onClick={() => action.mutate({ id: g.id, op: 'cancel' })}
                          className="rounded border border-[var(--status-danger-border)] px-2 py-0.5 text-xs text-[var(--status-danger-ink)] font-medium hover:bg-[var(--status-danger-bg)]"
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
