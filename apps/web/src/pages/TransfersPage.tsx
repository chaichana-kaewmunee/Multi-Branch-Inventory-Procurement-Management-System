import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, ConfirmDialog, DataTable, statusToBadgeVariant, useToastStore } from '../components/ui';
import { DocumentDetailDrawer } from '../components/DocumentDetailDrawer';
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
  const pushToast = useToastStore((s) => s.push);

  const [confirmOp, setConfirmOp] = useState<{ tr: TransferRow; op: 'dispatch' | 'receive' | 'cancel' } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const transfers = useQuery({
    queryKey: ['transfers'],
    queryFn: () => apiRequest<{ items: TransferRow[] }>('/inventory/transfers'),
  });

  const action = useMutation({
    mutationFn: ({ id, op }: { id: string; op: 'dispatch' | 'receive' | 'cancel' }) =>
      apiRequest(`/inventory/transfers/${id}/${op}`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: (_data, vars) => {
      setConfirmOp(null);
      pushToast(`Transfer ${vars.op} succeeded`, 'success');
      void qc.invalidateQueries({ queryKey: ['transfers'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
  });

  return (
    <div className="space-y-4">
      <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">{t('navTransfers')}</h1>

      <DataTable
        rows={transfers.data?.items ?? []}
        rowKey={(tr) => tr.id}
        onRowClick={(tr) => setSelectedId(tr.id)}
        loading={transfers.isLoading}
        error={transfers.isError ? transfers.error.message : null}
        onRetry={() => void transfers.refetch()}
        columns={[
          {
            key: 'documentNo',
            header: 'Doc No',
            render: (tr) => <span className="font-mono text-xs font-medium text-[var(--accent-primary)]">{tr.documentNo}</span>,
          },
          {
            key: 'status',
            header: t('status'),
            render: (tr) => <Badge variant={statusToBadgeVariant(tr.status)}>{tr.status}</Badge>,
          },
          {
            key: 'createdAt',
            header: t('createdAt'),
            render: (tr) => <span className="sf-tabular text-xs text-[var(--ink-muted)]">{new Date(tr.createdAt).toLocaleDateString()}</span>,
          },
          {
            key: 'actions',
            header: t('actions'),
            align: 'right',
            render: (tr) => (
              <div className="inline-flex gap-1.5">
                {tr.status === 'draft' && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => setConfirmOp({ tr, op: 'dispatch' })}>
                      Dispatch
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => setConfirmOp({ tr, op: 'cancel' })}>
                      Cancel
                    </Button>
                  </>
                )}
                {tr.status === 'dispatched' && (
                  <Button size="sm" variant="primary" onClick={() => setConfirmOp({ tr, op: 'receive' })}>
                    Receive
                  </Button>
                )}
              </div>
            ),
          },
        ]}
      />

      <DocumentDetailDrawer
        open={selectedId !== null}
        onClose={() => setSelectedId(null)}
        title={t('navTransfers')}
        endpoint={selectedId ? `/inventory/transfers/${selectedId}` : null}
      />

      <ConfirmDialog
        open={confirmOp !== null}
        title={confirmOp ? `${confirmOp.op.toUpperCase()} Stock Transfer` : ''}
        description={confirmOp ? confirmOp.tr.documentNo : ''}
        confirmLabel={confirmOp ? confirmOp.op : t('confirm')}
        loading={action.isPending}
        onCancel={() => setConfirmOp(null)}
        onConfirm={() => {
          if (confirmOp) action.mutate({ id: confirmOp.tr.id, op: confirmOp.op });
        }}
      />
    </div>
  );
}
