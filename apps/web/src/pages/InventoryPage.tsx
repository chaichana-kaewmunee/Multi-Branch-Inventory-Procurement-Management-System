import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, DataTable } from '../components/ui';
import { apiRequest } from '../lib/api';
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

export function InventoryPage() {
  const t = useT();
  const [tab, setTab] = useState<'balances' | 'movements'>('balances');
  const [warehouseId, setWarehouseId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const warehouses = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiRequest<WarehouseRow[]>('/api/v1/warehouses'),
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
      ) : (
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
      )}
    </section>
  );
}
