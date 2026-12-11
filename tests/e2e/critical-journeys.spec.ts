import { execSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

let creds: { email: string; password: string };

test.beforeAll(() => {
  const out = execSync('bun --env-file=.env run tests/e2e/seed-e2e.ts', { encoding: 'utf8' }).trim();
  const lastLine = out.split(/\r?\n/).pop()!;
  creds = JSON.parse(lastLine) as { email: string; password: string };
});

test('critical journeys: login, dashboard, i18n, navigation, reports, and logout', async ({ page }) => {
  const serverErrors: string[] = [];
  page.on('response', (res) => {
    if (res.status() >= 500) {
      serverErrors.push(`${res.status()} ${res.url()}`);
    }
  });

  // 1. Unauthenticated user redirects to /login
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);

  // 2. Sign in with seeded E2E credentials
  await page.fill('#login-email', creds.email);
  await page.fill('#login-password', creds.password);
  await page.click('button[type="submit"]');

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText('E2E Owner')).toBeVisible();

  // 3. Toggle i18n TH <-> EN
  const langBtn = page.locator('header button').first();
  await langBtn.click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  // 4. Navigate through core modules
  const links = ['/products', '/warehouses', '/suppliers', '/purchase-orders', '/goods-receipts', '/transfers', '/stock-counts', '/reports'];
  for (const href of links) {
    await page.locator(`aside nav a[href="${href}"]`).click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
  }

  // 5. Reports tabs & CSV export response
  await page.getByRole('button', { name: 'Low Stock' }).click();
  await expect(page.getByText('E2E Widget')).toBeVisible();

  // 6. Logout
  await page.locator('header button').last().click();
  await expect(page).toHaveURL(/\/login$/);

  expect(serverErrors).toEqual([]);
});
