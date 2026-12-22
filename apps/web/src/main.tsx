import { StrictMode, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, Link, Navigate, RouterProvider } from 'react-router-dom';
import './index.css';
import { AppShell } from './components/AppShell';
import { LoadingState } from './components/AsyncState';
import { ToastViewport } from './components/ui';
import { ApiClientError } from './lib/api';
import { hydrateAuth, useAuthStore } from './lib/auth';
import { DashboardPage } from './pages/DashboardPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { AdjustmentsPage } from './pages/AdjustmentsPage';
import { AuditLogsPage } from './pages/AuditLogsPage';
import { GoodsReceiptsPage } from './pages/GoodsReceiptsPage';
import { InventoryPage } from './pages/InventoryPage';
import { LoginPage } from './pages/LoginPage';
import { ProductsPage } from './pages/ProductsPage';
import { PurchaseOrdersPage } from './pages/PurchaseOrdersPage';
import { RegisterPage } from './pages/RegisterPage';
import { ReportsPage } from './pages/ReportsPage';
import { RolesAccessPage } from './pages/RolesAccessPage';
import { SessionsPage } from './pages/SessionsPage';
import { StockCountsPage } from './pages/StockCountsPage';
import { SuppliersPage } from './pages/SuppliersPage';
import { TransfersPage } from './pages/TransfersPage';
import { UsersApprovalPage } from './pages/UsersApprovalPage';
import { WarehousesPage } from './pages/WarehousesPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => {
        if (error instanceof ApiClientError && (error.status === 401 || error.status === 403 || error.status === 404)) {
          return false;
        }
        return failureCount < 1;
      },
      refetchOnWindowFocus: false,
      staleTime: 30_000,
    },
  },
});

function RequireAuth({ children }: { children: ReactNode }) {
  const user = useAuthStore((s) => s.user);
  const hydrated = useAuthStore((s) => s.hydrated);

  if (!hydrated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] p-6">
        <LoadingState />
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

function RequirePermission({ permission, children }: { permission: string; children: ReactNode }) {
  const user = useAuthStore((s) => s.user);
  const activeOrgId = useAuthStore((s) => s.activeOrganizationId);
  const activeOrg = user?.organizations.find((o) => o.id === activeOrgId);
  const allowed = activeOrg?.permissions ? activeOrg.permissions.includes(permission) : false;

  if (!allowed) {
    return (
      <div className="flex min-h-[55vh] flex-col items-center justify-center space-y-3 text-center">
        <div className="rounded-[var(--radius-sm)] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-2.5 py-1 font-mono text-xs font-semibold text-[var(--status-danger-ink)]">
          403 Access Denied
        </div>
        <h1 className="text-lg font-semibold text-[var(--ink-primary)]">Permission required</h1>
        <p className="max-w-sm text-xs text-[var(--ink-muted)]">
          Your active role does not have <code className="font-mono">{permission}</code> access in this organization.
        </p>
        <Link
          to="/"
          className="sf-focus-ring rounded-[var(--radius-md)] bg-[var(--accent-primary)] px-4 py-2 text-xs font-medium text-[var(--ink-on-accent)] hover:bg-[var(--accent-primary-hover)]"
        >
          Back to Dashboard
        </Link>
      </div>
    );
  }
  return <>{children}</>;
}

const router = createBrowserRouter([
  {
    path: '/login',
    element: <LoginPage />,
  },
  {
    path: '/register',
    element: <RegisterPage />,
  },
  {
    path: '/',
    element: (
      <RequireAuth>
        <AppShell />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'products', element: <RequirePermission permission="product.read"><ProductsPage /></RequirePermission> },
      { path: 'warehouses', element: <RequirePermission permission="warehouse.read"><WarehousesPage /></RequirePermission> },
      { path: 'suppliers', element: <RequirePermission permission="supplier.read"><SuppliersPage /></RequirePermission> },
      { path: 'purchase-orders', element: <RequirePermission permission="purchase.read"><PurchaseOrdersPage /></RequirePermission> },
      { path: 'goods-receipts', element: <RequirePermission permission="receiving.read"><GoodsReceiptsPage /></RequirePermission> },
      { path: 'transfers', element: <RequirePermission permission="transfer.read"><TransfersPage /></RequirePermission> },
      { path: 'inventory', element: <RequirePermission permission="inventory.read"><InventoryPage /></RequirePermission> },
      { path: 'stock-counts', element: <RequirePermission permission="count.read"><StockCountsPage /></RequirePermission> },
      { path: 'adjustments', element: <RequirePermission permission="inventory.read"><AdjustmentsPage /></RequirePermission> },
      { path: 'reports', element: <RequirePermission permission="report.read"><ReportsPage /></RequirePermission> },
      { path: 'audit-logs', element: <RequirePermission permission="audit.read"><AuditLogsPage /></RequirePermission> },
      { path: 'settings/users', element: <RequirePermission permission="member.manage"><UsersApprovalPage /></RequirePermission> },
      { path: 'settings/access', element: <RequirePermission permission="member.read"><RolesAccessPage /></RequirePermission> },
      { path: 'settings/sessions', element: <SessionsPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

function RootApp() {
  const userId = useAuthStore((s) => s.user?.userId ?? null);

  useEffect(() => {
    void hydrateAuth();
  }, []);

  // Clear React Query cache whenever auth user clears (401 expiry/revocation) or switches (F26/F27/F28)
  useEffect(() => {
    queryClient.clear();
  }, [userId]);

  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <ToastViewport />
    </QueryClientProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RootApp />
  </StrictMode>,
);
