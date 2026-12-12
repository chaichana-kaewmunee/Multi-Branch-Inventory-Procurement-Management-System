import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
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
  const pushToast = useToastStore((s) => s.push);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [recent, setRecent] = useState<CreatedAdjustment[]>([]);
  const [postTarget, setPostTarget] = useState<CreatedAdjustment | null>(null);
  const [warehouseId, setWarehouseId] = useState('');
  const [productId, setProductId] = useState('');
  const [quantityChange, setQuantityChange] = useState('1');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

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
      apiRequest<CreatedAdjustment>('/inventory/adjustments', {
        method: 'POST',
        body: JSON.stringify({
          warehouseId: warehouseId || warehouseList[0]?.id,
          reason: reason.trim(),
          items: [
            {
              productId: productId || productList[0]?.id,
              quantityChange: Number(quantityChange),
              reason: reason.trim(),
            },
          ],
        }),
      }),
    onSuccess: (created) => {
      setFormError(null);
      setDrawerOpen(false);
      setReason('');
      setQuantityChange('1');
      setRecent((prev) => [{ ...created, status: created.status ?? 'draft', reason: reason.trim() }, ...prev]);
      pushToast('Stock adjustment draft created', 'success');
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const postAdj = useMutation({
    mutationFn: (id: string) => apiRequest(`/inventory/adjustments/${id}/post`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: (_data, id) => {
      setPostTarget(null);
      setRecent((prev) => prev.map((r) => (r.id === id ? { ...r, status: 'posted' } : r)));
      pushToast('Stock adjustment posted to ledger', 'success');
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const qty = Number(quantityChange);
    if (!reason.trim() || !Number.isFinite(qty) || qty === 0) {
      setFormError('Non-zero quantity change and reason are required');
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
        <Button
          size="sm"
          onClick={() => {
            setFormError(null);
            setDrawerOpen(true);
          }}
        >
          + New Adjustment
        </Button>
      </div>

      <DataTable
        rows={recent}
        rowKey={(r) => r.id}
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
            render: (r) =>
              r.status !== 'posted' ? (
                <Button size="sm" variant="primary" onClick={() => setPostTarget(r)}>
                  Post
                </Button>
              ) : (
                <span className="text-xs text-[var(--ink-subtle)]">—</span>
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
          <Select label={t('product')} value={productId || productList[0]?.id || ''} onChange={(e) => setProductId(e.target.value)}>
            {productList.map((p) => (
              <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
            ))}
          </Select>
          <Input
            type="number"
            step="1"
            label={`${t('quantity')} (+ / -)`}
            helperText="Use positive to add stock, negative to deduct stock"
            value={quantityChange}
            onChange={(e) => setQuantityChange(e.target.value)}
          />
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

      <ConfirmDialog
        open={postTarget !== null}
        title="Post Stock Adjustment"
        description={postTarget ? `${postTarget.documentNo ?? postTarget.id.slice(0, 8)} — ${postTarget.reason}` : ''}
        confirmLabel="Post"
        loading={postAdj.isPending}
        onCancel={() => setPostTarget(null)}
        onConfirm={() => {
          if (postTarget) postAdj.mutate(postTarget.id);
        }}
      />
    </section>
  );
}
