import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Input } from '../components/ui';
import { ThemeToggle } from '../components/layout/ThemeToggle';
import { apiRequest, ApiClientError } from '../lib/api';
import { hydrateAuth } from '../lib/auth';
import { useI18nStore, useT } from '../lib/i18n';

export function LoginPage() {
  const t = useT();
  const locale = useI18nStore((s) => s.locale);
  const toggleLocale = useI18nStore((s) => s.toggleLocale);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError(`${t('email')} & ${t('password')} required`);
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password }),
      });
      queryClient.clear();
      await hydrateAuth();
      navigate('/', { replace: true });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError(t('errorGeneric'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid min-h-screen bg-[var(--bg-canvas)] text-[var(--ink-primary)] lg:grid-cols-2">
      <aside className="hidden flex-col justify-between border-r border-[var(--border-hairline)] bg-[#0f5c4d] p-10 text-white lg:flex">
        <div>
          <div className="font-mono text-xs font-semibold tracking-wider text-emerald-200">STOCKFLOW</div>
          <h2 className="mt-4 max-w-md text-2xl font-semibold tracking-tight">
            {t('appSubtitle')}
          </h2>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-emerald-100/90">
            Multi-branch stock ledger, purchase requisitions, goods receiving, and branch-scoped audit trail in one verifiable workspace.
          </p>
        </div>
        <div className="grid grid-cols-3 gap-4 border-t border-white/15 pt-6 font-mono text-xs">
          <div>
            <div className="text-emerald-200/80">Ledger</div>
            <div className="mt-1 font-semibold">Append-only</div>
          </div>
          <div>
            <div className="text-emerald-200/80">Scope</div>
            <div className="mt-1 font-semibold">Multi-branch</div>
          </div>
          <div>
            <div className="text-emerald-200/80">Costing</div>
            <div className="mt-1 font-semibold">Moving WAC</div>
          </div>
        </div>
      </aside>

      <div className="flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <div className="mb-6 flex items-start justify-between gap-2">
            <div>
              <h1 className="text-lg font-bold tracking-tight text-[var(--accent-primary)]">{t('appTitle')}</h1>
              <p className="mt-0.5 text-xs text-[var(--ink-muted)]">{t('loginSubtitle')}</p>
            </div>
            <div className="flex items-center gap-2">
              <ThemeToggle />
              <Button variant="secondary" size="sm" onClick={toggleLocale}>
                {locale.toUpperCase()}
              </Button>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              id="login-email"
              type="email"
              autoComplete="email"
              label={t('email')}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="owner@stockflow.local"
            />
            <Input
              id="login-password"
              type="password"
              autoComplete="current-password"
              label={t('password')}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />

            {error && (
              <div
                role="alert"
                className="rounded-[var(--radius-md)] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs text-[var(--status-danger-ink)]"
              >
                {error}
              </div>
            )}

            <Button type="submit" loading={submitting} className="w-full">
              {t('signIn')}
            </Button>
          </form>

          <p className="mt-4 text-center text-xs text-[var(--ink-muted)]">
            {t('noAccount')}{' '}
            <Link to="/register" className="font-medium text-[var(--accent-primary)] hover:underline">
              {t('createAccount')}
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
