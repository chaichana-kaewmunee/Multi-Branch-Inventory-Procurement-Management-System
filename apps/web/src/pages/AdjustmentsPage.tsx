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

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [postTarget, setPostTarget] = useState<CreatedAdjustment | null>(null);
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

  const postAdj = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/adjustments/${id}/post`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      setPostTarget(null);
      pushToast('Stock adjustment posted to ledger', 'success');
      void qc.invalidateQueries({ queryKey: ['adjustments'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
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
            render: (r) =>
              r.status !== 'posted' ? (
                <div className="inline-flex" onClick={(e) => e.stopPropagation()}>
                  <Button size="sm" variant="primary" onClick={() => setPostTarget(r)}>
                    Post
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

      <DocumentDetailDrawer
        open={selectedId !== null}
        onClose={() => setSelectedId(null)}
        title={t('navAdjustments')}
        endpoint={selectedId ? `/api/v1/adjustments/${selectedId}` : null}
      />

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
