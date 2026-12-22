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
  items: Array<{
    id: string;
    productId: string;
    quantity?: string | number;
    orderedQuantity?: string | number;
    receivedQuantity?: string | number;
  }>;
}

interface GrnLineInput {
  receivedQuantity: string;
  damagedQuantity: string;
}

export function GoodsReceiptsPage() {
  const t = useT();
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const canCreate = useHasPermission('receiving.create');
  const canPost = useHasPermission('receiving.post');

  const [tab, setTab] = useState<'grn' | 'quarantine'>('grn');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [resolveTarget, setResolveTarget] = useState<{ id: string; sku: string; quantity: string } | null>(null);
  const [resolveStatus, setResolveStatus] = useState<'claimed' | 'returned' | 'written_off'>('claimed');
  const [resolveNotes, setResolveNotes] = useState('');
  const [poId, setPoId] = useState('');
  const [lineInputs, setLineInputs] = useState<Record<string, GrnLineInput>>({});
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmOp, setConfirmOp] = useState<{ grn: GoodsReceiptRow; op: 'post' | 'cancel' } | null>(null);

  const grns = useQuery({
    queryKey: ['goods-receipts', page],
    queryFn: () => apiRequest<{ items: GoodsReceiptRow[]; total: number }>(`/api/v1/goods-receipts?page=${page}&limit=20`),
  });

  const quarantine = useQuery({
    queryKey: ['quarantine'],
    queryFn: () =>
      apiRequest<{
        items: Array<{
          id: string;
          warehouseCode: string;
          sku: string;
          productName: string;
          quantity: string;
          status: string;
          notes: string | null;
        }>;
      }>('/api/v1/quarantine'),
    enabled: tab === 'quarantine',
  });

  const resolveQuarantine = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/quarantine/${resolveTarget!.id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ status: resolveStatus, notes: resolveNotes.trim() || undefined }),
      }),
    onSuccess: () => {
      setResolveTarget(null);
      setResolveNotes('');
      pushToast('Quarantine record resolved', 'success');
      void qc.invalidateQueries({ queryKey: ['quarantine'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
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

  const poItems = poDetail.data?.items ?? [];

  function getLineValue(item: PurchaseOrderDetail['items'][number], index: number): GrnLineInput {
    const existing = lineInputs[item.id];
    if (existing) return existing;
    const ordered = Number(item.quantity ?? item.orderedQuantity ?? 0);
    const alreadyReceived = Number(item.receivedQuantity ?? 0);
    const remaining = Math.max(0, ordered - alreadyReceived);
    const defaultReceived = remaining > 0 ? String(index === 0 ? Math.min(remaining, 1) : 0) : '0';
    return { receivedQuantity: defaultReceived, damagedQuantity: '0' };
  }

  function updateLine(itemId: string, patch: Partial<GrnLineInput>, fallback: GrnLineInput) {
    setLineInputs((prev) => ({
      ...prev,
      [itemId]: { ...(prev[itemId] ?? fallback), ...patch },
    }));
  }

  const createGrn = useMutation({
    mutationFn: () => {
      if (!poDetail.data || poItems.length === 0) {
        throw new Error('Selected PO has no line items');
      }
      const payloadItems = poItems
        .map((item, idx) => {
          const val = getLineValue(item, idx);
          return {
            poItemId: item.id,
            receivedQuantity: String(Number(val.receivedQuantity || '0')),
            damagedQuantity: String(Number(val.damagedQuantity || '0')),
          };
        })
        .filter((i) => Number(i.receivedQuantity) > 0 || Number(i.damagedQuantity) > 0);
      if (payloadItems.length === 0) {
        throw new Error('Enter received or damaged quantity > 0 for at least one line item');
      }
      return apiRequest('/api/v1/goods-receipts', {
        method: 'POST',
        body: JSON.stringify({
          poId: poDetail.data.id,
          warehouseId: poDetail.data.warehouseId,
          receivedDate: new Date().toISOString().slice(0, 10),
          notes: notes.trim() || undefined,
          items: payloadItems,
        }),
      });
    },
    onSuccess: () => {
      setFormError(null);
      setDrawerOpen(false);
      setLineInputs({});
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
    if (!activePoId || poItems.length === 0) {
      setFormError('Select an approved PO with line items');
      return;
    }
    const vals = poItems.map((item, idx) => getLineValue(item, idx));
    const hasInvalid = vals.some(
      (v) =>
        !Number.isFinite(Number(v.receivedQuantity)) ||
        Number(v.receivedQuantity) < 0 ||
        !Number.isFinite(Number(v.damagedQuantity)) ||
        Number(v.damagedQuantity) < 0,
    );
    const hasPositive = vals.some((v) => Number(v.receivedQuantity) > 0 || Number(v.damagedQuantity) > 0);
    if (hasInvalid || !hasPositive) {
      setFormError('Enter non-negative quantities and at least one item with received or damaged quantity > 0');
      return;
    }
    createGrn.mutate();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">{t('navGoodsReceipts')}</h1>
          <div className="inline-flex rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setTab('grn')}
              className={`rounded-[var(--radius-sm)] px-2.5 py-1 font-medium ${tab === 'grn' ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]' : 'text-[var(--ink-muted)]'}`}
            >
              Goods Receipts
            </button>
            <button
              type="button"
              onClick={() => setTab('quarantine')}
              className={`rounded-[var(--radius-sm)] px-2.5 py-1 font-medium ${tab === 'quarantine' ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]' : 'text-[var(--ink-muted)]'}`}
            >
              Quarantine & Claims
            </button>
          </div>
        </div>
        {tab === 'grn' && canCreate && (
          <Button
            size="sm"
            onClick={() => {
              setFormError(null);
              setDrawerOpen(true);
            }}
          >
            + New GRN
          </Button>
        )}
      </div>

      {tab === 'grn' ? (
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
              g.status === 'recorded' && (canPost || canCreate) ? (
                <div className="inline-flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                  {canPost && (
                    <Button size="sm" variant="primary" onClick={() => setConfirmOp({ grn: g, op: 'post' })}>
                      Post
                    </Button>
                  )}
                  {canCreate && (
                    <Button size="sm" variant="danger" onClick={() => setConfirmOp({ grn: g, op: 'cancel' })}>
                      Cancel
                    </Button>
                  )}
                </div>
              ) : (
                <span className="text-xs text-[var(--ink-subtle)]">—</span>
              ),
          },
        ]}
      />
      ) : (
        <DataTable
          rows={quarantine.data?.items ?? []}
          rowKey={(q) => q.id}
          loading={quarantine.isLoading}
          error={quarantine.isError ? quarantine.error.message : null}
          onRetry={() => void quarantine.refetch()}
          columns={[
            {
              key: 'warehouse',
              header: t('warehouse'),
              render: (q) => <span className="text-[var(--ink-muted)]">{q.warehouseCode}</span>,
            },
            {
              key: 'sku',
              header: t('sku'),
              render: (q) => <span className="font-mono text-xs font-medium text-[var(--accent-primary)]">{q.sku}</span>,
            },
            {
              key: 'productName',
              header: t('product'),
              render: (q) => <span className="font-medium text-[var(--ink-primary)]">{q.productName}</span>,
            },
            {
              key: 'quantity',
              header: 'Damaged Qty',
              align: 'right',
              numeric: true,
              render: (q) => <span className="sf-tabular font-mono font-semibold text-[var(--status-danger-ink)]">{q.quantity}</span>,
            },
            {
              key: 'status',
              header: t('status'),
              render: (q) => <Badge variant={statusToBadgeVariant(q.status)}>{q.status}</Badge>,
            },
            {
              key: 'actions',
              header: t('actions'),
              align: 'right',
              render: (q) =>
                q.status === 'open' && canPost ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setResolveStatus('claimed');
                      setResolveNotes(q.notes ?? '');
                      setResolveTarget({ id: q.id, sku: q.sku, quantity: q.quantity });
                    }}
                  >
                    Resolve
                  </Button>
                ) : (
                  <span className="text-xs text-[var(--ink-subtle)]">—</span>
                ),
            },
          ]}
        />
      )}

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
          <Select
            label="Approved Purchase Order *"
            value={activePoId}
            onChange={(e) => {
              setPoId(e.target.value);
              setLineInputs({});
            }}
          >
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

          <div className="space-y-2">
            <div className="text-xs font-medium text-[var(--ink-primary)]">Line Items ({poItems.length})</div>
            {poDetail.isLoading ? (
              <p className="text-xs text-[var(--ink-muted)]">{t('loading')}</p>
            ) : poItems.length === 0 ? (
              <p className="text-xs text-[var(--ink-muted)]">No line items available for the selected PO.</p>
            ) : (
              <div className="space-y-2">
                {poItems.map((item, idx) => {
                  const val = getLineValue(item, idx);
                  const ordered = Number(item.quantity ?? item.orderedQuantity ?? 0);
                  const alreadyReceived = Number(item.receivedQuantity ?? 0);
                  const remaining = Math.max(0, ordered - alreadyReceived);
                  return (
                    <div
                      key={item.id}
                      className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-medium text-[var(--ink-primary)]">
                          Item #{idx + 1} ({item.productId.slice(0, 8)}…)
                        </span>
                        <span className="sf-tabular text-[var(--ink-muted)]">
                          Ordered: {ordered} / Remaining: {remaining}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <Input
                          type="number"
                          min="0"
                          step="any"
                          label={`${t('quantity')} *`}
                          value={val.receivedQuantity}
                          onChange={(e) => updateLine(item.id, { receivedQuantity: e.target.value }, val)}
                        />
                        <Input
                          type="number"
                          min="0"
                          step="any"
                          label="Damaged Qty"
                          value={val.damagedQuantity}
                          onChange={(e) => updateLine(item.id, { damagedQuantity: e.target.value }, val)}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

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

      <Drawer
        open={resolveTarget !== null}
        onClose={() => setResolveTarget(null)}
        title={resolveTarget ? `Resolve Quarantine — ${resolveTarget.sku} (${resolveTarget.quantity})` : 'Resolve Quarantine'}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setResolveTarget(null)}>
              {t('cancel')}
            </Button>
            <Button loading={resolveQuarantine.isPending} onClick={() => resolveQuarantine.mutate()}>
              Save Resolution
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <Select label="Resolution" value={resolveStatus} onChange={(e) => setResolveStatus(e.target.value as typeof resolveStatus)}>
            <option value="claimed">Claimed with Supplier</option>
            <option value="returned">Returned to Supplier</option>
            <option value="written_off">Written Off</option>
          </Select>
          <Input label="Notes" value={resolveNotes} onChange={(e) => setResolveNotes(e.target.value)} placeholder="Claim / RMA reference" />
        </div>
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
