import { StrictMode, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom';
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
      { path: 'products', element: <ProductsPage /> },
      { path: 'warehouses', element: <WarehousesPage /> },
      { path: 'suppliers', element: <SuppliersPage /> },
      { path: 'purchase-orders', element: <PurchaseOrdersPage /> },
      { path: 'goods-receipts', element: <GoodsReceiptsPage /> },
      { path: 'transfers', element: <TransfersPage /> },
      { path: 'inventory', element: <InventoryPage /> },
      { path: 'stock-counts', element: <StockCountsPage /> },
      { path: 'adjustments', element: <AdjustmentsPage /> },
      { path: 'reports', element: <ReportsPage /> },
      { path: 'audit-logs', element: <AuditLogsPage /> },
      { path: 'settings/users', element: <UsersApprovalPage /> },
      { path: 'settings/access', element: <RolesAccessPage /> },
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
