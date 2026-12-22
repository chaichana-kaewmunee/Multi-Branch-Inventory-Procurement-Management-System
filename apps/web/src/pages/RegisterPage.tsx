import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Input, useToastStore } from '../components/ui';
import { ThemeToggle } from '../components/layout/ThemeToggle';
import { apiRequest, ApiClientError } from '../lib/api';
import { useI18nStore, useT } from '../lib/i18n';

export function RegisterPage() {
  const t = useT();
  const locale = useI18nStore((s) => s.locale);
  const toggleLocale = useI18nStore((s) => s.toggleLocale);
  const pushToast = useToastStore((s) => s.push);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [organizationSlug, setOrganizationSlug] = useState(searchParams.get('org') ?? '');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const missingRules: string[] = [];
  if (password.length < 12) missingRules.push(t('passwordMinHint'));
  if (!/[A-Z]/.test(password)) missingRules.push(t('passwordNeedUpper'));
  if (!/[a-z]/.test(password)) missingRules.push(t('passwordNeedLower'));
  if (!/[0-9]/.test(password)) missingRules.push(t('passwordNeedDigit'));
  if (!/[^A-Za-z0-9]/.test(password)) missingRules.push(t('passwordNeedSpecial'));

  const passwordMismatch = confirmPassword.length > 0 && confirmPassword !== password;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!organizationSlug.trim() || !displayName.trim() || !email.trim() || missingRules.length > 0) {
      setError(t('registerValidationError'));
      return;
    }
    if (confirmPassword !== password) {
      setError(t('passwordMismatch'));
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest('/api/v1/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          organizationSlug: organizationSlug.trim().toLowerCase(),
          displayName: displayName.trim(),
          email: email.trim(),
          password,
        }),
      });
      pushToast(t('registerPendingSuccess'), 'success');
      navigate('/login', { replace: true });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : t('errorGeneric'));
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
            {t('registerSubtitle')}
          </h2>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-emerald-100/90">
            Accounts are scoped to your organization and reviewed by an administrator before branch access is granted.
          </p>
        </div>
        <div className="grid grid-cols-3 gap-4 border-t border-white/15 pt-6 font-mono text-xs">
          <div>
            <div className="text-emerald-200/80">Isolation</div>
            <div className="mt-1 font-semibold">Tenant-bound</div>
          </div>
          <div>
            <div className="text-emerald-200/80">Approval</div>
            <div className="mt-1 font-semibold">Admin gated</div>
          </div>
          <div>
            <div className="text-emerald-200/80">Passwords</div>
            <div className="mt-1 font-semibold">Argon2id</div>
          </div>
        </div>
      </aside>

      <div className="flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <div className="mb-6 flex items-start justify-between gap-2">
            <div>
              <h1 className="text-lg font-bold tracking-tight text-[var(--accent-primary)]">{t('registerTitle')}</h1>
              <p className="mt-0.5 text-xs text-[var(--ink-muted)]">{t('registerSubtitle')}</p>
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
              id="register-org"
              label="Organization Code"
              value={organizationSlug}
              onChange={(e) => setOrganizationSlug(e.target.value)}
              placeholder="acme-corp"
            />
            <Input
              id="register-name"
              label={t('displayName')}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Alex Chen"
            />
            <Input
              id="register-email"
              type="email"
              autoComplete="email"
              label={t('email')}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="alex@company.com"
            />
            <div>
              <Input
                id="register-password"
                type="password"
                autoComplete="new-password"
                label={t('password')}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              {password.length > 0 && missingRules.length > 0 && (
                <ul className="mt-1.5 space-y-0.5 text-[11px] text-[var(--status-danger-ink)]" aria-live="polite">
                  {missingRules.map((msg) => (
                    <li key={msg}>• {msg}</li>
                  ))}
                </ul>
              )}
            </div>
            <Input
              id="register-confirm-password"
              type="password"
              autoComplete="new-password"
              label={t('confirmPassword')}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              error={passwordMismatch ? t('passwordMismatch') : undefined}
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
              {t('createAccount')}
            </Button>
          </form>

          <p className="mt-4 text-center text-xs text-[var(--ink-muted)]">
            {t('haveAccount')}{' '}
            <Link to="/login" className="font-medium text-[var(--accent-primary)] hover:underline">
              {t('signIn')}
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
