import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../../lib/auth';
import { useT } from '../../lib/i18n';

export function OrgSwitcher() {
  const t = useT();
  const qc = useQueryClient();
  const orgs = useAuthStore((s) => s.user?.organizations ?? []);
  const activeOrgId = useAuthStore((s) => s.activeOrganizationId);
  const setActiveOrganizationId = useAuthStore((s) => s.setActiveOrganizationId);

  if (orgs.length === 0) return null;

  return (
    <label className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
      <span className="sr-only">{t('activeOrg')}</span>
      <select
        aria-label={t('activeOrg')}
        value={activeOrgId ?? ''}
        onChange={(e) => {
          setActiveOrganizationId(e.target.value);
          // Remove cached queries immediately so previous-org data is never displayed while refetching (F26/F27/F28)
          qc.removeQueries();
        }}
        className="sf-focus-ring rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--ink-primary)]"
      >
        {orgs.map((org) => (
          <option key={org.id} value={org.id}>
            {org.name}
          </option>
        ))}
      </select>
    </label>
  );
}
