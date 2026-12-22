import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { EmptyState, ErrorState, LoadingState } from '../components/AsyncState';
import { Badge, DataTable } from '../components/ui';
import { apiRequest } from '../lib/api';
import { useAuthStore, useHasPermission } from '../lib/auth';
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
  const user = useAuthStore((s) => s.user);
  const canReadReports = useHasPermission('report.read');
  const canReadProducts = useHasPermission('product.read');
  const canReadWarehouses = useHasPermission('warehouse.read');
  const canReadInventory = useHasPermission('inventory.read');
  const canReadPurchases = useHasPermission('purchase.read');
  const canReadReceiving = useHasPermission('receiving.read');
  const canReadTransfers = useHasPermission('transfer.read');
  const canReadCounts = useHasPermission('count.read');

  const dash = useQuery({
    queryKey: ['reports', 'dashboard'],
    queryFn: () => apiRequest<DashboardData>('/api/v1/reports/dashboard'),
    enabled: canReadReports,
  });

  const lowStock = useQuery({
    queryKey: ['reports', 'low-stock'],
    queryFn: () => apiRequest<{ items: LowStockRow[]; total: number }>('/api/v1/reports/low-stock?limit=10'),
    enabled: canReadReports,
  });

  if (!canReadReports) {
    const shortcuts = [
      { to: '/products', label: t('navProducts'), show: canReadProducts },
      { to: '/warehouses', label: t('navWarehouses'), show: canReadWarehouses },
      { to: '/inventory', label: t('navInventory'), show: canReadInventory },
      { to: '/purchase-orders', label: t('navPurchaseOrders'), show: canReadPurchases },
      { to: '/goods-receipts', label: t('navGoodsReceipts'), show: canReadReceiving },
      { to: '/transfers', label: t('navTransfers'), show: canReadTransfers },
      { to: '/stock-counts', label: t('navStockCounts'), show: canReadCounts },
      { to: '/adjustments', label: t('navAdjustments'), show: canReadInventory },
    ].filter((s) => s.show);

    return (
      <div className="space-y-6">
        <div className="border-b border-[var(--border-hairline)] pb-4">
          <h1 className="text-[var(--text-page-title)] font-semibold tracking-tight text-[var(--ink-primary)]">
            {t('navDashboard')}
          </h1>
          <p className="mt-1 text-xs text-[var(--ink-muted)]">
            {user?.displayName || user?.email}
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shortcuts.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className="sf-focus-ring block rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-sm font-medium text-[var(--ink-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]"
            >
              {item.label}
            </Link>
          ))}
        </div>
      </div>
    );
  }

  if (dash.isLoading) return <LoadingState />;
  if (dash.isError) return <ErrorState message={dash.error.message} onRetry={() => void dash.refetch()} />;
  if (!dash.data) return <EmptyState />;

  const d = dash.data;

  const attentionItems = [
    {
      label: t('kpiLowStockItems'),
      value: d.lowStockItems,
      to: '/reports',
      alert: d.lowStockItems > 0,
    },
    {
      label: t('kpiOpenPurchaseOrders'),
      value: d.openPurchaseOrders,
      to: '/purchase-orders',
      alert: false,
    },
    {
      label: t('kpiPendingTransfers'),
      value: d.pendingTransfers,
      to: '/transfers',
      alert: false,
    },
  ];

  const ledgerMetrics = [
    { label: t('kpiActiveProducts'), value: d.activeProducts, to: '/products' },
    { label: t('kpiActiveWarehouses'), value: d.activeWarehouses, to: '/warehouses' },
    { label: t('kpiTotalStockUnits'), value: d.totalStockUnits, to: '/reports' },
    { label: t('kpiTotalMovements'), value: d.totalMovements, to: '/reports' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-4">
        <h1 className="text-[var(--text-page-title)] font-semibold tracking-tight text-[var(--ink-primary)]">{t('navDashboard')}</h1>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/purchase-orders"
            className="sf-focus-ring rounded-[var(--radius-md)] bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-medium text-[var(--ink-on-accent)] transition-colors hover:bg-[var(--accent-primary-hover)]"
          >
            {t('navPurchaseOrders')}
          </Link>
          <Link
            to="/goods-receipts"
            className="sf-focus-ring rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--ink-primary)] transition-colors hover:bg-[var(--bg-surface-hover)]"
          >
            {t('navGoodsReceipts')}
          </Link>
        </div>
      </div>

      {/* Operational Attention Strip: actionable queues */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {attentionItems.map((item) => (
          <Link
            key={item.label}
            to={item.to}
            className={`sf-focus-ring block rounded-[var(--radius-lg)] border p-4 transition-colors ${
              item.alert
                ? 'border-[var(--status-warning-border)] bg-[var(--status-warning-bg)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-xs font-medium ${
                  item.alert ? 'text-[var(--status-warning-ink)]' : 'text-[var(--ink-muted)]'
                }`}
              >
                {item.label}
              </span>
              {item.alert && <Badge variant="warning">Attention</Badge>}
            </div>
            <div
              className={`sf-tabular mt-2 font-mono text-2xl font-bold ${
                item.alert ? 'text-[var(--status-warning-ink)]' : 'text-[var(--ink-primary)]'
              }`}
            >
              {item.value}
            </div>
          </Link>
        ))}
      </div>

      {/* Inventory Ledger Summary Strip: balanced 4-column hairline bar */}
      <div className="grid grid-cols-2 divide-x divide-y divide-[var(--border-hairline)] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] lg:grid-cols-4 lg:divide-y-0">
        {ledgerMetrics.map((m) => (
          <Link
            key={m.label}
            to={m.to}
            className="sf-focus-ring block px-4 py-3.5 transition-colors hover:bg-[var(--bg-surface-hover)]"
          >
            <div className="text-xs font-medium text-[var(--ink-muted)]">{m.label}</div>
            <div className="sf-tabular mt-1 font-mono text-lg font-semibold text-[var(--ink-primary)]">{m.value}</div>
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
