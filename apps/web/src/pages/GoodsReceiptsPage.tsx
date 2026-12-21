import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DocumentDetailDrawer } from '../components/DocumentDetailDrawer';
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  Drawer,
  Input,
  Select,
  statusToBadgeVariant,
  useToastStore,
} from '../components/ui';
import { apiRequest, ApiClientError } from '../lib/api';
import { useT } from '../lib/i18n';

interface GoodsReceiptRow {
  id: string;
  documentNo: string;
  status: string;
  receivedAt: string;
}

interface PurchaseOrderSummary {
  id: string;
  documentNo: string;
  status: string;
  warehouseId: string;
}

interface PurchaseOrderDetail {
  id: string;
  warehouseId: string;
  items: Array<{ id: string; productId: string; orderedQuantity: string | number }>;
}

export function GoodsReceiptsPage() {
  const t = useT();
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [poId, setPoId] = useState('');
  const [receivedQty, setReceivedQty] = useState('1');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmOp, setConfirmOp] = useState<{ grn: GoodsReceiptRow; op: 'post' | 'cancel' } | null>(null);

  const grns = useQuery({
    queryKey: ['goods-receipts', page],
    queryFn: () => apiRequest<{ items: GoodsReceiptRow[]; total: number }>(`/api/v1/goods-receipts?page=${page}&limit=20`),
  });

  const approvedPos = useQuery({
    queryKey: ['purchase-orders', 'receivable-for-grn'],
    queryFn: async () => {
      const [approved, partial] = await Promise.all([
        apiRequest<{ items: PurchaseOrderSummary[] }>('/api/v1/purchase-orders?status=approved&limit=50'),
        apiRequest<{ items: PurchaseOrderSummary[] }>('/api/v1/purchase-orders?status=partially_received&limit=50'),
      ]);
      return { items: [...approved.items, ...partial.items] };
    },
    enabled: drawerOpen,
  });

  const poList = approvedPos.data?.items ?? [];
  const activePoId = poId || poList[0]?.id || '';

  const poDetail = useQuery({
    queryKey: ['purchase-order-detail', activePoId],
    queryFn: () => apiRequest<PurchaseOrderDetail>(`/api/v1/purchase-orders/${activePoId}`),
    enabled: drawerOpen && Boolean(activePoId),
  });

  const createGrn = useMutation({
    mutationFn: () => {
      const firstItem = poDetail.data?.items?.[0];
      if (!poDetail.data || !firstItem) {
        throw new Error('Selected PO has no line items');
      }
      return apiRequest('/api/v1/goods-receipts', {
        method: 'POST',
        body: JSON.stringify({
          poId: poDetail.data.id,
          warehouseId: poDetail.data.warehouseId,
          receivedDate: new Date().toISOString().slice(0, 10),
          notes: notes.trim() || undefined,
          items: [
            {
              poItemId: firstItem.id,
              receivedQuantity: String(Number(receivedQty)),
              damagedQuantity: '0',
            },
          ],
        }),
      });
    },
    onSuccess: () => {
      setFormError(null);
      setDrawerOpen(false);
      setNotes('');
      pushToast('Goods receipt created', 'success');
      void qc.invalidateQueries({ queryKey: ['goods-receipts'] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : err instanceof Error ? err.message : t('errorGeneric'));
    },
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

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activePoId || Number(receivedQty) <= 0) {
      setFormError('Select an approved PO and enter received quantity > 0');
      return;
    }
    createGrn.mutate();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">{t('navGoodsReceipts')}</h1>
        <Button
          size="sm"
          onClick={() => {
            setFormError(null);
            setDrawerOpen(true);
          }}
        >
          + New GRN
        </Button>
      </div>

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
                <div className="inline-flex gap-1.5" onClick={(e) => e.stopPropagation()}>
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

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="New Goods Receipt (GRN)"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDrawerOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="grn-form" loading={createGrn.isPending}>
              Create GRN
            </Button>
          </div>
        }
      >
        <form id="grn-form" onSubmit={handleSubmit} className="space-y-4">
          <Select label="Approved Purchase Order *" value={activePoId} onChange={(e) => setPoId(e.target.value)}>
            {poList.length === 0 ? (
              <option value="">No approved POs available</option>
            ) : (
              poList.map((po) => (
                <option key={po.id} value={po.id}>
                  {po.documentNo}
                </option>
              ))
            )}
          </Select>
          <Input
            type="number"
            min="1"
            label={`${t('quantity')} *`}
            value={receivedQty}
            onChange={(e) => setReceivedQty(e.target.value)}
          />
          <Input
            label="Notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Delivery note / remarks"
          />
          {formError && (
            <div
              role="alert"
              className="rounded-[var(--radius-md)] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-ink)]"
            >
              {formError}
            </div>
          )}
        </form>
      </Drawer>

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
