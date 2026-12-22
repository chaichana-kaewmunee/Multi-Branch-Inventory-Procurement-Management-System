import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { EmptyState, ErrorState, LoadingState } from '../components/AsyncState';
import { apiRequest } from '../lib/api';
import { useT } from '../lib/i18n';

type ReportTab = 'valuation' | 'movements' | 'purchases' | 'aging' | 'low-stock';

interface WarehouseRow {
  id: string;
  code: string;
  name: string;
}

interface BranchRow {
  id: string;
  code: string;
  name: string;
}

interface ProductOption {
  id: string;
  sku: string;
  name: string;
}

interface SupplierOption {
  id: string;
  name: string;
}

interface ValuationRow {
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

interface PurchaseSummaryRow {
  supplierId: string;
  supplierName: string;
  poCount: number;
  openPoCount: number;
  receivedPoCount: number;
  totalAmount: string;
}

interface AgingRow {
  warehouseId: string;
  warehouseCode: string;
  productId: string;
  sku: string;
  productName: string;
  quantity: string;
  ageDays: number;
  bucket: string;
}

interface LowStockRow {
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string;
  productId: string;
  sku: string;
  productName: string;
  quantity: string;
}

const TAB_PATH: Record<ReportTab, string> = {
  valuation: '/api/v1/reports/inventory-valuation',
  movements: '/api/v1/reports/stock-movements',
  purchases: '/api/v1/reports/purchase-summary',
  aging: '/api/v1/reports/stock-aging',
  'low-stock': '/api/v1/reports/low-stock',
};

export function ReportsPage() {
  const t = useT();
  const [tab, setTab] = useState<ReportTab>('valuation');
  const [warehouseId, setWarehouseId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [productId, setProductId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [asOfDate, setAsOfDate] = useState('');
  const [threshold, setThreshold] = useState('');
  const [page, setPage] = useState(1);

  const warehouses = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiRequest<WarehouseRow[]>('/api/v1/warehouses'),
  });

  const branches = useQuery({
    queryKey: ['branches'],
    queryFn: () => apiRequest<BranchRow[]>('/api/v1/branches'),
    enabled: tab === 'valuation',
  });

  const products = useQuery({
    queryKey: ['products-all'],
    queryFn: () => apiRequest<{ items: ProductOption[] }>('/api/v1/products?limit=100'),
    enabled: tab === 'movements',
  });

  const suppliers = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => apiRequest<{ items: SupplierOption[] } | SupplierOption[]>('/api/v1/suppliers'),
    enabled: tab === 'purchases',
  });
  const supplierList = Array.isArray(suppliers.data) ? suppliers.data : (suppliers.data?.items ?? []);

  const params = new URLSearchParams();
  params.set('page', String(page));
  params.set('limit', '20');
  if (warehouseId && tab !== 'purchases') params.set('warehouseId', warehouseId);
  if (branchId && tab === 'valuation') params.set('branchId', branchId);
  if (productId && tab === 'movements') params.set('productId', productId);
  if (supplierId && tab === 'purchases') params.set('supplierId', supplierId);
  if ((tab === 'movements' || tab === 'purchases') && fromDate) {
    params.set('from', new Date(fromDate).toISOString());
  }
  if ((tab === 'movements' || tab === 'purchases') && toDate) {
    params.set('to', new Date(`${toDate}T23:59:59.999Z`).toISOString());
  }
  if (tab === 'aging' && asOfDate) {
    params.set('asOf', new Date(`${asOfDate}T23:59:59.999Z`).toISOString());
  }
  if (tab === 'low-stock' && threshold !== '' && Number(threshold) >= 0) {
    params.set('threshold', threshold);
  }

  const reportUrl = `${TAB_PATH[tab]}?${params.toString()}`;
  const report = useQuery({
    queryKey: ['report', tab, warehouseId, branchId, productId, supplierId, fromDate, toDate, asOfDate, threshold, page],
    queryFn: () =>
      apiRequest<{
        items: Array<Record<string, unknown>>;
        total: number;
        summary?: { totalUnits: string; totalValue: string };
      }>(reportUrl),
  });

  function handleExportCsv() {
    const csvParams = new URLSearchParams(params);
    csvParams.set('format', 'csv');
    window.open(`${TAB_PATH[tab]}?${csvParams.toString()}`, '_blank', 'noopener');
  }

  const tabs: Array<{ id: ReportTab; label: string }> = [
    { id: 'valuation', label: 'Valuation' },
    { id: 'movements', label: 'Movements' },
    { id: 'purchases', label: 'Purchases' },
    { id: 'aging', label: 'Stock Aging' },
    { id: 'low-stock', label: 'Low Stock' },
  ];

  const items = report.data?.items ?? [];
  const total = report.data?.total ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-[var(--ink-primary)]">{t('navReports')}</h1>
        <button
          type="button"
          onClick={handleExportCsv}
          className="rounded-lg bg-[var(--accent-primary)] px-3.5 py-1.5 text-xs font-semibold text-[var(--ink-on-accent)] hover:bg-[var(--accent-primary-hover)]"
        >
          {t('exportCsv')}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-hairline)] pb-3">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setTab(item.id);
              setPage(1);
            }}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              tab === item.id
                ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] font-semibold'
                : 'bg-[var(--bg-surface)] text-[var(--ink-muted)] hover:bg-[var(--bg-surface-hover)]'
            }`}
          >
            {item.label}
          </button>
        ))}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {tab === 'valuation' && (
            <select
              aria-label="Branch"
              value={branchId}
              onChange={(e) => {
                setBranchId(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]"
            >
              <option value="">{t('all')} — Branch</option>
              {(branches.data ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} — {b.name}
                </option>
              ))}
            </select>
          )}
          {tab === 'movements' && (
            <select
              aria-label={t('product')}
              value={productId}
              onChange={(e) => {
                setProductId(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]"
            >
              <option value="">{t('all')} — {t('product')}</option>
              {(products.data?.items ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} — {p.name}
                </option>
              ))}
            </select>
          )}
          {tab === 'purchases' && (
            <select
              aria-label={t('navSuppliers')}
              value={supplierId}
              onChange={(e) => {
                setSupplierId(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]"
            >
              <option value="">{t('all')} — {t('navSuppliers')}</option>
              {supplierList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          {(tab === 'movements' || tab === 'purchases') && (
            <>
              <input
                type="date"
                aria-label="From date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  setPage(1);
                }}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--ink-primary)]"
              />
              <input
                type="date"
                aria-label="To date"
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value);
                  setPage(1);
                }}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--ink-primary)]"
              />
            </>
          )}
          {tab === 'aging' && (
            <input
              type="date"
              aria-label="As of date"
              value={asOfDate}
              onChange={(e) => {
                setAsOfDate(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--ink-primary)]"
            />
          )}
          {tab === 'low-stock' && (
            <input
              type="number"
              min="0"
              aria-label="Low stock threshold"
              placeholder="Threshold (10)"
              value={threshold}
              onChange={(e) => {
                setThreshold(e.target.value);
                setPage(1);
              }}
              className="w-32 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--ink-primary)]"
            />
          )}
          {tab !== 'purchases' && (
            <select
              aria-label={t('warehouse')}
              value={warehouseId}
              onChange={(e) => {
                setWarehouseId(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--ink-primary)]"
            >
              <option value="">{t('all')} — {t('warehouse')}</option>
              {(warehouses.data ?? []).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} — {w.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {tab === 'valuation' && report.data?.summary && (
        <div className="flex gap-4 text-xs text-[var(--ink-muted)]">
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2">
            {t('kpiTotalStockUnits')}: <span className="font-mono text-[var(--ink-primary)]">{report.data.summary.totalUnits}</span>
          </div>
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2">
            {t('totalValue')}: <span className="font-mono text-[var(--accent-primary)] font-medium">{report.data.summary.totalValue}</span>
          </div>
        </div>
      )}

      {report.isLoading ? (
        <LoadingState />
      ) : report.isError ? (
        <ErrorState message={report.error.message} onRetry={() => void report.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[var(--border-hairline)]">
          {tab === 'valuation' && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-xs text-[var(--ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5">{t('warehouse')}</th>
                  <th className="px-4 py-2.5">{t('sku')}</th>
                  <th className="px-4 py-2.5">{t('product')}</th>
                  <th className="px-4 py-2.5 text-right">{t('quantity')}</th>
                  <th className="px-4 py-2.5 text-right">{t('unitCost')}</th>
                  <th className="px-4 py-2.5 text-right">{t('totalValue')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {(items as unknown as ValuationRow[]).map((r) => (
                  <tr key={`${r.warehouseId}:${r.productId}`}>
                    <td className="px-4 py-2 text-[var(--ink-muted)]">{r.warehouseCode}</td>
                    <td className="px-4 py-2 font-mono text-xs text-[var(--accent-primary)] font-medium">{r.sku}</td>
                    <td className="px-4 py-2 text-[var(--ink-primary)]">{r.productName}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.quantity}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.unitCost}</td>
                    <td className="px-4 py-2 text-right font-mono text-[var(--accent-primary)] font-medium">{r.totalValue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'movements' && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-xs text-[var(--ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5">Time</th>
                  <th className="px-4 py-2.5">{t('warehouse')}</th>
                  <th className="px-4 py-2.5">{t('sku')}</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5 text-right">{t('quantity')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {(items as unknown as MovementRow[]).map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2 text-xs text-[var(--ink-muted)]">{new Date(r.createdAt).toLocaleString()}</td>
                    <td className="px-4 py-2 text-[var(--ink-muted)]">{r.warehouseCode}</td>
                    <td className="px-4 py-2 font-mono text-xs text-[var(--accent-primary)] font-medium">{r.sku}</td>
                    <td className="px-4 py-2 text-[var(--ink-primary)]">{r.movementType}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'purchases' && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-xs text-[var(--ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5">{t('navSuppliers')}</th>
                  <th className="px-4 py-2.5 text-right">POs</th>
                  <th className="px-4 py-2.5 text-right">Open</th>
                  <th className="px-4 py-2.5 text-right">Received</th>
                  <th className="px-4 py-2.5 text-right">{t('totalValue')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {(items as unknown as PurchaseSummaryRow[]).map((r) => (
                  <tr key={r.supplierId}>
                    <td className="px-4 py-2 text-[var(--ink-primary)]">{r.supplierName}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.poCount}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.openPoCount}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.receivedPoCount}</td>
                    <td className="px-4 py-2 text-right font-mono text-[var(--accent-primary)] font-medium">{r.totalAmount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'aging' && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-xs text-[var(--ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5">{t('warehouse')}</th>
                  <th className="px-4 py-2.5">{t('sku')}</th>
                  <th className="px-4 py-2.5">{t('product')}</th>
                  <th className="px-4 py-2.5 text-right">{t('quantity')}</th>
                  <th className="px-4 py-2.5 text-right">Age (days)</th>
                  <th className="px-4 py-2.5">Bucket</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {(items as unknown as AgingRow[]).map((r) => (
                  <tr key={`${r.warehouseId}:${r.productId}`}>
                    <td className="px-4 py-2 text-[var(--ink-muted)]">{r.warehouseCode}</td>
                    <td className="px-4 py-2 font-mono text-xs text-[var(--accent-primary)] font-medium">{r.sku}</td>
                    <td className="px-4 py-2 text-[var(--ink-primary)]">{r.productName}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.quantity}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.ageDays}</td>
                    <td className="px-4 py-2 font-mono text-xs text-[var(--status-warning-ink)] font-medium">{r.bucket}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'low-stock' && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-xs text-[var(--ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5">{t('warehouse')}</th>
                  <th className="px-4 py-2.5">{t('sku')}</th>
                  <th className="px-4 py-2.5">{t('product')}</th>
                  <th className="px-4 py-2.5 text-right">{t('quantity')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {(items as unknown as LowStockRow[]).map((r) => (
                  <tr key={`${r.warehouseId}:${r.productId}`}>
                    <td className="px-4 py-2 text-[var(--ink-muted)]">{r.warehouseCode} — {r.warehouseName}</td>
                    <td className="px-4 py-2 font-mono text-xs text-[var(--accent-primary)] font-medium">{r.sku}</td>
                    <td className="px-4 py-2 text-[var(--ink-primary)]">{r.productName}</td>
                    <td className="px-4 py-2 text-right font-mono text-[var(--status-warning-ink)] font-medium">{r.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
        <span>{t('page')} {page} ({total})</span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded border border-[var(--border-strong)] px-2.5 py-1 disabled:opacity-40"
          >
            {t('previous')}
          </button>
          <button
            type="button"
            disabled={page * 20 >= total}
            onClick={() => setPage((p) => p + 1)}
            className="rounded border border-[var(--border-strong)] px-2.5 py-1 disabled:opacity-40"
          >
            {t('next')}
          </button>
        </div>
      </div>
    </div>
  );
}
