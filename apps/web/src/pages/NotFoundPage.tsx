import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center space-y-4 text-center">
      <div className="font-mono text-4xl font-bold text-[var(--accent-primary)]">404</div>
      <h1 className="text-lg font-semibold text-[var(--ink-primary)]">Page not found</h1>
      <p className="max-w-sm text-xs text-[var(--ink-muted)]">
        The page you requested does not exist or has been moved.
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
