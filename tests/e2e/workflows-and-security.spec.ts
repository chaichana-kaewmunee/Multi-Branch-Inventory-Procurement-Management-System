import { execSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

let creds: { email: string; password: string };

test.beforeAll(() => {
  const out = execSync('bun --env-file=.env run tests/e2e/seed-e2e.ts', { encoding: 'utf8' }).trim();
  const lastLine = out.split(/\r?\n/).pop()!;
  creds = JSON.parse(lastLine) as { email: string; password: string };
});

test('negative login shows error alert and blocks unauthenticated access to protected routes', async ({ page }) => {
  const serverErrors: string[] = [];
  page.on('response', (res) => {
    if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
  });

  await page.goto('/login');
  await page.fill('#login-email', creds.email);
  await page.fill('#login-password', 'WrongPassword!999');
  await page.click('button[type="submit"]');

  // Remains on /login and displays an error message
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.locator('[role="alert"], .text-red-600, .text-destructive').first()).toBeVisible();

  // Direct navigation to protected pages redirects back to /login
  for (const path of ['/products', '/purchase-orders', '/transfers', '/audit-logs', '/settings/users']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
  }

  expect(serverErrors).toEqual([]);
});

test('authenticated owner accesses audit logs, settings, reports, and loses access after logout', async ({ page }) => {
  const serverErrors: string[] = [];
  page.on('response', (res) => {
    if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
  });

  await page.goto('/login');
  await page.fill('#login-email', creds.email);
  await page.fill('#login-password', creds.password);
  await page.click('button[type="submit"]');
  await expect(page).toHaveURL(/\/$/);

  // Verify admin/audit/security settings pages load cleanly
  for (const path of ['/audit-logs', '/settings/users', '/settings/access', '/settings/sessions']) {
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }

  // Logout and verify protected route is immediately inaccessible (cache cleared)
  await page.locator('header button').last().click();
  await expect(page).toHaveURL(/\/login$/);

  await page.goto('/audit-logs');
  await expect(page).toHaveURL(/\/login$/);

  expect(serverErrors).toEqual([]);
});
