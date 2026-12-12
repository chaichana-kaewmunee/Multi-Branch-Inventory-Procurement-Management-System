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

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sourceWarehouseId, setSourceWarehouseId] = useState('');
  const [destinationWarehouseId, setDestinationWarehouseId] = useState('');
  const [productId, setProductId] = useState('');
  const [qty, setQty] = useState('1');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmOp, setConfirmOp] = useState<{ tr: TransferRow; op: 'dispatch' | 'receive' | 'cancel' } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const transfers = useQuery({
    queryKey: ['transfers'],
    queryFn: () => apiRequest<{ items: TransferRow[] }>('/inventory/transfers'),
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
      const prod = productList.find((p) => p.id === (productId || productList[0]?.id));
      if (!prod) throw new Error('Select a product');
      return apiRequest('/inventory/transfers', {
        method: 'POST',
        body: JSON.stringify({
          sourceWarehouseId: src,
          destinationWarehouseId: dst,
          items: [
            {
              productId: prod.id,
              quantity: String(Number(qty)),
              unitId: prod.unitId,
            },
          ],
        }),
      });
    },
    onSuccess: () => {
      setFormError(null);
      setDrawerOpen(false);
      pushToast('Draft stock transfer created', 'success');
      void qc.invalidateQueries({ queryKey: ['transfers'] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : err instanceof Error ? err.message : t('errorGeneric'));
    },
  });

  const action = useMutation({
    mutationFn: ({ id, op }: { id: string; op: 'dispatch' | 'receive' | 'cancel' }) =>
      apiRequest(`/inventory/transfers/${id}/${op}`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: (_data, vars) => {
      setConfirmOp(null);
      pushToast(`Transfer ${vars.op} succeeded`, 'success');
      void qc.invalidateQueries({ queryKey: ['transfers'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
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
    if (Number(qty) <= 0) {
      setFormError('Quantity must be > 0');
      return;
    }
    createTransfer.mutate();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">{t('navTransfers')}</h1>
        <Button
          size="sm"
          onClick={() => {
            setFormError(null);
            setDrawerOpen(true);
          }}
        >
          + New Transfer
        </Button>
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
                {tr.status === 'draft' && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => setConfirmOp({ tr, op: 'dispatch' })}>
                      Dispatch
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => setConfirmOp({ tr, op: 'cancel' })}>
                      Cancel
                    </Button>
                  </>
                )}
                {tr.status === 'dispatched' && (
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
          <Select
            label={`${t('product')} *`}
            value={productId || productList[0]?.id || ''}
            onChange={(e) => setProductId(e.target.value)}
          >
            {productList.map((p) => (
              <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
            ))}
          </Select>
          <Input
            type="number"
            min="1"
            label={`${t('quantity')} *`}
            value={qty}
            onChange={(e) => setQty(e.target.value)}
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
        title={t('navTransfers')}
        endpoint={selectedId ? `/inventory/transfers/${selectedId}` : null}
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
