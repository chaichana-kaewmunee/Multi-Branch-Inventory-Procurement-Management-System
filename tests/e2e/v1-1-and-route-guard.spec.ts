import { execSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

interface SeedData {
  orgId: string;
  whAId: string;
  whBId: string;
  unitId: string;
  productId: string;
  supplierId: string;
  manager: { email: string; password: string };
  owner: { email: string; password: string };
  branchBStaff: { email: string; password: string };
  realStaff: { email: string; password: string };
}

let seed: SeedData;

test.beforeAll(() => {
  const out = execSync('bun --env-file=.env run tests/e2e/seed-multi-role.ts', { encoding: 'utf8' }).trim();
  const lastLine = out.split(/\r?\n/).pop()!;
  seed = JSON.parse(lastLine) as SeedData;
});

async function loginUi(page: import('@playwright/test').Page, email: string, password: string) {
  await page.goto('/login');
  await page.fill('#login-email', email);
  await page.fill('#login-password', password);
  await page.click('button[type="submit"]');
  await expect(page).toHaveURL(/\/$/);
}

async function logoutUi(page: import('@playwright/test').Page) {
  await page.locator('header button').last().click();
  await expect(page).toHaveURL(/\/login$/);
}

test('route guard blocks unauthorized URLs and V1.1 PR + Stock Reservation flows succeed', async ({ page }) => {
  const serverErrors: string[] = [];
  page.on('response', (res) => {
    if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
  });

  // 1. Staff logs in -> direct URL access to /reports & /settings/users redirects cleanly to / without Permission denied box
  await loginUi(page, seed.realStaff.email, seed.realStaff.password);
  await expect(page.getByText(/Permission denied/i)).toHaveCount(0);
  await page.goto('/reports');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText(/Permission denied/i)).toHaveCount(0);
  await page.goto('/settings/users');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText(/Permission denied/i)).toHaveCount(0);

  // 2. Staff creates and submits a Purchase Requisition (PR)
  await page.goto('/purchase-orders');
  await page.getByRole('button', { name: 'Requisitions (PR)' }).click();
  await page.getByRole('button', { name: /\+ New PR/i }).click();
  await expect(page.locator('form#pr-form select').nth(0).locator('option').first()).toBeAttached();
  await expect(page.locator('form#pr-form select').nth(1).locator('option').first()).toBeAttached();
  const prReason = `E2E PR ${Date.now().toString(36)}`;
  await page.locator('form#pr-form input[placeholder="Restock low items"]').fill(prReason);
  await page.getByRole('button', { name: /Create Draft PR/i }).click();
  await expect(page.getByText(prReason)).toBeVisible();

  const prRow = page.locator('tr', { hasText: prReason });
  await prRow.getByRole('button', { name: 'Submit' }).click();
  await expect(prRow.getByText('submitted')).toBeVisible();
  await logoutUi(page);

  // 3. Owner approves PR and converts it to a Draft PO
  await loginUi(page, seed.owner.email, seed.owner.password);
  await page.goto('/purchase-orders');
  await page.getByRole('button', { name: 'Requisitions (PR)' }).click();
  const ownerPrRow = page.locator('tr', { hasText: prReason });
  await ownerPrRow.getByRole('button', { name: 'Approve' }).click();
  await expect(ownerPrRow.getByText('approved')).toBeVisible();
  await ownerPrRow.getByRole('button', { name: 'Convert to PO' }).click();
  await page.getByRole('button', { name: /Create Draft PO/i }).click();
  await expect(page.getByText(/Converted PR to Draft PO/i)).toBeVisible();

  // 4. Owner checks Stock Reservations tab
  await page.goto('/inventory');
  await page.getByRole('button', { name: 'Reservations' }).click();
  await expect(page.getByRole('button', { name: /\+ Reserve Stock/i })).toBeVisible();

  expect(serverErrors).toEqual([]);
});
