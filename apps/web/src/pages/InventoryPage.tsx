import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, DataTable, Drawer, Input, Select, statusToBadgeVariant, useToastStore } from '../components/ui';
import { apiRequest, ApiClientError } from '../lib/api';
import { useHasPermission } from '../lib/auth';
import { downloadCsv } from '../lib/csv';
import { useT } from '../lib/i18n';

interface BalanceRow {
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string;
  productId: string;
  sku: string;
  productName: string;
  quantity: string;
  reservedQuantity?: string;
  availableQuantity?: string;
  unitCost: string;
  totalValue: string;
}

interface MovementRow {
  id: string;
  createdAt: string;
  warehouseCode: string;
  sku: string;
  productName: string;
  movementType: string;
  quantity: string;
  referenceType: string;
}

interface WarehouseRow {
  id: string;
  code: string;
  name: string;
}

interface ReservationRow {
  id: string;
  warehouseCode: string;
  sku: string;
  productName: string;
  quantity: string;
  referenceType: string;
  notes: string | null;
  status: string;
  createdAt: string;
}

export function InventoryPage() {
  const t = useT();
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const canReserve = useHasPermission('inventory.adjust.create');
  const canReadWarehouses = useHasPermission('warehouse.read');
  const [tab, setTab] = useState<'balances' | 'movements' | 'reservations'>('balances');
  const [warehouseId, setWarehouseId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [resDrawerOpen, setResDrawerOpen] = useState(false);
  const [resWarehouseId, setResWarehouseId] = useState('');
  const [resProductId, setResProductId] = useState('');
  const [resQty, setResQty] = useState('1');
  const [resRefType, setResRefType] = useState<'manual' | 'transfer' | 'order'>('manual');
  const [resNotes, setResNotes] = useState('');
  const [resError, setResError] = useState<string | null>(null);

  const warehouses = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiRequest<WarehouseRow[]>('/api/v1/warehouses'),
    enabled: canReadWarehouses,
  });

  const params = new URLSearchParams({ page: String(page), limit: '25' });
  if (warehouseId) params.set('warehouseId', warehouseId);
  if (tab === 'movements' && fromDate) params.set('from', new Date(fromDate).toISOString());
  if (tab === 'movements' && toDate) params.set('to', new Date(`${toDate}T23:59:59.999Z`).toISOString());

  const balances = useQuery({
    queryKey: ['inventory', 'balances', warehouseId, page],
    queryFn: () =>
      apiRequest<{ items: BalanceRow[]; total: number; summary?: { totalUnits: string; totalValue: string } }>(
        `/api/v1/inventory/balances?${params.toString()}`,
      ),
    enabled: tab === 'balances',
  });

  const movements = useQuery({
    queryKey: ['inventory', 'movements', warehouseId, fromDate, toDate, page],
    queryFn: () =>
      apiRequest<{ items: MovementRow[]; total: number }>(
        `/api/v1/inventory/movements?${params.toString()}`,
      ),
    enabled: tab === 'movements',
  });

  const reservations = useQuery({
    queryKey: ['inventory', 'reservations'],
    queryFn: () => apiRequest<{ items: ReservationRow[] }>('/api/v1/inventory/reservations'),
    enabled: tab === 'reservations',
  });

  const products = useQuery({
    queryKey: ['products-all'],
    queryFn: () => apiRequest<{ items: Array<{ id: string; sku: string; name: string; status: string }> }>('/api/v1/products?limit=100'),
    enabled: resDrawerOpen,
  });

  const createReservation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/inventory/reservations', {
        method: 'POST',
        body: JSON.stringify({
          warehouseId: resWarehouseId || warehouses.data?.[0]?.id,
          productId: resProductId || products.data?.items?.[0]?.id,
          quantity: resQty.trim(),
          referenceType: resRefType,
          notes: resNotes.trim() || undefined,
        }),
      }),
    onSuccess: () => {
      setResDrawerOpen(false);
      setResNotes('');
      setResError(null);
      pushToast('Stock reserved', 'success');
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (err) => {
      setResError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
    },
  });

  const releaseReservation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/inventory/reservations/${id}/release`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      pushToast('Reservation released', 'success');
      void qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (err) => {
      pushToast(err instanceof ApiClientError ? err.message : t('errorGeneric'), 'danger');
    },
  });

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">
            Inventory
          </h1>
          <div className="inline-flex rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setTab('balances');
                setPage(1);
              }}
              className={`rounded-[var(--radius-sm)] px-2.5 py-1 font-medium ${tab === 'balances' ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]' : 'text-[var(--ink-muted)]'}`}
            >
              Balances
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('movements');
                setPage(1);
              }}
              className={`rounded-[var(--radius-sm)] px-2.5 py-1 font-medium ${tab === 'movements' ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]' : 'text-[var(--ink-muted)]'}`}
            >
              Movements
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('reservations');
                setPage(1);
              }}
              className={`rounded-[var(--radius-sm)] px-2.5 py-1 font-medium ${tab === 'reservations' ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]' : 'text-[var(--ink-muted)]'}`}
            >
              Reservations
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {tab === 'movements' && (
            <>
              <input
                type="date"
                aria-label="From date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  setPage(1);
                }}
                className="sf-focus-ring rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--ink-primary)]"
              />
              <input
                type="date"
                aria-label="To date"
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value);
                  setPage(1);
                }}
                className="sf-focus-ring rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--ink-primary)]"
              />
            </>
          )}
          <select
            aria-label={t('warehouse')}
            value={warehouseId}
            onChange={(e) => {
              setWarehouseId(e.target.value);
              setPage(1);
            }}
            className="sf-focus-ring rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]"
          >
            <option value="">{t('all')} — {t('warehouse')}</option>
            {(warehouses.data ?? []).map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} — {w.name}
              </option>
            ))}
          </select>
          {tab === 'reservations' ? (
            canReserve ? (
              <Button
                size="sm"
                onClick={() => {
                  setResError(null);
                  setResQty('1');
                  setResDrawerOpen(true);
                }}
              >
                + Reserve Stock
              </Button>
            ) : null
          ) : (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                if (tab === 'balances') {
                  const rows = balances.data?.items ?? [];
                  downloadCsv(
                    `inventory-balances-${new Date().toISOString().slice(0, 10)}.csv`,
                    ['warehouseCode', 'sku', 'productName', 'quantity', 'unitCost', 'totalValue'],
                    rows.map((r) => [r.warehouseCode, r.sku, r.productName, r.quantity, r.unitCost, r.totalValue]),
                  );
                } else {
                  const rows = movements.data?.items ?? [];
                  downloadCsv(
                    `inventory-movements-${new Date().toISOString().slice(0, 10)}.csv`,
                    ['createdAt', 'warehouseCode', 'sku', 'productName', 'movementType', 'quantity', 'referenceType'],
                    rows.map((r) => [r.createdAt, r.warehouseCode, r.sku, r.productName, r.movementType, r.quantity, r.referenceType]),
                  );
                }
              }}
              disabled={tab === 'balances' ? (balances.data?.items.length ?? 0) === 0 : (movements.data?.items.length ?? 0) === 0}
            >
              Export CSV
            </Button>
          )}
        </div>
      </div>

      {tab === 'balances' ? (
        <DataTable
          rows={balances.data?.items ?? []}
          rowKey={(r) => `${r.warehouseId}:${r.productId}`}
          loading={balances.isLoading}
          error={balances.isError ? balances.error.message : null}
          onRetry={() => void balances.refetch()}
          pagination={{ page, limit: 25, total: balances.data?.total ?? 0, onPageChange: setPage }}
          columns={[
            {
              key: 'warehouse',
              header: t('warehouse'),
              render: (r) => <span className="text-[var(--ink-muted)]">{r.warehouseCode} — {r.warehouseName}</span>,
            },
            {
              key: 'sku',
              header: t('sku'),
              render: (r) => <span className="font-mono text-xs font-medium text-[var(--accent-primary)]">{r.sku}</span>,
            },
            {
              key: 'productName',
              header: t('product'),
              render: (r) => <span className="font-medium text-[var(--ink-primary)]">{r.productName}</span>,
            },
            {
              key: 'quantity',
              header: t('quantity'),
              align: 'right',
              numeric: true,
              render: (r) => <span className="sf-tabular font-mono font-semibold text-[var(--ink-primary)]">{r.quantity}</span>,
            },
            {
              key: 'reservedQuantity',
              header: 'Reserved',
              align: 'right',
              numeric: true,
              render: (r) => <span className="sf-tabular font-mono text-xs text-[var(--status-warning-ink)]">{r.reservedQuantity ?? '0.000'}</span>,
            },
            {
              key: 'availableQuantity',
              header: 'Available',
              align: 'right',
              numeric: true,
              render: (r) => <span className="sf-tabular font-mono text-xs font-medium text-[var(--status-success-ink)]">{r.availableQuantity ?? r.quantity}</span>,
            },
            {
              key: 'unitCost',
              header: t('unitCost'),
              align: 'right',
              numeric: true,
              render: (r) => <span className="sf-tabular font-mono text-xs text-[var(--ink-muted)]">{r.unitCost}</span>,
            },
            {
              key: 'totalValue',
              header: t('totalValue'),
              align: 'right',
              numeric: true,
              render: (r) => <span className="sf-tabular font-mono font-medium text-[var(--accent-primary)]">{r.totalValue}</span>,
            },
          ]}
        />
      ) : tab === 'movements' ? (
        <DataTable
          rows={movements.data?.items ?? []}
          rowKey={(r) => r.id}
          loading={movements.isLoading}
          error={movements.isError ? movements.error.message : null}
          onRetry={() => void movements.refetch()}
          pagination={{ page, limit: 25, total: movements.data?.total ?? 0, onPageChange: setPage }}
          columns={[
            {
              key: 'createdAt',
              header: t('createdAt'),
              render: (r) => <span className="sf-tabular text-xs text-[var(--ink-muted)]">{new Date(r.createdAt).toLocaleString()}</span>,
            },
            {
              key: 'warehouse',
              header: t('warehouse'),
              render: (r) => <span className="text-[var(--ink-muted)]">{r.warehouseCode}</span>,
            },
            {
              key: 'sku',
              header: t('sku'),
              render: (r) => <span className="font-mono text-xs font-medium text-[var(--accent-primary)]">{r.sku}</span>,
            },
            {
              key: 'movementType',
              header: 'Type',
              render: (r) => <Badge variant="info">{r.movementType}</Badge>,
            },
            {
              key: 'quantity',
              header: t('quantity'),
              align: 'right',
              numeric: true,
              render: (r) => (
                <span className={`sf-tabular font-mono font-semibold ${r.quantity.startsWith('-') ? 'text-[var(--status-danger-ink)]' : 'text-[var(--status-success-ink)]'}`}>
                  {r.quantity}
                </span>
              ),
            },
          ]}
        />
      ) : (
        <DataTable
          rows={reservations.data?.items ?? []}
          rowKey={(r) => r.id}
          loading={reservations.isLoading}
          error={reservations.isError ? reservations.error.message : null}
          onRetry={() => void reservations.refetch()}
          columns={[
            {
              key: 'warehouse',
              header: t('warehouse'),
              render: (r) => <span className="text-[var(--ink-muted)]">{r.warehouseCode}</span>,
            },
            {
              key: 'sku',
              header: t('sku'),
              render: (r) => <span className="font-mono text-xs font-medium text-[var(--accent-primary)]">{r.sku}</span>,
            },
            {
              key: 'productName',
              header: t('product'),
              render: (r) => <span className="font-medium text-[var(--ink-primary)]">{r.productName}</span>,
            },
            {
              key: 'quantity',
              header: t('quantity'),
              align: 'right',
              numeric: true,
              render: (r) => <span className="sf-tabular font-mono font-semibold text-[var(--ink-primary)]">{r.quantity}</span>,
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
                canReserve && r.status === 'active' ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={releaseReservation.isPending}
                    onClick={() => releaseReservation.mutate(r.id)}
                  >
                    Release
                  </Button>
                ) : (
                  <span className="text-xs text-[var(--ink-subtle)]">—</span>
                ),
            },
          ]}
        />
      )}

      <Drawer
        open={resDrawerOpen}
        onClose={() => setResDrawerOpen(false)}
        title="Reserve Stock"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setResDrawerOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" form="res-form" loading={createReservation.isPending}>
              Reserve
            </Button>
          </div>
        }
      >
        <form
          id="res-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (Number(resQty) <= 0) {
              setResError('Quantity must be > 0');
              return;
            }
            createReservation.mutate();
          }}
          className="space-y-4"
        >
          <Select label={t('warehouse')} value={resWarehouseId || warehouses.data?.[0]?.id || ''} onChange={(e) => setResWarehouseId(e.target.value)}>
            {(warehouses.data ?? []).map((w) => (
              <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
            ))}
          </Select>
          <Select label={t('product')} value={resProductId || products.data?.items?.[0]?.id || ''} onChange={(e) => setResProductId(e.target.value)}>
            {(products.data?.items ?? []).filter((p) => p.status === 'active').map((p) => (
              <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
            ))}
          </Select>
          <Input type="number" min="0.001" step="0.001" label={t('quantity')} value={resQty} onChange={(e) => setResQty(e.target.value)} />
          <Select label="Reference Type" value={resRefType} onChange={(e) => setResRefType(e.target.value as typeof resRefType)}>
            <option value="manual">manual</option>
            <option value="transfer">transfer</option>
            <option value="order">order</option>
          </Select>
          <Input label="Notes" value={resNotes} onChange={(e) => setResNotes(e.target.value)} placeholder="Order / transfer reference" />
          {resError && (
            <div role="alert" className="rounded-[var(--radius-md)] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-ink)]">
              {resError}
            </div>
          )}
        </form>
      </Drawer>
    </section>
  );
}
