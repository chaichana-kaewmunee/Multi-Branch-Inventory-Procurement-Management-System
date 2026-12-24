import { create } from 'zustand';

export interface AuthOrg {
  id: string;
  name: string;
  slug: string;
  permissions?: string[];
  canReadAuditLogs?: boolean;
  canReconcileAudit?: boolean;
}

export interface AuthUser {
  userId: string;
  email: string;
  displayName: string;
  csrfToken: string;
  organizations: AuthOrg[];
}

interface AuthState {
  user: AuthUser | null;
  activeOrganizationId: string | null;
  hydrated: boolean;
  setUser: (user: AuthUser | null) => void;
  setActiveOrganizationId: (orgId: string | null) => void;
  setHydrated: (hydrated: boolean) => void;
  clear: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  activeOrganizationId: null,
  hydrated: false,
  setUser: (user) =>
    set((prev) => ({
      user,
      activeOrganizationId:
        user?.organizations.some((o) => o.id === prev.activeOrganizationId)
          ? prev.activeOrganizationId
          : (user?.organizations[0]?.id ?? null),
      hydrated: true,
    })),
  setActiveOrganizationId: (activeOrganizationId) => set({ activeOrganizationId }),
  setHydrated: (hydrated) => set({ hydrated }),
  clear: () => set({ user: null, activeOrganizationId: null, hydrated: true }),
}));

export function useHasPermission(permission: string): boolean {
  const user = useAuthStore((s) => s.user);
  const activeOrgId = useAuthStore((s) => s.activeOrganizationId);
  const activeOrg = user?.organizations.find((o) => o.id === activeOrgId);
  if (!activeOrg?.permissions) return false;
  return activeOrg.permissions.includes(permission);
}

let inflightHydrate: Promise<AuthUser | null> | null = null;

export function hydrateAuth(): Promise<AuthUser | null> {
  if (inflightHydrate) return inflightHydrate;
  inflightHydrate = (async () => {
    try {
      const res = await fetch('/api/v1/auth/me', { credentials: 'include' });
      if (!res.ok) {
        useAuthStore.getState().clear();
        return null;
      }
      const json = (await res.json()) as { success: boolean; data?: AuthUser };
      if (json.success && json.data) {
        useAuthStore.getState().setUser(json.data);
        return json.data;
      }
      useAuthStore.getState().clear();
      return null;
    } catch {
      useAuthStore.getState().clear();
      return null;
    } finally {
      inflightHydrate = null;
    }
  })();
  return inflightHydrate;
}
