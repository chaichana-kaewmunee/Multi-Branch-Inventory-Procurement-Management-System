import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EmptyState, ErrorState, LoadingState } from '../components/AsyncState';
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
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [productId, setProductId] = useState('');
  const [qty, setQty] = useState('10');
  const [unitCost, setUnitCost] = useState('100');

  const params = new URLSearchParams({ page: String(page), limit: '20' });
  if (status) params.set('status', status);

  const pos = useQuery({
    queryKey: ['purchase-orders', status, page],
    queryFn: () => apiRequest<{ items: PurchaseOrderRow[]; total: number }>(`/api/v1/purchase-orders?${params.toString()}`),
  });

  const suppliers = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => apiRequest<{ items: SupplierRow[] } | SupplierRow[]>('/api/v1/suppliers'),
    enabled: showForm,
  });

  const warehouses = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiRequest<WarehouseRow[]>('/api/v1/warehouses'),
    enabled: showForm,
  });

  const products = useQuery({
    queryKey: ['products-all'],
    queryFn: () => apiRequest<{ items: ProductRow[] }>('/api/v1/products?limit=100'),
    enabled: showForm,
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
      setActionError(null);
      setShowForm(false);
      void qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const transition = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'submit' | 'approve' | 'cancel' }) =>
      apiRequest(`/api/v1/purchase-orders/${id}/${action}`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    },
    onError: (err) => {
      setActionError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (Number(qty) <= 0 || Number(unitCost) < 0) {
      setActionError('Quantity must be > 0 and unit cost >= 0');
      return;
    }
    createPo.mutate();
  }

  const items = pos.data?.items ?? [];
  const total = pos.data?.total ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-[var(--ink-primary)]">{t('navPurchaseOrders')}</h1>
        <div className="flex items-center gap-2">
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]"
          >
            <option value="">{t('all')} — {t('status')}</option>
            <option value="draft">draft</option>
            <option value="submitted">submitted</option>
            <option value="approved">approved</option>
            <option value="partially_received">partially_received</option>
            <option value="fully_received">fully_received</option>
            <option value="cancelled">cancelled</option>
          </select>
          <button
            type="button"
            onClick={() => setShowForm(true)}
            className="rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-on-accent)] hover:bg-[var(--accent-primary-hover)]"
          >
            + New PO
          </button>
        </div>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="grid gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:grid-cols-5">
          <select value={supplierId || supplierList[0]?.id || ''} onChange={(e) => setSupplierId(e.target.value)} className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]">
            {supplierList.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select value={warehouseId || warehouseList[0]?.id || ''} onChange={(e) => setWarehouseId(e.target.value)} className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]">
            {warehouseList.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
          </select>
          <select value={productId || productList[0]?.id || ''} onChange={(e) => setProductId(e.target.value)} className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]">
            {productList.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
          </select>
          <input type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Qty" className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]" />
          <input type="number" min="0" step="0.01" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} placeholder="Unit Cost" className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]" />
          <div className="flex gap-2 sm:col-span-5">
            <button type="submit" disabled={createPo.isPending} className="rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-[var(--ink-on-accent)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-50">
              Create Draft PO
            </button>
            <button type="button" onClick={() => setShowForm(false)} className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs text-[var(--ink-muted)] hover:bg-[var(--bg-surface-hover)]">
              Cancel
            </button>
          </div>
        </form>
      )}

      {actionError && (
        <div className="rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-ink)]">
          {actionError}
        </div>
      )}

      {pos.isLoading ? (
        <LoadingState />
      ) : pos.isError ? (
        <ErrorState message={pos.error.message} onRetry={() => void pos.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[var(--border-hairline)]">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-xs text-[var(--ink-muted)]">
              <tr>
                <th className="px-4 py-2.5">Doc No</th>
                <th className="px-4 py-2.5">{t('status')}</th>
                <th className="px-4 py-2.5">Created</th>
                <th className="px-4 py-2.5 text-right">{t('actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {items.map((po) => (
                <tr key={po.id} className="hover:bg-[var(--bg-surface-hover)]">
                  <td className="px-4 py-2.5 font-mono text-xs text-[var(--accent-primary)] font-medium">{po.documentNo}</td>
                  <td className="px-4 py-2.5">
                    <span className="rounded-full bg-[var(--bg-surface-subtle)] px-2 py-0.5 text-xs text-[var(--ink-primary)]">{po.status}</span>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-[var(--ink-muted)]">{new Date(po.createdAt).toLocaleDateString()}</td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex gap-1.5">
                      {po.status === 'draft' && (
                        <button
                          type="button"
                          onClick={() => transition.mutate({ id: po.id, action: 'submit' })}
                          className="rounded border border-sky-700 px-2 py-0.5 text-xs text-sky-300 hover:bg-sky-950/60"
                        >
                          Submit
                        </button>
                      )}
                      {po.status === 'submitted' && (
                        <button
                          type="button"
                          onClick={() => transition.mutate({ id: po.id, action: 'approve' })}
                          className="rounded border border-[var(--status-success-border)] px-2.5 py-1 text-xs font-medium text-[var(--status-success-ink)] hover:bg-[var(--status-success-bg)]"
                        >
                          Approve
                        </button>
                      )}
                      {(po.status === 'draft' || po.status === 'submitted') && (
                        <button
                          type="button"
                          onClick={() => transition.mutate({ id: po.id, action: 'cancel' })}
                          className="rounded border border-[var(--status-danger-border)] px-2 py-0.5 text-xs text-[var(--status-danger-ink)] font-medium hover:bg-[var(--status-danger-bg)]"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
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
