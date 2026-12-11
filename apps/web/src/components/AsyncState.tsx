import { useT } from '../lib/i18n';

export function LoadingState({ label }: { label?: string }) {
  const t = useT();
  return (
    <div className="flex items-center justify-center rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-sm text-slate-400">
      <span className="mr-2 inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-400" />
      {label ?? t('loading')}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message?: string;
  onRetry?: () => void;
}) {
  const t = useT();
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-rose-900/60 bg-rose-950/30 p-8 text-center">
      <p className="text-sm text-rose-300">{message || t('errorGeneric')}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg border border-rose-700 bg-rose-900/50 px-3 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-800/60"
        >
          {t('retry')}
        </button>
      )}
    </div>
  );
}

export function EmptyState({ label }: { label?: string }) {
  const t = useT();
  return (
    <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/30 p-10 text-center text-sm text-slate-400">
      {label ?? t('empty')}
    </div>
  );
}
