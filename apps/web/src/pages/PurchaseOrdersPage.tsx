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

  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmOp, setConfirmOp] = useState<{ po: PurchaseOrderRow; action: 'submit' | 'approve' | 'cancel' } | null>(null);
  const [supplierId, setSupplierId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [productId, setProductId] = useState('');
  const [qty, setQty] = useState('10');
  const [unitCost, setUnitCost] = useState('100');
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
    enabled: drawerOpen,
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

  const supplierList = (Array.isArray(suppliers.data) ? suppliers.data : (suppliers.data?.items ?? [])).filter((s) => s.isActive);
  const warehouseList = (warehouses.data ?? []).filter((w) => w.isActive);
  const productList = (products.data?.items ?? []).filter((p) => p.status === 'active');

  const createPo = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: supplierId || supplierList[0]?.id,
          warehouseId: warehouseId || warehouseList[0]?.id,
          items: [
            {
              productId: productId || productList[0]?.id,
              orderedQuantity: Number(qty),
              unitCost: Number(unitCost),
            },
          ],
        }),
      }),
    onSuccess: () => {
      setFormError(null);
      setDrawerOpen(false);
      pushToast('Draft PO created', 'success');
      void qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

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

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (Number(qty) <= 0 || Number(unitCost) < 0) {
      setFormError('Quantity must be > 0 and unit cost >= 0');
      return;
    }
    createPo.mutate();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">{t('navPurchaseOrders')}</h1>
        <div className="flex items-center gap-2">
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="sf-focus-ring rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]"
          >
            <option value="">{t('all')} — {t('status')}</option>
            <option value="draft">draft</option>
            <option value="submitted">submitted</option>
            <option value="approved">approved</option>
            <option value="partially_received">partially_received</option>
            <option value="fully_received">fully_received</option>
            <option value="cancelled">cancelled</option>
          </select>
          <Button
            size="sm"
            onClick={() => {
              setFormError(null);
              setDrawerOpen(true);
            }}
          >
            + New PO
          </Button>
        </div>
      </div>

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
              <div className="inline-flex gap-1.5">
                {po.status === 'draft' && (
                  <Button size="sm" variant="secondary" onClick={() => setConfirmOp({ po, action: 'submit' })}>
                    Submit
                  </Button>
                )}
                {po.status === 'submitted' && (
                  <Button size="sm" variant="primary" onClick={() => setConfirmOp({ po, action: 'approve' })}>
                    Approve
                  </Button>
                )}
                {(po.status === 'draft' || po.status === 'submitted') && (
                  <Button size="sm" variant="danger" onClick={() => setConfirmOp({ po, action: 'cancel' })}>
                    Cancel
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
        title="New Purchase Order"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDrawerOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="po-form" loading={createPo.isPending}>
              Create Draft PO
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
          <Select label={t('product')} value={productId || productList[0]?.id || ''} onChange={(e) => setProductId(e.target.value)}>
            {productList.map((p) => (
              <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
            ))}
          </Select>
          <div className="grid grid-cols-2 gap-3">
            <Input type="number" min="1" label={t('quantity')} value={qty} onChange={(e) => setQty(e.target.value)} />
            <Input type="number" min="0" step="0.01" label={t('unitCost')} value={unitCost} onChange={(e) => setUnitCost(e.target.value)} />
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

      <DocumentDetailDrawer
        open={selectedId !== null}
        onClose={() => setSelectedId(null)}
        title={t('navPurchaseOrders')}
        endpoint={selectedId ? `/api/v1/purchase-orders/${selectedId}` : null}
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
