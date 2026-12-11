import { useThemeStore } from '../../lib/theme';
import { useT } from '../../lib/i18n';

export function ThemeToggle() {
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);
  const t = useT();
  const isDark = theme === 'dark';

  return (
    <span
      role="switch"
      aria-checked={isDark}
      aria-label={t('toggleTheme')}
      title={isDark ? t('themeDark') : t('themeLight')}
      tabIndex={0}
      onClick={toggleTheme}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleTheme();
        }
      }}
      className="sf-focus-ring inline-flex cursor-pointer select-none items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--ink-primary)] transition-colors hover:bg-[var(--bg-surface-hover)]"
    >
      <span aria-hidden="true" className="text-sm leading-none">
        {isDark ? '☾' : '☀'}
      </span>
      <span className="hidden sm:inline">{isDark ? t('themeDark') : t('themeLight')}</span>
    </span>
  );
}
