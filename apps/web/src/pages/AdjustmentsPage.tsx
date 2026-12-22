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

interface WarehouseRow { id: string; code: string; name: string; isActive: boolean }
interface ProductRow { id: string; sku: string; name: string; status: string }
interface CreatedAdjustment {
  id: string;
  documentNo?: string;
  status: string;
  reason: string;
  warehouseId: string;
  createdAt?: string;
}

export function AdjustmentsPage() {
  const t = useT();
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const canCreate = useHasPermission('inventory.adjust.create');
  const canApprove = useHasPermission('inventory.adjust.approve');
  const canPost = useHasPermission('inventory.adjust.post');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmOp, setConfirmOp] = useState<{ adj: CreatedAdjustment; op: 'submit' | 'approve' | 'post' | 'cancel' } | null>(null);
  const [rejectTarget, setRejectTarget] = useState<CreatedAdjustment | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [warehouseId, setWarehouseId] = useState('');
  const [adjItems, setAdjItems] = useState<Array<{ productId: string; quantityChange: string }>>([
    { productId: '', quantityChange: '1' },
  ]);
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const adjustments = useQuery({
    queryKey: ['adjustments'],
    queryFn: () => apiRequest<{ items: CreatedAdjustment[] }>('/api/v1/adjustments'),
  });
  const recent = adjustments.data?.items ?? [];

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

  const createAdj = useMutation({
    mutationFn: () =>
      apiRequest<CreatedAdjustment>('/api/v1/adjustments', {
        method: 'POST',
        body: JSON.stringify({
          warehouseId: warehouseId || warehouseList[0]?.id,
          reason: reason.trim(),
          items: adjItems.map((row) => ({
            productId: row.productId || productList[0]?.id,
            quantityChange: Number(row.quantityChange),
            reason: reason.trim(),
          })),
        }),
      }),
    onSuccess: () => {
      setFormError(null);
      setDrawerOpen(false);
      setReason('');
      setAdjItems([{ productId: '', quantityChange: '1' }]);
      pushToast('Stock adjustment draft created', 'success');
      void qc.invalidateQueries({ queryKey: ['adjustments'] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const actionAdj = useMutation({
    mutationFn: ({ id, op }: { id: string; op: 'submit' | 'approve' | 'post' | 'cancel' }) =>
      apiRequest(`/api/v1/adjustments/${id}/${op}`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: (_data, vars) => {
      setConfirmOp(null);
      pushToast(`Adjustment ${vars.op} succeeded`, 'success');
      void qc.invalidateQueries({ queryKey: ['adjustments'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
  });

  const rejectAdj = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiRequest(`/api/v1/adjustments/${id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
    onSuccess: () => {
      setRejectTarget(null);
      setRejectReason('');
      setRejectError(null);
      pushToast('Adjustment rejected', 'success');
      void qc.invalidateQueries({ queryKey: ['adjustments'] });
    },
    onError: (err) => {
      setRejectError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (
      !reason.trim() ||
      adjItems.length === 0 ||
      adjItems.some((row) => !Number.isFinite(Number(row.quantityChange)) || Number(row.quantityChange) === 0)
    ) {
      setFormError('Non-zero quantity change for each item and reason are required');
      return;
    }
    createAdj.mutate();
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">
            {t('navAdjustments')}
          </h1>
          <p className="text-xs text-[var(--ink-muted)]">{t('adjustmentsSubtitle')}</p>
        </div>
        {canCreate && (
          <Button
            size="sm"
            onClick={() => {
              setFormError(null);
              setDrawerOpen(true);
            }}
          >
            + New Adjustment
          </Button>
        )}
      </div>

      <DataTable
        rows={recent}
        rowKey={(r) => r.id}
        onRowClick={(r) => setSelectedId(r.id)}
        loading={adjustments.isLoading}
        error={adjustments.isError ? adjustments.error.message : null}
        onRetry={() => void adjustments.refetch()}
        columns={[
          {
            key: 'id',
            header: 'Doc / ID',
            render: (r) => (
              <span className="font-mono text-xs font-medium text-[var(--accent-primary)]">
                {r.documentNo ?? `${r.id.slice(0, 8)}…`}
              </span>
            ),
          },
          {
            key: 'reason',
            header: t('reasonLabel'),
            render: (r) => <span className="text-[var(--ink-primary)]">{r.reason}</span>,
          },
          {
            key: 'status',
            header: t('status'),
            render: (r) => <Badge variant={statusToBadgeVariant(r.status)}>{r.status}</Badge>,
          },
          {
            key: 'actions',
            header: t('actions'),
            align: 'right',
            render: (r) => (
              <div className="inline-flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                {r.status === 'draft' && canCreate && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => setConfirmOp({ adj: r, op: 'submit' })}>
                      Submit
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => setConfirmOp({ adj: r, op: 'cancel' })}>
                      Cancel
                    </Button>
                  </>
                )}
                {r.status === 'submitted' && (
                  <>
                    {canApprove && (
                      <>
                        <Button size="sm" variant="primary" onClick={() => setConfirmOp({ adj: r, op: 'approve' })}>
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => {
                            setRejectReason('');
                            setRejectError(null);
                            setRejectTarget(r);
                          }}
                        >
                          Reject
                        </Button>
                      </>
                    )}
                    {canCreate && (
                      <Button size="sm" variant="danger" onClick={() => setConfirmOp({ adj: r, op: 'cancel' })}>
                        Cancel
                      </Button>
                    )}
                  </>
                )}
                {r.status === 'approved' && canPost && (
                  <Button size="sm" variant="primary" onClick={() => setConfirmOp({ adj: r, op: 'post' })}>
                    Post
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
        title={t('navAdjustments')}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDrawerOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="adjustment-form" loading={createAdj.isPending}>
              Create Draft
            </Button>
          </div>
        }
      >
        <form id="adjustment-form" onSubmit={handleSubmit} className="space-y-4">
          <Select label={t('warehouse')} value={warehouseId || warehouseList[0]?.id || ''} onChange={(e) => setWarehouseId(e.target.value)}>
            {warehouseList.map((w) => (
              <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
            ))}
          </Select>
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--ink-secondary)]">Line Items ({adjItems.length})</span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setAdjItems((prev) => [...prev, { productId: '', quantityChange: '1' }])}
              >
                + Add Item
              </Button>
            </div>
            {adjItems.map((row, idx) => (
              <div key={idx} className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-hairline)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--ink-muted)]">Item #{idx + 1}</span>
                  {adjItems.length > 1 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      onClick={() => setAdjItems((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      Remove
                    </Button>
                  )}
                </div>
                <Select
                  label={t('product')}
                  value={row.productId || productList[0]?.id || ''}
                  onChange={(e) =>
                    setAdjItems((prev) => prev.map((it, i) => (i === idx ? { ...it, productId: e.target.value } : it)))
                  }
                >
                  {productList.map((p) => (
                    <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                  ))}
                </Select>
                <Input
                  type="number"
                  step="1"
                  label={`${t('quantity')} (+ / -)`}
                  helperText="Use positive to add stock, negative to deduct stock"
                  value={row.quantityChange}
                  onChange={(e) =>
                    setAdjItems((prev) =>
                      prev.map((it, i) => (i === idx ? { ...it, quantityChange: e.target.value } : it)),
                    )
                  }
                />
              </div>
            ))}
          </div>
          <Input
            label={`${t('reasonLabel')} *`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t('reasonPlaceholder')}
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
        open={rejectTarget !== null}
        onClose={() => setRejectTarget(null)}
        title={rejectTarget ? `Reject ${rejectTarget.documentNo ?? rejectTarget.id.slice(0, 8)}` : 'Reject Adjustment'}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRejectTarget(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="danger"
              loading={rejectAdj.isPending}
              onClick={() => {
                if (!rejectTarget) return;
                if (!rejectReason.trim()) {
                  setRejectError('Rejection reason is required');
                  return;
                }
                rejectAdj.mutate({ id: rejectTarget.id, reason: rejectReason.trim() });
              }}
            >
              Reject Adjustment
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <Input
            label="Rejection Reason *"
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Explain why this adjustment is rejected"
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
        title={t('navAdjustments')}
        endpoint={selectedId ? `/api/v1/adjustments/${selectedId}` : null}
      />

      <ConfirmDialog
        open={confirmOp !== null}
        title={confirmOp ? `${confirmOp.op.toUpperCase()} Stock Adjustment` : ''}
        description={confirmOp ? `${confirmOp.adj.documentNo ?? confirmOp.adj.id.slice(0, 8)} — ${confirmOp.adj.reason}` : ''}
        confirmLabel={confirmOp ? confirmOp.op : t('confirm')}
        loading={actionAdj.isPending}
        onCancel={() => setConfirmOp(null)}
        onConfirm={() => {
          if (confirmOp) actionAdj.mutate({ id: confirmOp.adj.id, op: confirmOp.op });
        }}
      />
    </section>
  );
}
