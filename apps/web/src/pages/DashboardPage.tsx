import { useQuery } from '@tanstack/react-query';
import { EmptyState, ErrorState, LoadingState } from '../components/AsyncState';
import { apiRequest } from '../lib/api';
import { useT } from '../lib/i18n';

interface DashboardData {
  activeProducts: number;
  activeWarehouses: number;
  totalStockUnits: string;
  openPurchaseOrders: number;
  pendingTransfers: number;
  lowStockItems: number;
  totalMovements: number;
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

export function DashboardPage() {
  const t = useT();

  const dash = useQuery({
    queryKey: ['reports', 'dashboard'],
    queryFn: () => apiRequest<DashboardData>('/api/v1/reports/dashboard'),
  });

  const lowStock = useQuery({
    queryKey: ['reports', 'low-stock'],
    queryFn: () => apiRequest<{ items: LowStockRow[]; total: number }>('/api/v1/reports/low-stock?limit=10'),
  });

  if (dash.isLoading) return <LoadingState />;
  if (dash.isError) return <ErrorState message={dash.error.message} onRetry={() => void dash.refetch()} />;
  if (!dash.data) return <EmptyState />;

  const d = dash.data;
  const cards = [
    { label: t('kpiActiveProducts'), value: d.activeProducts },
    { label: t('kpiActiveWarehouses'), value: d.activeWarehouses },
    { label: t('kpiTotalStockUnits'), value: d.totalStockUnits },
    { label: t('kpiOpenPurchaseOrders'), value: d.openPurchaseOrders },
    { label: t('kpiPendingTransfers'), value: d.pendingTransfers },
    { label: t('kpiLowStockItems'), value: d.lowStockItems },
    { label: t('kpiTotalMovements'), value: d.totalMovements },
  ];

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold text-white">{t('navDashboard')}</h1>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="text-xs text-slate-400">{c.label}</div>
            <div className="mt-2 text-2xl font-bold text-white">{c.value}</div>
          </div>
        ))}
      </div>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-200">{t('lowStockTitle')}</h2>
        {lowStock.isLoading ? (
          <LoadingState />
        ) : lowStock.isError ? (
          <ErrorState message={lowStock.error.message} onRetry={() => void lowStock.refetch()} />
        ) : !lowStock.data || lowStock.data.items.length === 0 ? (
          <EmptyState />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-800">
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
                {lowStock.data.items.map((item) => (
                  <tr key={`${item.warehouseId}:${item.productId}`} className="hover:bg-slate-900/40">
                    <td className="px-4 py-2.5 text-slate-300">
                      {item.warehouseCode} — {item.warehouseName}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-emerald-300">{item.sku}</td>
                    <td className="px-4 py-2.5 text-white">{item.productName}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-amber-300">{item.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
