import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { EmptyState, ErrorState, LoadingState } from '../components/AsyncState';
import { Badge, DataTable } from '../components/ui';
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
    { label: t('kpiActiveProducts'), value: d.activeProducts, to: '/products' },
    { label: t('kpiActiveWarehouses'), value: d.activeWarehouses, to: '/warehouses' },
    { label: t('kpiTotalStockUnits'), value: d.totalStockUnits, to: '/reports' },
    { label: t('kpiOpenPurchaseOrders'), value: d.openPurchaseOrders, to: '/purchase-orders' },
    { label: t('kpiPendingTransfers'), value: d.pendingTransfers, to: '/transfers' },
    { label: t('kpiLowStockItems'), value: d.lowStockItems, to: '/reports', alert: d.lowStockItems > 0 },
    { label: t('kpiTotalMovements'), value: d.totalMovements, to: '/reports' },
  ];

  const quickActions = [
    { to: '/products', label: t('navProducts') },
    { to: '/purchase-orders', label: t('navPurchaseOrders') },
    { to: '/goods-receipts', label: t('navGoodsReceipts') },
    { to: '/transfers', label: t('navTransfers') },
    { to: '/stock-counts', label: t('navStockCounts') },
    { to: '/reports', label: t('navReports') },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[var(--text-page-title)] font-semibold text-[var(--ink-primary)]">{t('navDashboard')}</h1>
        <div className="flex flex-wrap gap-2">
          {quickActions.map((a) => (
            <Link
              key={a.to}
              to={a.to}
              className="sf-focus-ring rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--ink-primary)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
            >
              {a.label}
            </Link>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {cards.map((c) => (
          <Link
            key={c.label}
            to={c.to}
            className="sf-focus-ring block rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 transition-colors hover:border-[var(--border-strong)]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--ink-muted)]">{c.label}</span>
              {c.alert && <Badge variant="warning">Low</Badge>}
            </div>
            <div className="sf-tabular mt-2 text-2xl font-bold text-[var(--ink-primary)]">{c.value}</div>
          </Link>
        ))}
      </div>

      <section className="space-y-3">
        <h2 className="text-[var(--text-section)] font-semibold text-[var(--ink-primary)]">{t('lowStockTitle')}</h2>
        <DataTable
          rows={lowStock.data?.items ?? []}
          rowKey={(item) => `${item.warehouseId}:${item.productId}`}
          loading={lowStock.isLoading}
          error={lowStock.isError ? lowStock.error.message : null}
          onRetry={() => void lowStock.refetch()}
          columns={[
            {
              key: 'warehouse',
              header: t('warehouse'),
              render: (item) => (
                <span className="text-[var(--ink-muted)]">
                  {item.warehouseCode} — {item.warehouseName}
                </span>
              ),
            },
            {
              key: 'sku',
              header: t('sku'),
              render: (item) => <span className="font-mono text-xs font-medium text-[var(--accent-primary)]">{item.sku}</span>,
            },
            {
              key: 'product',
              header: t('product'),
              render: (item) => <span className="font-medium text-[var(--ink-primary)]">{item.productName}</span>,
            },
            {
              key: 'quantity',
              header: t('quantity'),
              align: 'right',
              numeric: true,
              render: (item) => (
                <span className="sf-tabular font-mono font-semibold text-[var(--status-warning-ink)]">{item.quantity}</span>
              ),
            },
          ]}
        />
      </section>
    </div>
  );
}
