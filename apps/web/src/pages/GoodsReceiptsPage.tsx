import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, ConfirmDialog, DataTable, statusToBadgeVariant, useToastStore } from '../components/ui';
import { DocumentDetailDrawer } from '../components/DocumentDetailDrawer';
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
  const pushToast = useToastStore((s) => s.push);

  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmOp, setConfirmOp] = useState<{ grn: GoodsReceiptRow; op: 'post' | 'cancel' } | null>(null);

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
    onSuccess: (_data, vars) => {
      setConfirmOp(null);
      pushToast(`GRN ${vars.op} succeeded`, 'success');
      void qc.invalidateQueries({ queryKey: ['goods-receipts'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
  });

  return (
    <div className="space-y-4">
      <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">{t('navGoodsReceipts')}</h1>

      <DataTable
        rows={grns.data?.items ?? []}
        rowKey={(g) => g.id}
        onRowClick={(g) => setSelectedId(g.id)}
        loading={grns.isLoading}
        error={grns.isError ? grns.error.message : null}
        onRetry={() => void grns.refetch()}
        pagination={{ page, limit: 20, total: grns.data?.total ?? 0, onPageChange: setPage }}
        columns={[
          {
            key: 'documentNo',
            header: 'Doc No',
            render: (g) => <span className="font-mono text-xs font-medium text-[var(--accent-primary)]">{g.documentNo}</span>,
          },
          {
            key: 'status',
            header: t('status'),
            render: (g) => <Badge variant={statusToBadgeVariant(g.status)}>{g.status}</Badge>,
          },
          {
            key: 'receivedAt',
            header: 'Received At',
            render: (g) => <span className="sf-tabular text-xs text-[var(--ink-muted)]">{new Date(g.receivedAt).toLocaleDateString()}</span>,
          },
          {
            key: 'actions',
            header: t('actions'),
            align: 'right',
            render: (g) =>
              g.status === 'recorded' ? (
                <div className="inline-flex gap-1.5">
                  <Button size="sm" variant="primary" onClick={() => setConfirmOp({ grn: g, op: 'post' })}>
                    Post
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => setConfirmOp({ grn: g, op: 'cancel' })}>
                    Cancel
                  </Button>
                </div>
              ) : (
                <span className="text-xs text-[var(--ink-subtle)]">—</span>
              ),
          },
        ]}
      />

      <DocumentDetailDrawer
        open={selectedId !== null}
        onClose={() => setSelectedId(null)}
        title={t('navGoodsReceipts')}
        endpoint={selectedId ? `/api/v1/goods-receipts/${selectedId}` : null}
      />

      <ConfirmDialog
        open={confirmOp !== null}
        title={confirmOp ? `${confirmOp.op.toUpperCase()} Goods Receipt` : ''}
        description={confirmOp ? confirmOp.grn.documentNo : ''}
        confirmLabel={confirmOp ? confirmOp.op : t('confirm')}
        loading={action.isPending}
        onCancel={() => setConfirmOp(null)}
        onConfirm={() => {
          if (confirmOp) action.mutate({ id: confirmOp.grn.id, op: confirmOp.op });
        }}
      />
    </div>
  );
}
