import { useHealth } from '@/lib/api';

export function HealthStatus() {
  const { data, isLoading, isError } = useHealth();
  const health = data?.success ? data.data : undefined;

  return (
    <div className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface-subtle)] p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-[var(--ink-muted)]">API status</span>
        {isLoading && <span className="text-[var(--ink-subtle)]">checking…</span>}
        {isError && <span className="font-medium text-[var(--status-danger-ink)]">unreachable</span>}
        {health && (
          <span
            className={
              health.status === 'ok'
                ? 'font-medium text-[var(--status-success-ink)]'
                : 'font-medium text-[var(--status-warning-ink)]'
            }
          >
            {health.status} · db {health.database} · {health.latencyMs}ms
          </span>
        )}
      </div>
    </div>
  );
}
