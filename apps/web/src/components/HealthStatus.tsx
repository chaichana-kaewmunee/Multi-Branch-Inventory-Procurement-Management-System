import { useHealth } from '@/lib/api';

export function HealthStatus() {
  const { data, isLoading, isError } = useHealth();
  const health = data?.success ? data.data : undefined;

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900 p-4 text-sm">
      <div className="flex items-center gap-2">
        <span className="font-medium text-slate-300">API status</span>
        {isLoading && <span className="text-slate-500">checking…</span>}
        {isError && <span className="text-red-400">unreachable</span>}
        {health && (
          <span className={health.status === 'ok' ? 'text-emerald-400' : 'text-amber-400'}>
            {health.status} · db {health.database} · {health.latencyMs}ms
          </span>
        )}
      </div>
    </div>
  );
}
