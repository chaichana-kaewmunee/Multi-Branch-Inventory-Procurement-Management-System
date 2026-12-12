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

export function StockCountsPage() {
  const t = useT();
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const [page, setPage] = useState(1);
  const [drawerOpen, setDrawerOpen] = useState(false);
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

  const warehouseList = (warehouses.data ?? []).filter((w) => w.isActive);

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
              <div className="inline-flex gap-1.5">
                {(c.status === 'draft' || c.status === 'counting') && (
                  <Button size="sm" variant="secondary" onClick={() => setConfirmOp({ count: c, op: 'submit' })}>
                    Submit
                  </Button>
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
