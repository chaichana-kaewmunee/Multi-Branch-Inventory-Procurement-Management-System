import { execSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

let creds: { email: string; password: string };

test.beforeAll(() => {
  const out = execSync('bun --env-file=.env run tests/e2e/seed-e2e.ts', { encoding: 'utf8' }).trim();
  const lastLine = out.split(/\r?\n/).pop()!;
  creds = JSON.parse(lastLine) as { email: string; password: string };
});

test('end-to-end business lifecycle: login -> sessions -> audit trail -> unauthorized check -> logout revocation', async ({
  page,
}) => {
  const serverErrors: string[] = [];
  page.on('response', (res) => {
    if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
  });

  // 1. Login via UI
  await page.goto('/login');
  await page.fill('#login-email', creds.email);
  await page.fill('#login-password', creds.password);
  await page.click('button[type="submit"]');
  await expect(page).toHaveURL(/\/$/);

  // 2. Verify active session is visible in /settings/sessions
  await page.goto('/settings/sessions');
  await expect(page).toHaveURL(/\/settings\/sessions$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  // 3. Verify authenticated API session returns 200 on /api/v1/auth/me,
  //    403 on forged X-Active-Organization, and 200 on /api/v1/audit-logs with valid org header
  const apiCheck = await page.evaluate(async () => {
    const meRes = await fetch('/api/v1/auth/me', { credentials: 'include' });
    const meBody = (await meRes.json()) as {
      data?: {
        activeOrganizationId?: string;
        memberships?: Array<{ organizationId: string }>;
        organizations?: Array<{ organizationId: string; id?: string }>;
      };
    };
    const orgId =
      meBody.data?.activeOrganizationId ??
      meBody.data?.memberships?.[0]?.organizationId ??
      meBody.data?.organizations?.[0]?.organizationId ??
      meBody.data?.organizations?.[0]?.id ??
      '';

    const forgedAudit = await fetch('/api/v1/audit-logs', {
      credentials: 'include',
      headers: { 'x-active-organization': '00000000-0000-0000-0000-000000000000' },
    });
    const validAudit = await fetch('/api/v1/audit-logs', {
      credentials: 'include',
      headers: { 'x-active-organization': orgId },
    });
    return {
      meStatus: meRes.status,
      forgedAuditStatus: forgedAudit.status,
      validAuditStatus: validAudit.status,
    };
  });
  expect(apiCheck.meStatus).toBe(200);
  expect(apiCheck.forgedAuditStatus).toBe(403);
  expect(apiCheck.validAuditStatus).toBe(200);

  // 4. Verify CSRF protection blocks state-changing POST without X-CSRF-Token
  const csrfBlockedStatus = await page.evaluate(async () => {
    const res = await fetch('/api/v1/auth/logout', {
      method: 'POST',
      credentials: 'include',
    });
    return res.status;
  });
  expect(csrfBlockedStatus).toBe(403);

  // 5. Logout via UI (proper CSRF-authenticated revocation)
  await page.locator('header button').last().click();
  await expect(page).toHaveURL(/\/login$/);

  // 6. Verify session is revoked: /api/v1/auth/me returns 401 and /audit-logs returns 401
  const postLogoutMe = await page.evaluate(async () => {
    const res = await fetch('/api/v1/auth/me', { credentials: 'include' });
    return res.status;
  });
  expect(postLogoutMe).toBe(401);

  const postLogoutAudit = await page.evaluate(async () => {
    const res = await fetch('/api/v1/audit-logs', { credentials: 'include' });
    return res.status;
  });
  expect(postLogoutAudit).toBe(401);

  expect(serverErrors).toEqual([]);
});
