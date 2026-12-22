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

interface StockCountRow {
  id: string;
  referencePeriod: string;
  status: string;
  createdAt: string;
}

interface WarehouseRow { id: string; code: string; name: string; isActive: boolean }
interface ProductRow { id: string; sku: string; name: string; status: string }

export function StockCountsPage() {
  const t = useT();
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const [page, setPage] = useState(1);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [recordTarget, setRecordTarget] = useState<StockCountRow | null>(null);
  const [recordProductId, setRecordProductId] = useState('');
  const [recordQty, setRecordQty] = useState('0');
  const [batchCounts, setBatchCounts] = useState<Record<string, string>>({});
  const [recordError, setRecordError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmOp, setConfirmOp] = useState<{ count: StockCountRow; op: 'submit' | 'reconcile' | 'cancel' } | null>(null);
  const [warehouseId, setWarehouseId] = useState('');
  const [referencePeriod, setReferencePeriod] = useState('2026-12');
  const [formError, setFormError] = useState<string | null>(null);

  const counts = useQuery({
    queryKey: ['stock-counts', page],
    queryFn: () => apiRequest<{ items: StockCountRow[]; total: number }>(`/api/v1/stock-counts?page=${page}&limit=20`),
  });

  const warehouses = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiRequest<WarehouseRow[]>('/api/v1/warehouses'),
    enabled: drawerOpen,
  });

  const products = useQuery({
    queryKey: ['products-all'],
    queryFn: () => apiRequest<{ items: ProductRow[] }>('/api/v1/products?limit=100'),
    enabled: recordTarget !== null,
  });

  const recordDetail = useQuery({
    queryKey: ['stock-count-detail', recordTarget?.id],
    queryFn: () =>
      apiRequest<{ stockCount: StockCountRow; items: Array<{ id: string; productId: string; countedQuantity: string }> }>(
        `/api/v1/stock-counts/${recordTarget!.id}`,
      ),
    enabled: recordTarget !== null,
  });

  const warehouseList = (warehouses.data ?? []).filter((w) => w.isActive);
  const productList = (products.data?.items ?? []).filter((p) => p.status === 'active');
  const existingCountItems = recordDetail.data?.items ?? [];

  const recordItems = useMutation({
    mutationFn: ({ id, items }: { id: string; items: Array<{ productId: string; countedQuantity: string }> }) =>
      apiRequest(`/api/v1/stock-counts/${id}/items`, {
        method: 'POST',
        body: JSON.stringify({ items }),
      }),
    onSuccess: () => {
      setRecordTarget(null);
      setRecordError(null);
      pushToast('Counted quantity recorded', 'success');
      void qc.invalidateQueries({ queryKey: ['stock-counts'] });
    },
    onError: (err) => {
      setRecordError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const createCount = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/stock-counts', {
        method: 'POST',
        body: JSON.stringify({
          warehouseId: warehouseId || warehouseList[0]?.id,
          referencePeriod: referencePeriod.trim(),
        }),
      }),
    onSuccess: () => {
      setFormError(null);
      setDrawerOpen(false);
      pushToast('Stock count created', 'success');
      void qc.invalidateQueries({ queryKey: ['stock-counts'] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const action = useMutation({
    mutationFn: ({ id, op }: { id: string; op: 'submit' | 'reconcile' | 'cancel' }) =>
      apiRequest(`/api/v1/stock-counts/${id}/${op}`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: (_data, vars) => {
      setConfirmOp(null);
      pushToast(`Stock count ${vars.op} succeeded`, 'success');
      void qc.invalidateQueries({ queryKey: ['stock-counts'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!referencePeriod.trim()) {
      setFormError('Reference period is required');
      return;
    }
    createCount.mutate();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">{t('navStockCounts')}</h1>
        <Button
          size="sm"
          onClick={() => {
            setFormError(null);
            setDrawerOpen(true);
          }}
        >
          + New Stock Count
        </Button>
      </div>

      <DataTable
        rows={counts.data?.items ?? []}
        rowKey={(c) => c.id}
        onRowClick={(c) => setSelectedId(c.id)}
        loading={counts.isLoading}
        error={counts.isError ? counts.error.message : null}
        onRetry={() => void counts.refetch()}
        pagination={{ page, limit: 20, total: counts.data?.total ?? 0, onPageChange: setPage }}
        columns={[
          {
            key: 'referencePeriod',
            header: 'Period',
            render: (c) => <span className="font-mono text-xs font-medium text-[var(--accent-primary)]">{c.referencePeriod}</span>,
          },
          {
            key: 'status',
            header: t('status'),
            render: (c) => <Badge variant={statusToBadgeVariant(c.status)}>{c.status}</Badge>,
          },
          {
            key: 'createdAt',
            header: t('createdAt'),
            render: (c) => <span className="sf-tabular text-xs text-[var(--ink-muted)]">{new Date(c.createdAt).toLocaleDateString()}</span>,
          },
          {
            key: 'actions',
            header: t('actions'),
            align: 'right',
            render: (c) => (
              <div className="inline-flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                {(c.status === 'draft' || c.status === 'counting') && (
                  <>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setRecordError(null);
                        setRecordQty('0');
                        setBatchCounts({});
                        setRecordTarget(c);
                      }}
                    >
                      Record Count
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setConfirmOp({ count: c, op: 'submit' })}>
                      Submit
                    </Button>
                  </>
                )}
                {c.status === 'submitted' && (
                  <Button size="sm" variant="primary" onClick={() => setConfirmOp({ count: c, op: 'reconcile' })}>
                    Reconcile
                  </Button>
                )}
                {['draft', 'counting', 'submitted'].includes(c.status) && (
                  <Button size="sm" variant="danger" onClick={() => setConfirmOp({ count: c, op: 'cancel' })}>
                    Cancel
                  </Button>
                )}
              </div>
            ),
          },
        ]}
      />

      <Drawer
        open={recordTarget !== null}
        onClose={() => setRecordTarget(null)}
        title={recordTarget ? `Record Count — ${recordTarget.referencePeriod}` : 'Record Count'}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRecordTarget(null)}>
              {t('cancel')}
            </Button>
            <Button
              loading={recordItems.isPending}
              onClick={() => {
                if (!recordTarget) return;
                if (existingCountItems.length > 0) {
                  const items = existingCountItems.map((it) => ({
                    productId: it.productId,
                    countedQuantity: (batchCounts[it.productId] ?? it.countedQuantity ?? '0').trim(),
                  }));
                  if (items.some((it) => !Number.isFinite(Number(it.countedQuantity)) || Number(it.countedQuantity) < 0)) {
                    setRecordError('All counted quantities must be non-negative numbers');
                    return;
                  }
                  recordItems.mutate({ id: recordTarget.id, items });
                  return;
                }
                const pid = recordProductId || productList[0]?.id;
                if (!pid) {
                  setRecordError('Product is required');
                  return;
                }
                const n = Number(recordQty);
                if (!Number.isFinite(n) || n < 0) {
                  setRecordError('Counted quantity must be a non-negative number');
                  return;
                }
                recordItems.mutate({ id: recordTarget.id, items: [{ productId: pid, countedQuantity: recordQty.trim() }] });
              }}
            >
              Save Count
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {recordDetail.isLoading ? (
            <p className="text-xs text-[var(--ink-muted)]">{t('loading')}</p>
          ) : existingCountItems.length > 0 ? (
            <div className="space-y-3">
              {existingCountItems.map((it) => {
                const prod = productList.find((p) => p.id === it.productId);
                const label = prod ? `${prod.sku} — ${prod.name}` : it.productId.slice(0, 8);
                return (
                  <Input
                    key={it.id}
                    label={label}
                    type="number"
                    min="0"
                    step="0.001"
                    value={batchCounts[it.productId] ?? it.countedQuantity}
                    onChange={(e) =>
                      setBatchCounts((prev) => ({ ...prev, [it.productId]: e.target.value }))
                    }
                  />
                );
              })}
            </div>
          ) : (
            <>
              <Select
                label={t('navProducts')}
                value={recordProductId || productList[0]?.id || ''}
                onChange={(e) => setRecordProductId(e.target.value)}
              >
                {productList.map((p) => (
                  <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                ))}
              </Select>
              <Input
                label="Counted Quantity *"
                type="number"
                min="0"
                step="0.001"
                value={recordQty}
                onChange={(e) => setRecordQty(e.target.value)}
              />
            </>
          )}
          {recordError && (
            <div
              role="alert"
              className="rounded-[var(--radius-md)] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-ink)]"
            >
              {recordError}
            </div>
          )}
        </div>
      </Drawer>

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="New Stock Count"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDrawerOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="count-form" loading={createCount.isPending}>
              Create Stock Count
            </Button>
          </div>
        }
      >
        <form id="count-form" onSubmit={handleSubmit} className="space-y-4">
          <Select label={t('warehouse')} value={warehouseId || warehouseList[0]?.id || ''} onChange={(e) => setWarehouseId(e.target.value)}>
            {warehouseList.map((w) => (
              <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
            ))}
          </Select>
          <Input
            label="Reference Period *"
            value={referencePeriod}
            onChange={(e) => setReferencePeriod(e.target.value)}
            placeholder="2026-12"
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
        title={t('navStockCounts')}
        endpoint={selectedId ? `/api/v1/stock-counts/${selectedId}` : null}
      />

      <ConfirmDialog
        open={confirmOp !== null}
        title={confirmOp ? `${confirmOp.op.toUpperCase()} Stock Count` : ''}
        description={confirmOp ? confirmOp.count.referencePeriod : ''}
        confirmLabel={confirmOp ? confirmOp.op : t('confirm')}
        loading={action.isPending}
        onCancel={() => setConfirmOp(null)}
        onConfirm={() => {
          if (confirmOp) action.mutate({ id: confirmOp.count.id, op: confirmOp.op });
        }}
      />
    </div>
  );
}
