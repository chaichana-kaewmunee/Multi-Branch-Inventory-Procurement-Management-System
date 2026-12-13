import { execSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

let adminCreds: { email: string; password: string; orgSlug: string };

test.beforeAll(() => {
  const out = execSync('bun --env-file=.env run tests/e2e/seed-e2e.ts', { encoding: 'utf8' }).trim();
  const lastLine = out.split(/\r?\n/).pop()!;
  adminCreds = JSON.parse(lastLine) as { email: string; password: string; orgSlug: string };
});

test('account approval flow: register -> pending blocked -> admin approves -> user logs in', async ({ page }) => {
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const newEmail = `pending-${run}@stockflow.local`;
  const newPassword = 'ApprovalPass!123';
  const newName = `Pending User ${run}`;

  // 1. Register a new account via UI
  await page.goto('/register');
  await page.fill('#register-org', adminCreds.orgSlug);
  await page.fill('#register-name', newName);
  await page.fill('#register-email', newEmail);
  await page.fill('#register-password', newPassword);
  await page.fill('#register-confirm-password', newPassword);
  await page.click('button[type="submit"]');
  await expect(page).toHaveURL(/\/login$/);

  // 2. Pending user cannot sign in yet
  await page.fill('#login-email', newEmail);
  await page.fill('#login-password', newPassword);
  await page.click('button[type="submit"]');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);

  // 3. Admin signs in and approves the pending account
  await page.fill('#login-email', adminCreds.email);
  await page.fill('#login-password', adminCreds.password);
  await page.click('button[type="submit"]');
  await expect(page).toHaveURL(/\/$/);

  await page.click('aside nav a[href="/settings/users"]');
  await expect(page).toHaveURL(/\/settings\/users$/);
  const row = page.locator('tbody tr', { hasText: newEmail });
  await expect(row).toBeVisible();
  await row.locator('button').first().click();

  // Confirm approval in dialog
  await page.locator('[role="alertdialog"] button').last().click();
  await expect(row).toHaveCount(0);

  // 4. Admin logs out
  await page.locator('header button').last().click();
  await expect(page).toHaveURL(/\/login$/);

  // 5. Newly approved user can now sign in
  await page.fill('#login-email', newEmail);
  await page.fill('#login-password', newPassword);
  await page.click('button[type="submit"]');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText(newName)).toBeVisible();
});
