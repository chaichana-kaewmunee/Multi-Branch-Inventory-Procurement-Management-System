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
  const [page, setPage] = useState(1);

  const warehouses = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiRequest<WarehouseRow[]>('/api/v1/warehouses'),
  });

  const params = new URLSearchParams();
  params.set('page', String(page));
  params.set('limit', '20');
  if (warehouseId && tab !== 'purchases') params.set('warehouseId', warehouseId);

  const reportUrl = `${TAB_PATH[tab]}?${params.toString()}`;
  const report = useQuery({
    queryKey: ['report', tab, warehouseId, page],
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
        <h1 className="text-xl font-semibold text-white">{t('navReports')}</h1>
        <button
          type="button"
          onClick={handleExportCsv}
          className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
        >
          {t('exportCsv')}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-3">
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
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {item.label}
          </button>
        ))}

        {tab !== 'purchases' && (
          <select
            value={warehouseId}
            onChange={(e) => {
              setWarehouseId(e.target.value);
              setPage(1);
            }}
            className="ml-auto rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200"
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

      {tab === 'valuation' && report.data?.summary && (
        <div className="flex gap-4 text-xs text-slate-300">
          <div className="rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2">
            {t('kpiTotalStockUnits')}: <span className="font-mono text-white">{report.data.summary.totalUnits}</span>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2">
            {t('totalValue')}: <span className="font-mono text-emerald-300">{report.data.summary.totalValue}</span>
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
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          {tab === 'valuation' && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-slate-900/80 text-xs text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">{t('warehouse')}</th>
                  <th className="px-4 py-2.5">{t('sku')}</th>
                  <th className="px-4 py-2.5">{t('product')}</th>
                  <th className="px-4 py-2.5 text-right">{t('quantity')}</th>
                  <th className="px-4 py-2.5 text-right">{t('unitCost')}</th>
                  <th className="px-4 py-2.5 text-right">{t('totalValue')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {(items as unknown as ValuationRow[]).map((r) => (
                  <tr key={`${r.warehouseId}:${r.productId}`}>
                    <td className="px-4 py-2 text-slate-300">{r.warehouseCode}</td>
                    <td className="px-4 py-2 font-mono text-xs text-emerald-300">{r.sku}</td>
                    <td className="px-4 py-2 text-white">{r.productName}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.quantity}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.unitCost}</td>
                    <td className="px-4 py-2 text-right font-mono text-emerald-300">{r.totalValue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'movements' && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-slate-900/80 text-xs text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">Time</th>
                  <th className="px-4 py-2.5">{t('warehouse')}</th>
                  <th className="px-4 py-2.5">{t('sku')}</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5 text-right">{t('quantity')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {(items as unknown as MovementRow[]).map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2 text-xs text-slate-400">{new Date(r.createdAt).toLocaleString()}</td>
                    <td className="px-4 py-2 text-slate-300">{r.warehouseCode}</td>
                    <td className="px-4 py-2 font-mono text-xs text-emerald-300">{r.sku}</td>
                    <td className="px-4 py-2 text-slate-200">{r.movementType}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'purchases' && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-slate-900/80 text-xs text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">{t('navSuppliers')}</th>
                  <th className="px-4 py-2.5 text-right">POs</th>
                  <th className="px-4 py-2.5 text-right">Open</th>
                  <th className="px-4 py-2.5 text-right">Received</th>
                  <th className="px-4 py-2.5 text-right">{t('totalValue')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {(items as unknown as PurchaseSummaryRow[]).map((r) => (
                  <tr key={r.supplierId}>
                    <td className="px-4 py-2 text-white">{r.supplierName}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.poCount}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.openPoCount}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.receivedPoCount}</td>
                    <td className="px-4 py-2 text-right font-mono text-emerald-300">{r.totalAmount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'aging' && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-slate-900/80 text-xs text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">{t('warehouse')}</th>
                  <th className="px-4 py-2.5">{t('sku')}</th>
                  <th className="px-4 py-2.5">{t('product')}</th>
                  <th className="px-4 py-2.5 text-right">{t('quantity')}</th>
                  <th className="px-4 py-2.5 text-right">Age (days)</th>
                  <th className="px-4 py-2.5">Bucket</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {(items as unknown as AgingRow[]).map((r) => (
                  <tr key={`${r.warehouseId}:${r.productId}`}>
                    <td className="px-4 py-2 text-slate-300">{r.warehouseCode}</td>
                    <td className="px-4 py-2 font-mono text-xs text-emerald-300">{r.sku}</td>
                    <td className="px-4 py-2 text-white">{r.productName}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.quantity}</td>
                    <td className="px-4 py-2 text-right font-mono">{r.ageDays}</td>
                    <td className="px-4 py-2 font-mono text-xs text-amber-300">{r.bucket}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'low-stock' && (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-slate-900/80 text-xs text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">{t('warehouse')}</th>
                  <th className="px-4 py-2.5">{t('sku')}</th>
                  <th className="px-4 py-2.5">{t('product')}</th>
                  <th className="px-4 py-2.5 text-right">{t('quantity')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {(items as unknown as LowStockRow[]).map((r) => (
                  <tr key={`${r.warehouseId}:${r.productId}`}>
                    <td className="px-4 py-2 text-slate-300">{r.warehouseCode} — {r.warehouseName}</td>
                    <td className="px-4 py-2 font-mono text-xs text-emerald-300">{r.sku}</td>
                    <td className="px-4 py-2 text-white">{r.productName}</td>
                    <td className="px-4 py-2 text-right font-mono text-amber-300">{r.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>{t('page')} {page} ({total})</span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded border border-slate-700 px-2.5 py-1 disabled:opacity-40"
          >
            {t('previous')}
          </button>
          <button
            type="button"
            disabled={page * 20 >= total}
            onClick={() => setPage((p) => p + 1)}
            className="rounded border border-slate-700 px-2.5 py-1 disabled:opacity-40"
          >
            {t('next')}
          </button>
        </div>
      </div>
    </div>
  );
}
