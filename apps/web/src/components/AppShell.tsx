import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../lib/api';
import { useAuthStore } from '../lib/auth';
import { useI18nStore, useT, type TranslationKey } from '../lib/i18n';
import { HealthStatus } from './HealthStatus';
import { NotificationBell } from './layout/NotificationBell';
import { OrgSwitcher } from './layout/OrgSwitcher';
import { ThemeToggle } from './layout/ThemeToggle';
import { Drawer } from './ui';

interface NavGroup {
  groupKey: TranslationKey;
  items: Array<{ to: string; key: TranslationKey; end?: boolean; permission?: string }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    groupKey: 'groupOverview',
    items: [{ to: '/', key: 'navDashboard', end: true }],
  },
  {
    groupKey: 'groupMasterData',
    items: [
      { to: '/products', key: 'navProducts', permission: 'product.read' },
      { to: '/warehouses', key: 'navWarehouses', permission: 'warehouse.read' },
      { to: '/suppliers', key: 'navSuppliers', permission: 'supplier.read' },
    ],
  },
  {
    groupKey: 'groupProcurement',
    items: [
      { to: '/purchase-orders', key: 'navPurchaseOrders', permission: 'purchase.read' },
      { to: '/goods-receipts', key: 'navGoodsReceipts', permission: 'receiving.read' },
    ],
  },
  {
    groupKey: 'groupWarehouseOps',
    items: [
      { to: '/inventory', key: 'navInventory', permission: 'inventory.read' },
      { to: '/transfers', key: 'navTransfers', permission: 'transfer.read' },
      { to: '/stock-counts', key: 'navStockCounts', permission: 'count.read' },
      { to: '/adjustments', key: 'navAdjustments', permission: 'inventory.read' },
    ],
  },
  {
    groupKey: 'groupGovernance',
    items: [
      { to: '/reports', key: 'navReports', permission: 'report.read' },
      { to: '/audit-logs', key: 'navAuditLogs', permission: 'audit.read' },
      { to: '/settings/users', key: 'navUserApprovals', permission: 'member.manage' },
      { to: '/settings/access', key: 'navRolesAccess', permission: 'member.read' },
      { to: '/settings/sessions', key: 'navSessions' },
    ],
  },
];

function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const t = useT();
  const user = useAuthStore((s) => s.user);
  const activeOrgId = useAuthStore((s) => s.activeOrganizationId);
  const activeOrg = user?.organizations.find((o) => o.id === activeOrgId);
  const permSet = activeOrg?.permissions ? new Set(activeOrg.permissions) : null;

  return (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label="Main navigation">
      {NAV_GROUPS.map((group) => {
        const visibleItems = group.items.filter(
          (item) => !item.permission || !permSet || permSet.has(item.permission),
        );
        if (visibleItems.length === 0) return null;
        return (
        <div key={group.groupKey} className="space-y-1">
          <div className="px-2.5 text-[11px] font-semibold text-[var(--ink-subtle)]">
            {t(group.groupKey)}
          </div>
          {visibleItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={onNavigate}
              className={({ isActive }) =>
                `sf-focus-ring block rounded-[var(--radius-md)] border-l-2 px-2.5 py-1.5 text-sm font-medium transition-colors ${
                  isActive
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                    : 'border-transparent text-[var(--ink-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--ink-primary)]'
                }`
              }
            >
              {t(item.key)}
            </NavLink>
          ))}
        </div>
        );
      })}
    </nav>
  );
}

export function AppShell() {
  const t = useT();
  const locale = useI18nStore((s) => s.locale);
  const toggleLocale = useI18nStore((s) => s.toggleLocale);
  const user = useAuthStore((s) => s.user);
  const clearAuth = useAuthStore((s) => s.clear);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  async function handleLogout() {
    try {
      await apiRequest('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // clear local state even if session already expired
    }
    clearAuth();
    qc.clear();
    navigate('/login', { replace: true });
  }

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      <a
        href="#main-content"
        className="sf-focus-ring sr-only fixed top-2 left-2 z-50 rounded-[var(--radius-md)] bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-medium text-[var(--ink-on-accent)] focus:not-sr-only"
      >
        Skip to content
      </a>
      <aside className="hidden w-60 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] md:flex">
        <div className="border-b border-[var(--border-hairline)] px-4 py-3.5">
          <div className="text-sm font-bold tracking-wide text-[var(--accent-primary)]">{t('appTitle')}</div>
          <div className="mt-0.5 text-xs text-[var(--ink-muted)]">{t('appSubtitle')}</div>
        </div>
        <SidebarNav />
        <div className="border-t border-[var(--border-hairline)] px-4 py-3">
          <HealthStatus />
        </div>
      </aside>

      <Drawer
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        title={t('appTitle')}
        subtitle={t('appSubtitle')}
        widthClassName="max-w-xs"
      >
        <SidebarNav onNavigate={() => setMobileMenuOpen(false)} />
      </Drawer>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 md:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label={t('openMenu')}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen(true)}
              className="sf-focus-ring inline-flex cursor-pointer items-center rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-surface-hover)] md:hidden"
            >
              ☰
            </button>
            <OrgSwitcher />
          </div>

          <div className="ml-auto flex items-center gap-2.5">
            <button
              type="button"
              onClick={toggleLocale}
              className="sf-focus-ring rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-surface-hover)]"
            >
              {locale === 'th' ? 'TH / EN' : 'EN / TH'}
            </button>
            <ThemeToggle />
            <NotificationBell />
            {user && (
              <>
                <span className="hidden text-xs font-medium text-[var(--ink-muted)] sm:inline">
                  {user.displayName || user.email}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="sf-focus-ring rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--ink-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--ink-primary)]"
                >
                  {t('signOut')}
                </button>
              </>
            )}
          </div>
        </header>

        <main id="main-content" className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 md:px-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
