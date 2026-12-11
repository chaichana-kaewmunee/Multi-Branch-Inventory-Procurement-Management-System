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
      <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">{t('navDashboard')}</h1>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {cards.map((c) => (
          <div
            key={c.label}
            className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
          >
            <div className="text-xs font-medium text-[var(--ink-muted)]">{c.label}</div>
            <div className="sf-tabular mt-2 text-2xl font-bold text-[var(--ink-primary)]">{c.value}</div>
          </div>
        ))}
      </div>

      <section className="space-y-3">
        <h2 className="text-[var(--text-section)] font-semibold text-[var(--ink-primary)]">{t('lowStockTitle')}</h2>
        {lowStock.isLoading ? (
          <LoadingState />
        ) : lowStock.isError ? (
          <ErrorState message={lowStock.error.message} onRetry={() => void lowStock.refetch()} />
        ) : !lowStock.data || lowStock.data.items.length === 0 ? (
          <EmptyState />
        ) : (
          <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            <table className="w-full text-left text-[var(--text-table)]">
              <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] text-xs font-medium text-[var(--ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5">{t('warehouse')}</th>
                  <th className="px-4 py-2.5">{t('sku')}</th>
                  <th className="px-4 py-2.5">{t('product')}</th>
                  <th className="px-4 py-2.5 text-right">{t('quantity')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {lowStock.data.items.map((item) => (
                  <tr key={`${item.warehouseId}:${item.productId}`} className="hover:bg-[var(--bg-surface-hover)]">
                    <td className="px-4 py-2.5 text-[var(--ink-muted)]">
                      {item.warehouseCode} — {item.warehouseName}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs font-medium text-[var(--accent-primary)]">{item.sku}</td>
                    <td className="px-4 py-2.5 font-medium text-[var(--ink-primary)]">{item.productName}</td>
                    <td className="sf-tabular px-4 py-2.5 text-right font-mono font-semibold text-[var(--status-warning-ink)]">
                      {item.quantity}
                    </td>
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
