import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { apiRequest } from '../lib/api';
import { useAuthStore } from '../lib/auth';
import { useI18nStore, useT, type TranslationKey } from '../lib/i18n';
import { HealthStatus } from './HealthStatus';

const NAV_ITEMS: Array<{ to: string; key: TranslationKey; end?: boolean }> = [
  { to: '/', key: 'navDashboard', end: true },
  { to: '/products', key: 'navProducts' },
  { to: '/warehouses', key: 'navWarehouses' },
  { to: '/suppliers', key: 'navSuppliers' },
  { to: '/purchase-orders', key: 'navPurchaseOrders' },
  { to: '/goods-receipts', key: 'navGoodsReceipts' },
  { to: '/transfers', key: 'navTransfers' },
  { to: '/stock-counts', key: 'navStockCounts' },
  { to: '/reports', key: 'navReports' },
];

export function AppShell() {
  const t = useT();
  const locale = useI18nStore((s) => s.locale);
  const toggleLocale = useI18nStore((s) => s.toggleLocale);
  const user = useAuthStore((s) => s.user);
  const clearAuth = useAuthStore((s) => s.clear);
  const navigate = useNavigate();

  async function handleLogout() {
    try {
      await apiRequest('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // clear local state even if session already expired
    }
    clearAuth();
    navigate('/login', { replace: true });
  }

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-800 bg-slate-900/60 md:flex">
        <div className="border-b border-slate-800 px-5 py-4">
          <div className="text-base font-bold tracking-wider text-emerald-400">{t('appTitle')}</div>
          <div className="mt-0.5 text-xs text-slate-400">{t('appSubtitle')}</div>
        </div>
        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `block rounded-lg px-3 py-2 text-sm font-medium transition ${
                  isActive
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`
              }
            >
              {t(item.key)}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-slate-800 p-4">
          <HealthStatus />
        </div>
      </aside>

      <div className="flex flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-slate-800 bg-slate-950/90 px-6 py-3">
          <div className="text-sm font-semibold text-slate-200 md:hidden">{t('appTitle')}</div>
          <div className="ml-auto flex items-center gap-3">
            <button
              type="button"
              onClick={toggleLocale}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              {locale === 'th' ? 'TH / EN' : 'EN / TH'}
            </button>
            {user && (
              <>
                <span className="text-xs text-slate-400">{user.displayName || user.email}</span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
                >
                  {t('signOut')}
                </button>
              </>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
