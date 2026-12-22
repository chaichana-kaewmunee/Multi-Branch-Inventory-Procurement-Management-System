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
import { useHasPermission } from '../lib/auth';
import { useT } from '../lib/i18n';

interface TransferRow {
  id: string;
  documentNo: string;
  status: string;
  createdAt: string;
}

interface WarehouseRow { id: string; code: string; name: string; isActive: boolean }
interface ProductRow { id: string; sku: string; name: string; unitId: string; status: string }

export function TransfersPage() {
  const t = useT();
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const canCreate = useHasPermission('transfer.create');
  const canApprove = useHasPermission('transfer.approve');
  const canDispatch = useHasPermission('transfer.dispatch');
  const canReceive = useHasPermission('transfer.receive');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sourceWarehouseId, setSourceWarehouseId] = useState('');
  const [destinationWarehouseId, setDestinationWarehouseId] = useState('');
  const [transferItems, setTransferItems] = useState<Array<{ productId: string; qty: string }>>([
    { productId: '', qty: '1' },
  ]);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmOp, setConfirmOp] = useState<{ tr: TransferRow; op: 'submit' | 'approve' | 'dispatch' | 'receive' | 'cancel' } | null>(null);
  const [rejectTarget, setRejectTarget] = useState<TransferRow | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const transfers = useQuery({
    queryKey: ['transfers'],
    queryFn: () => apiRequest<{ items: TransferRow[] }>('/api/v1/transfers'),
  });

  const warehouses = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiRequest<WarehouseRow[]>('/api/v1/warehouses'),
    enabled: drawerOpen,
  });

  const products = useQuery({
    queryKey: ['products-all'],
    queryFn: () => apiRequest<{ items: ProductRow[] }>('/api/v1/products?limit=100'),
    enabled: drawerOpen,
  });

  const warehouseList = (warehouses.data ?? []).filter((w) => w.isActive);
  const productList = (products.data?.items ?? []).filter((p) => p.status === 'active');

  const createTransfer = useMutation({
    mutationFn: () => {
      const src = sourceWarehouseId || warehouseList[0]?.id || '';
      const dst = destinationWarehouseId || warehouseList[1]?.id || warehouseList[0]?.id || '';
      const itemsPayload = transferItems.map((row) => {
        const prod = productList.find((p) => p.id === (row.productId || productList[0]?.id));
        if (!prod) throw new Error('Select a product');
        return {
          productId: prod.id,
          quantity: String(Number(row.qty)),
          unitId: prod.unitId,
        };
      });
      return apiRequest('/api/v1/transfers', {
        method: 'POST',
        body: JSON.stringify({
          sourceWarehouseId: src,
          destinationWarehouseId: dst,
          items: itemsPayload,
        }),
      });
    },
    onSuccess: () => {
      setFormError(null);
      setDrawerOpen(false);
      setTransferItems([{ productId: '', qty: '1' }]);
      pushToast('Draft stock transfer created', 'success');
      void qc.invalidateQueries({ queryKey: ['transfers'] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : err instanceof Error ? err.message : t('errorGeneric'));
    },
  });

  const action = useMutation({
    mutationFn: ({ id, op }: { id: string; op: 'submit' | 'approve' | 'dispatch' | 'receive' | 'cancel' }) =>
      apiRequest(`/api/v1/transfers/${id}/${op}`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: (_data, vars) => {
      setConfirmOp(null);
      pushToast(`Transfer ${vars.op} succeeded`, 'success');
      void qc.invalidateQueries({ queryKey: ['transfers'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
  });

  const rejectTransfer = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiRequest(`/api/v1/transfers/${id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
    onSuccess: () => {
      setRejectTarget(null);
      setRejectReason('');
      setRejectError(null);
      pushToast('Transfer rejected', 'success');
      void qc.invalidateQueries({ queryKey: ['transfers'] });
    },
    onError: (err) => {
      setRejectError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const src = sourceWarehouseId || warehouseList[0]?.id || '';
    const dst = destinationWarehouseId || warehouseList[1]?.id || warehouseList[0]?.id || '';
    if (!src || !dst || src === dst) {
      setFormError('Source and destination warehouses must be different');
      return;
    }
    if (transferItems.length === 0 || transferItems.some((row) => !Number.isFinite(Number(row.qty)) || Number(row.qty) <= 0)) {
      setFormError('Each item requires quantity > 0');
      return;
    }
    createTransfer.mutate();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">{t('navTransfers')}</h1>
        {canCreate && (
          <Button
            size="sm"
            onClick={() => {
              setFormError(null);
              setDrawerOpen(true);
            }}
          >
            + New Transfer
          </Button>
        )}
      </div>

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
              <div className="inline-flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                {tr.status === 'draft' && canCreate && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => setConfirmOp({ tr, op: 'submit' })}>
                      Submit
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => setConfirmOp({ tr, op: 'cancel' })}>
                      Cancel
                    </Button>
                  </>
                )}
                {tr.status === 'submitted' && (
                  <>
                    {canApprove && (
                      <>
                        <Button size="sm" variant="primary" onClick={() => setConfirmOp({ tr, op: 'approve' })}>
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => {
                            setRejectReason('');
                            setRejectError(null);
                            setRejectTarget(tr);
                          }}
                        >
                          Reject
                        </Button>
                      </>
                    )}
                    {canCreate && (
                      <Button size="sm" variant="danger" onClick={() => setConfirmOp({ tr, op: 'cancel' })}>
                        Cancel
                      </Button>
                    )}
                  </>
                )}
                {tr.status === 'approved' && (
                  <>
                    {canDispatch && (
                      <Button size="sm" variant="primary" onClick={() => setConfirmOp({ tr, op: 'dispatch' })}>
                        Dispatch
                      </Button>
                    )}
                    {canCreate && (
                      <Button size="sm" variant="danger" onClick={() => setConfirmOp({ tr, op: 'cancel' })}>
                        Cancel
                      </Button>
                    )}
                  </>
                )}
                {tr.status === 'dispatched' && canReceive && (
                  <Button size="sm" variant="primary" onClick={() => setConfirmOp({ tr, op: 'receive' })}>
                    Receive
                  </Button>
                )}
              </div>
            ),
          },
        ]}
      />

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="New Stock Transfer"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDrawerOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="transfer-form" loading={createTransfer.isPending}>
              Create Draft Transfer
            </Button>
          </div>
        }
      >
        <form id="transfer-form" onSubmit={handleSubmit} className="space-y-4">
          <Select
            label="Source Warehouse *"
            value={sourceWarehouseId || warehouseList[0]?.id || ''}
            onChange={(e) => setSourceWarehouseId(e.target.value)}
          >
            {warehouseList.map((w) => (
              <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
            ))}
          </Select>
          <Select
            label="Destination Warehouse *"
            value={destinationWarehouseId || warehouseList[1]?.id || warehouseList[0]?.id || ''}
            onChange={(e) => setDestinationWarehouseId(e.target.value)}
          >
            {warehouseList.map((w) => (
              <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
            ))}
          </Select>
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--ink-secondary)]">Line Items ({transferItems.length})</span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setTransferItems((prev) => [...prev, { productId: '', qty: '1' }])}
              >
                + Add Item
              </Button>
            </div>
            {transferItems.map((row, idx) => (
              <div key={idx} className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-hairline)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--ink-muted)]">Item #{idx + 1}</span>
                  {transferItems.length > 1 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      onClick={() => setTransferItems((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      Remove
                    </Button>
                  )}
                </div>
                <Select
                  label={`${t('product')} *`}
                  value={row.productId || productList[0]?.id || ''}
                  onChange={(e) =>
                    setTransferItems((prev) => prev.map((it, i) => (i === idx ? { ...it, productId: e.target.value } : it)))
                  }
                >
                  {productList.map((p) => (
                    <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                  ))}
                </Select>
                <Input
                  type="number"
                  min="1"
                  label={`${t('quantity')} *`}
                  value={row.qty}
                  onChange={(e) =>
                    setTransferItems((prev) => prev.map((it, i) => (i === idx ? { ...it, qty: e.target.value } : it)))
                  }
                />
              </div>
            ))}
          </div>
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

      <Drawer
        open={rejectTarget !== null}
        onClose={() => setRejectTarget(null)}
        title={rejectTarget ? `Reject ${rejectTarget.documentNo}` : 'Reject Transfer'}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRejectTarget(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="danger"
              loading={rejectTransfer.isPending}
              onClick={() => {
                if (!rejectTarget) return;
                if (!rejectReason.trim()) {
                  setRejectError('Rejection reason is required');
                  return;
                }
                rejectTransfer.mutate({ id: rejectTarget.id, reason: rejectReason.trim() });
              }}
            >
              Reject Transfer
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <Input
            label="Rejection Reason *"
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Explain why this transfer is rejected"
          />
          {rejectError && (
            <div
              role="alert"
              className="rounded-[var(--radius-md)] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-ink)]"
            >
              {rejectError}
            </div>
          )}
        </div>
      </Drawer>

      <DocumentDetailDrawer
        open={selectedId !== null}
        onClose={() => setSelectedId(null)}
        title={t('navTransfers')}
        endpoint={selectedId ? `/api/v1/transfers/${selectedId}` : null}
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
