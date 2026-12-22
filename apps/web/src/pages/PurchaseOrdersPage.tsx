import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
import { DocumentDetailDrawer } from '../components/DocumentDetailDrawer';
import { apiRequest, ApiClientError } from '../lib/api';
import { useHasPermission } from '../lib/auth';
import { useT } from '../lib/i18n';

interface PurchaseOrderRow {
  id: string;
  documentNo: string;
  status: string;
  expectedDate: string | null;
  createdAt: string;
}

interface SupplierRow { id: string; name: string; isActive: boolean }
interface WarehouseRow { id: string; code: string; name: string; isActive: boolean }
interface ProductRow { id: string; sku: string; name: string; status: string }

export function PurchaseOrdersPage() {
  const t = useT();
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const canCreate = useHasPermission('purchase.create');
  const canUpdate = useHasPermission('purchase.update');
  const canApprove = useHasPermission('purchase.approve');

  const [tab, setTab] = useState<'po' | 'pr'>('po');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [prDrawerOpen, setPrDrawerOpen] = useState(false);
  const [prWarehouseId, setPrWarehouseId] = useState('');
  const [prReason, setPrReason] = useState('');
  const [prNeededBy, setPrNeededBy] = useState('');
  const [prItems, setPrItems] = useState<Array<{ productId: string; quantity: string; estimatedUnitCost: string }>>([
    { productId: '', quantity: '10', estimatedUnitCost: '0' },
  ]);
  const [prError, setPrError] = useState<string | null>(null);
  const [convertPrId, setConvertPrId] = useState<string | null>(null);
  const [convertSupplierId, setConvertSupplierId] = useState('');
  const [selectedPrId, setSelectedPrId] = useState<string | null>(null);
  const [editingPoId, setEditingPoId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmOp, setConfirmOp] = useState<{ po: PurchaseOrderRow; action: 'submit' | 'approve' | 'cancel' } | null>(null);
  const [rejectTarget, setRejectTarget] = useState<PurchaseOrderRow | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [supplierId, setSupplierId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [expectedDate, setExpectedDate] = useState('');
  const [poItems, setPoItems] = useState<Array<{ productId: string; orderedQuantity: string; unitCost: string }>>([
    { productId: '', orderedQuantity: '10', unitCost: '100' },
  ]);
  const [formError, setFormError] = useState<string | null>(null);

  const params = new URLSearchParams({ page: String(page), limit: '20' });
  if (status) params.set('status', status);

  const pos = useQuery({
    queryKey: ['purchase-orders', status, page],
    queryFn: () => apiRequest<{ items: PurchaseOrderRow[]; total: number }>(`/api/v1/purchase-orders?${params.toString()}`),
  });

  const suppliers = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => apiRequest<{ items: SupplierRow[] } | SupplierRow[]>('/api/v1/suppliers'),
    enabled: drawerOpen || convertPrId !== null,
  });

  const warehouses = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiRequest<WarehouseRow[]>('/api/v1/warehouses'),
    enabled: drawerOpen || prDrawerOpen,
  });

  const products = useQuery({
    queryKey: ['products-all'],
    queryFn: () => apiRequest<{ items: ProductRow[] }>('/api/v1/products?limit=100'),
    enabled: drawerOpen || prDrawerOpen,
  });

  const prs = useQuery({
    queryKey: ['purchase-requisitions'],
    queryFn: () =>
      apiRequest<{
        items: Array<{ id: string; documentNo: string; status: string; reason: string; createdAt: string }>;
      }>('/api/v1/purchase-requisitions'),
    enabled: tab === 'pr',
  });

  const createPr = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/purchase-requisitions', {
        method: 'POST',
        body: JSON.stringify({
          warehouseId: prWarehouseId || warehouseList[0]?.id,
          reason: prReason.trim(),
          neededByDate: prNeededBy || undefined,
          items: prItems.map((r) => ({
            productId: r.productId || productList[0]?.id,
            quantity: Number(r.quantity),
            estimatedUnitCost: Number(r.estimatedUnitCost || '0'),
          })),
        }),
      }),
    onSuccess: () => {
      setPrDrawerOpen(false);
      setPrReason('');
      setPrNeededBy('');
      setPrError(null);
      pushToast('Purchase requisition created', 'success');
      void qc.invalidateQueries({ queryKey: ['purchase-requisitions'] });
    },
    onError: (err) => {
      setPrError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const prAction = useMutation({
    mutationFn: ({ id, op }: { id: string; op: 'submit' | 'approve' | 'reject' }) =>
      apiRequest(`/api/v1/purchase-requisitions/${id}/${op}`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: (_d, vars) => {
      pushToast(`PR ${vars.op} succeeded`, 'success');
      void qc.invalidateQueries({ queryKey: ['purchase-requisitions'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
  });

  const convertPr = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/purchase-requisitions/${convertPrId}/convert-to-po`, {
        method: 'POST',
        body: JSON.stringify({ supplierId: convertSupplierId || supplierList[0]?.id }),
      }),
    onSuccess: () => {
      setConvertPrId(null);
      pushToast('Converted PR to Draft PO', 'success');
      setTab('po');
      void qc.invalidateQueries({ queryKey: ['purchase-requisitions'] });
      void qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
  });

  const supplierList = (Array.isArray(suppliers.data) ? suppliers.data : (suppliers.data?.items ?? [])).filter((s) => s.isActive);
  const warehouseList = (warehouses.data ?? []).filter((w) => w.isActive);
  const productList = (products.data?.items ?? []).filter((p) => p.status === 'active');

  const savePo = useMutation({
    mutationFn: () => {
      const payload = {
        supplierId: supplierId || supplierList[0]?.id,
        warehouseId: warehouseId || warehouseList[0]?.id,
        expectedDate: expectedDate || undefined,
        items: poItems.map((row) => ({
          productId: row.productId || productList[0]?.id,
          orderedQuantity: Number(row.orderedQuantity),
          unitCost: Number(row.unitCost),
        })),
      };
      if (editingPoId) {
        return apiRequest(`/api/v1/purchase-orders/${editingPoId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiRequest('/api/v1/purchase-orders', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      setFormError(null);
      setDrawerOpen(false);
      setEditingPoId(null);
      setExpectedDate('');
      setPoItems([{ productId: '', orderedQuantity: '10', unitCost: '100' }]);
      pushToast(editingPoId ? 'Draft PO updated' : 'Draft PO created', 'success');
      void qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  async function startEditPo(po: PurchaseOrderRow) {
    setFormError(null);
    setEditingPoId(po.id);
    setDrawerOpen(true);
    try {
      const detail = await apiRequest<{
        supplierId: string;
        warehouseId: string;
        expectedDate: string | null;
        items: Array<{ productId: string; quantity: string; unitCost: string }>;
      }>(`/api/v1/purchase-orders/${po.id}`);
      setSupplierId(detail.supplierId);
      setWarehouseId(detail.warehouseId);
      setExpectedDate(detail.expectedDate ? detail.expectedDate.slice(0, 10) : '');
      setPoItems(
        detail.items.length > 0
          ? detail.items.map((it) => ({
              productId: it.productId,
              orderedQuantity: String(it.quantity),
              unitCost: String(it.unitCost),
            }))
          : [{ productId: '', orderedQuantity: '10', unitCost: '100' }],
      );
    } catch (err) {
      setFormError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    }
  }

  const transition = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'submit' | 'approve' | 'cancel' }) =>
      apiRequest(`/api/v1/purchase-orders/${id}/${action}`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: (_data, vars) => {
      setConfirmOp(null);
      pushToast(`PO ${vars.action} succeeded`, 'success');
      void qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
  });

  const rejectPo = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiRequest(`/api/v1/purchase-orders/${id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
    onSuccess: () => {
      setRejectTarget(null);
      setRejectReason('');
      setRejectError(null);
      pushToast('PO rejected', 'success');
      void qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    },
    onError: (err) => {
      setRejectError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (poItems.length === 0 || poItems.some((row) => Number(row.orderedQuantity) <= 0 || Number(row.unitCost) < 0)) {
      setFormError('Each item requires quantity > 0 and unit cost >= 0');
      return;
    }
    savePo.mutate();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">{t('navPurchaseOrders')}</h1>
          <div className="inline-flex rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setTab('po')}
              className={`rounded-[var(--radius-sm)] px-2.5 py-1 font-medium ${tab === 'po' ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]' : 'text-[var(--ink-muted)]'}`}
            >
              Purchase Orders
            </button>
            <button
              type="button"
              onClick={() => setTab('pr')}
              className={`rounded-[var(--radius-sm)] px-2.5 py-1 font-medium ${tab === 'pr' ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]' : 'text-[var(--ink-muted)]'}`}
            >
              Requisitions (PR)
            </button>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {tab === 'po' ? (
            <>
              <select
                aria-label={t('status')}
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(1);
                }}
                className="sf-focus-ring rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]"
              >
                <option value="">{t('all')} — {t('status')}</option>
                <option value="draft">Draft</option>
                <option value="submitted">Submitted</option>
                <option value="approved">Approved</option>
                <option value="partially_received">Partially Received</option>
                <option value="fully_received">Fully Received</option>
                <option value="closed">Closed</option>
                <option value="rejected">Rejected</option>
                <option value="cancelled">Cancelled</option>
              </select>
              {canCreate && (
                <Button
                  size="sm"
                  onClick={() => {
                    setEditingPoId(null);
                    setExpectedDate('');
                    setPoItems([{ productId: '', orderedQuantity: '10', unitCost: '100' }]);
                    setFormError(null);
                    setDrawerOpen(true);
                  }}
                >
                  + New PO
                </Button>
              )}
            </>
          ) : canCreate ? (
            <Button
              size="sm"
              onClick={() => {
                setPrError(null);
                setPrReason('');
                setPrNeededBy('');
                setPrItems([{ productId: '', quantity: '10', estimatedUnitCost: '0' }]);
                setPrDrawerOpen(true);
              }}
            >
              + New PR
            </Button>
          ) : null}
        </div>
      </div>

      {tab === 'po' ? (
        <DataTable
        rows={pos.data?.items ?? []}
        rowKey={(po) => po.id}
        onRowClick={(po) => setSelectedId(po.id)}
        loading={pos.isLoading}
        error={pos.isError ? pos.error.message : null}
        onRetry={() => void pos.refetch()}
        pagination={{ page, limit: 20, total: pos.data?.total ?? 0, onPageChange: setPage }}
        columns={[
          {
            key: 'documentNo',
            header: 'Doc No',
            render: (po) => <span className="font-mono text-xs font-medium text-[var(--accent-primary)]">{po.documentNo}</span>,
          },
          {
            key: 'status',
            header: t('status'),
            render: (po) => <Badge variant={statusToBadgeVariant(po.status)}>{po.status}</Badge>,
          },
          {
            key: 'createdAt',
            header: t('createdAt'),
            render: (po) => <span className="sf-tabular text-xs text-[var(--ink-muted)]">{new Date(po.createdAt).toLocaleDateString()}</span>,
          },
          {
            key: 'actions',
            header: t('actions'),
            align: 'right',
            render: (po) => (
              <div className="inline-flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                {po.status === 'draft' && (
                  <>
                    {canUpdate && (
                      <Button size="sm" variant="secondary" onClick={() => void startEditPo(po)}>
                        Edit
                      </Button>
                    )}
                    {canCreate && (
                      <Button size="sm" variant="secondary" onClick={() => setConfirmOp({ po, action: 'submit' })}>
                        Submit
                      </Button>
                    )}
                  </>
                )}
                {po.status === 'submitted' && canApprove && (
                  <>
                    <Button size="sm" variant="primary" onClick={() => setConfirmOp({ po, action: 'approve' })}>
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        setRejectReason('');
                        setRejectError(null);
                        setRejectTarget(po);
                      }}
                    >
                      Reject
                    </Button>
                  </>
                )}
                {(po.status === 'draft' || po.status === 'approved') && canUpdate && (
                  <Button size="sm" variant="danger" onClick={() => setConfirmOp({ po, action: 'cancel' })}>
                    Cancel
                  </Button>
                )}
              </div>
            ),
          },
        ]}
      />
      ) : (
        <DataTable
          rows={prs.data?.items ?? []}
          rowKey={(pr) => pr.id}
          onRowClick={(pr) => setSelectedPrId(pr.id)}
          loading={prs.isLoading}
          error={prs.isError ? prs.error.message : null}
          onRetry={() => void prs.refetch()}
          columns={[
            {
              key: 'documentNo',
              header: 'PR No',
              render: (pr) => <span className="font-mono text-xs font-medium text-[var(--accent-primary)]">{pr.documentNo}</span>,
            },
            {
              key: 'reason',
              header: t('reasonLabel'),
              render: (pr) => <span className="text-[var(--ink-primary)]">{pr.reason}</span>,
            },
            {
              key: 'status',
              header: t('status'),
              render: (pr) => <Badge variant={statusToBadgeVariant(pr.status)}>{pr.status}</Badge>,
            },
            {
              key: 'actions',
              header: t('actions'),
              align: 'right',
              render: (pr) => (
                <div className="inline-flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                  {pr.status === 'draft' && canCreate && (
                    <Button size="sm" variant="secondary" onClick={() => prAction.mutate({ id: pr.id, op: 'submit' })}>
                      Submit
                    </Button>
                  )}
                  {pr.status === 'submitted' && canApprove && (
                    <>
                      <Button size="sm" variant="primary" onClick={() => prAction.mutate({ id: pr.id, op: 'approve' })}>
                        Approve
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => prAction.mutate({ id: pr.id, op: 'reject' })}>
                        Reject
                      </Button>
                    </>
                  )}
                  {pr.status === 'approved' && canCreate && (
                    <Button size="sm" variant="primary" onClick={() => setConvertPrId(pr.id)}>
                      Convert to PO
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}

      <Drawer
        open={rejectTarget !== null}
        onClose={() => setRejectTarget(null)}
        title={rejectTarget ? `Reject ${rejectTarget.documentNo}` : 'Reject Purchase Order'}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRejectTarget(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="danger"
              loading={rejectPo.isPending}
              onClick={() => {
                if (!rejectTarget) return;
                if (!rejectReason.trim()) {
                  setRejectError('Rejection reason is required');
                  return;
                }
                rejectPo.mutate({ id: rejectTarget.id, reason: rejectReason.trim() });
              }}
            >
              Reject PO
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <Input
            label="Rejection Reason *"
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Explain why this purchase order is rejected"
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

      <Drawer
        open={drawerOpen}
        onClose={() => {
          setDrawerOpen(false);
          setEditingPoId(null);
        }}
        title={editingPoId ? 'Edit Draft Purchase Order' : 'New Purchase Order'}
        footer={
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setDrawerOpen(false);
                setEditingPoId(null);
              }}
            >
              {t('cancel')}
            </Button>
            <Button type="submit" form="po-form" loading={savePo.isPending}>
              {editingPoId ? 'Save Draft PO' : 'Create Draft PO'}
            </Button>
          </div>
        }
      >
        <form id="po-form" onSubmit={handleSubmit} className="space-y-4">
          <Select label={t('navSuppliers')} value={supplierId || supplierList[0]?.id || ''} onChange={(e) => setSupplierId(e.target.value)}>
            {supplierList.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </Select>
          <Select label={t('warehouse')} value={warehouseId || warehouseList[0]?.id || ''} onChange={(e) => setWarehouseId(e.target.value)}>
            {warehouseList.map((w) => (
              <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
            ))}
          </Select>
          <Input
            type="date"
            label="Expected Date"
            value={expectedDate}
            onChange={(e) => setExpectedDate(e.target.value)}
          />
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--ink-secondary)]">Line Items ({poItems.length})</span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setPoItems((prev) => [...prev, { productId: '', orderedQuantity: '1', unitCost: '0' }])}
              >
                + Add Item
              </Button>
            </div>
            {poItems.map((row, idx) => (
              <div key={idx} className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-hairline)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--ink-muted)]">Item #{idx + 1}</span>
                  {poItems.length > 1 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      onClick={() => setPoItems((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      Remove
                    </Button>
                  )}
                </div>
                <Select
                  label={t('product')}
                  value={row.productId || productList[0]?.id || ''}
                  onChange={(e) =>
                    setPoItems((prev) => prev.map((it, i) => (i === idx ? { ...it, productId: e.target.value } : it)))
                  }
                >
                  {productList.map((p) => (
                    <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                  ))}
                </Select>
                <div className="grid grid-cols-2 gap-3">
                  <Input
                    type="number"
                    min="1"
                    label={t('quantity')}
                    value={row.orderedQuantity}
                    onChange={(e) =>
                      setPoItems((prev) =>
                        prev.map((it, i) => (i === idx ? { ...it, orderedQuantity: e.target.value } : it)),
                      )
                    }
                  />
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    label={t('unitCost')}
                    value={row.unitCost}
                    onChange={(e) =>
                      setPoItems((prev) =>
                        prev.map((it, i) => (i === idx ? { ...it, unitCost: e.target.value } : it)),
                      )
                    }
                  />
                </div>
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
        open={prDrawerOpen}
        onClose={() => setPrDrawerOpen(false)}
        title="New Purchase Requisition (PR)"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setPrDrawerOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="pr-form" loading={createPr.isPending}>
              Create Draft PR
            </Button>
          </div>
        }
      >
        <form
          id="pr-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!prReason.trim() || prItems.some((r) => Number(r.quantity) <= 0)) {
              setPrError('Reason and positive quantities are required');
              return;
            }
            createPr.mutate();
          }}
          className="space-y-4"
        >
          <Select label={t('warehouse')} value={prWarehouseId || warehouseList[0]?.id || ''} onChange={(e) => setPrWarehouseId(e.target.value)}>
            {warehouseList.map((w) => (
              <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
            ))}
          </Select>
          <Input label={`${t('reasonLabel')} *`} value={prReason} onChange={(e) => setPrReason(e.target.value)} placeholder="Restock low items" />
          <Input type="date" label="Needed By" value={prNeededBy} onChange={(e) => setPrNeededBy(e.target.value)} />
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--ink-secondary)]">Items ({prItems.length})</span>
              <Button type="button" size="sm" variant="secondary" onClick={() => setPrItems((p) => [...p, { productId: '', quantity: '1', estimatedUnitCost: '0' }])}>
                + Add Item
              </Button>
            </div>
            {prItems.map((row, idx) => (
              <div key={idx} className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-hairline)] p-3">
                <Select label={t('product')} value={row.productId || productList[0]?.id || ''} onChange={(e) => setPrItems((p) => p.map((it, i) => (i === idx ? { ...it, productId: e.target.value } : it)))}>
                  {productList.map((p) => (
                    <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                  ))}
                </Select>
                <div className="grid grid-cols-2 gap-2">
                  <Input type="number" min="1" label={t('quantity')} value={row.quantity} onChange={(e) => setPrItems((p) => p.map((it, i) => (i === idx ? { ...it, quantity: e.target.value } : it)))} />
                  <Input type="number" min="0" step="0.01" label="Est. Cost" value={row.estimatedUnitCost} onChange={(e) => setPrItems((p) => p.map((it, i) => (i === idx ? { ...it, estimatedUnitCost: e.target.value } : it)))} />
                </div>
              </div>
            ))}
          </div>
          {prError && (
            <div role="alert" className="rounded-[var(--radius-md)] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-ink)]">
              {prError}
            </div>
          )}
        </form>
      </Drawer>

      <Drawer
        open={convertPrId !== null}
        onClose={() => setConvertPrId(null)}
        title="Convert PR to Draft PO"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConvertPrId(null)}>
              {t('cancel')}
            </Button>
            <Button loading={convertPr.isPending} onClick={() => convertPr.mutate()}>
              Create Draft PO
            </Button>
          </div>
        }
      >
        <Select label={t('navSuppliers')} value={convertSupplierId || supplierList[0]?.id || ''} onChange={(e) => setConvertSupplierId(e.target.value)}>
          {supplierList.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </Select>
      </Drawer>

      <DocumentDetailDrawer
        open={selectedId !== null}
        onClose={() => setSelectedId(null)}
        title={t('navPurchaseOrders')}
        endpoint={selectedId ? `/api/v1/purchase-orders/${selectedId}` : null}
      />

      <DocumentDetailDrawer
        open={selectedPrId !== null}
        onClose={() => setSelectedPrId(null)}
        title="Purchase Requisition (PR)"
        endpoint={selectedPrId ? `/api/v1/purchase-requisitions/${selectedPrId}` : null}
      />

      <ConfirmDialog
        open={confirmOp !== null}
        title={confirmOp ? `${confirmOp.action.toUpperCase()} Purchase Order` : ''}
        description={confirmOp ? confirmOp.po.documentNo : ''}
        confirmLabel={confirmOp ? confirmOp.action : t('confirm')}
        loading={transition.isPending}
        onCancel={() => setConfirmOp(null)}
        onConfirm={() => {
          if (confirmOp) transition.mutate({ id: confirmOp.po.id, action: confirmOp.action });
        }}
      />
    </div>
  );
}
