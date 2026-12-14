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

test('multi-role procurement & transfer journey: PO -> approve -> GRN -> transfer -> Branch A/B isolation', async ({
  page,
}) => {
  const serverErrors: string[] = [];
  page.on('response', (res) => {
    if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
  });

  // 1. Manager logs in, creates PO for Warehouse A, and submits it
  await loginUi(page, seed.manager.email, seed.manager.password);
  const poData = await page.evaluate(async (s) => {
    const me = await (await fetch('/api/v1/auth/me', { credentials: 'include' })).json();
    const csrf = (me as { data?: { csrfToken?: string } }).data?.csrfToken ?? '';
    const headers = {
      'content-type': 'application/json',
      'x-active-organization': s.orgId,
      'x-csrf-token': csrf,
    };

    const createRes = await fetch('/api/v1/purchase-orders', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({
        supplierId: s.supplierId,
        warehouseId: s.whAId,
        expectedDate: '2030-06-01',
        items: [{ productId: s.productId, orderedQuantity: 10, unitCost: 50 }],
      }),
    });
    const created = (await createRes.json()) as { data?: { id: string; items?: Array<{ id: string }> } };
    const poId = created.data?.id ?? '';

    const submitRes = await fetch(`/api/v1/purchase-orders/${poId}/submit`, {
      method: 'POST',
      credentials: 'include',
      headers,
    });
    return {
      createStatus: createRes.status,
      submitStatus: submitRes.status,
      poId,
      poItemId: created.data?.items?.[0]?.id ?? '',
    };
  }, seed);

  expect(poData.createStatus).toBe(201);
  expect(poData.submitStatus).toBe(200);
  await logoutUi(page);

  // 2. Owner logs in, approves PO, posts GRN (+10 in WH A), and transfers 4 from WH A -> WH B
  await loginUi(page, seed.owner.email, seed.owner.password);
  const flow = await page.evaluate(
    async ({ s, po }) => {
      const me = await (await fetch('/api/v1/auth/me', { credentials: 'include' })).json();
      const csrf = (me as { data?: { csrfToken?: string } }).data?.csrfToken ?? '';
      const headers = {
        'content-type': 'application/json',
        'x-active-organization': s.orgId,
        'x-csrf-token': csrf,
      };

      const approveRes = await fetch(`/api/v1/purchase-orders/${po.poId}/approve`, {
        method: 'POST',
        credentials: 'include',
        headers,
      });

      const poDetail = (await (
        await fetch(`/api/v1/purchase-orders/${po.poId}`, { credentials: 'include', headers })
      ).json()) as { data?: { items?: Array<{ id: string }> } };
      const poItemId = po.poItemId || poDetail.data?.items?.[0]?.id || '';

      const grnCreateRes = await fetch('/api/v1/goods-receipts', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          poId: po.poId,
          warehouseId: s.whAId,
          receivedDate: '2026-12-15',
          items: [{ poItemId, receivedQuantity: '10', damagedQuantity: '0' }],
        }),
      });
      const grnCreated = (await grnCreateRes.json()) as { data?: { grn?: { id: string }; id?: string } };
      const grnId = grnCreated.data?.grn?.id ?? grnCreated.data?.id ?? '';

      const grnPostRes = await fetch(`/api/v1/goods-receipts/${grnId}/post`, {
        method: 'POST',
        credentials: 'include',
        headers,
      });

      const trfCreateRes = await fetch('/inventory/transfers', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          sourceWarehouseId: s.whAId,
          destinationWarehouseId: s.whBId,
          items: [{ productId: s.productId, quantity: '4', unitId: s.unitId }],
        }),
      });
      const trfText = await trfCreateRes.text();
      const trfCreated = (() => {
        try {
          return JSON.parse(trfText) as { data?: { id: string } };
        } catch {
          return {};
        }
      })();
      const trfId = trfCreated.data?.id ?? '';

      const dispatchRes = await fetch(`/inventory/transfers/${trfId}/dispatch`, {
        method: 'POST',
        credentials: 'include',
        headers,
      });
      const receiveRes = await fetch(`/inventory/transfers/${trfId}/receive`, {
        method: 'POST',
        credentials: 'include',
        headers,
      });

      return {
        approveStatus: approveRes.status,
        grnCreateStatus: grnCreateRes.status,
        grnPostStatus: grnPostRes.status,
        trfCreateStatus: trfCreateRes.status,
        trfText,
        dispatchStatus: dispatchRes.status,
        receiveStatus: receiveRes.status,
      };
    },
    { s: seed, po: poData },
  );

  expect(flow.approveStatus).toBe(200);
  expect([200, 201]).toContain(flow.grnCreateStatus);
  expect(flow.grnPostStatus).toBe(200);
  expect([200, 201], `trfCreate=${flow.trfCreateStatus} body=${flow.trfText}`).toContain(flow.trfCreateStatus);
  expect(flow.dispatchStatus).toBe(200);
  expect(flow.receiveStatus).toBe(200);

  // Verify UI renders the created procurement & transfer pages cleanly
  for (const path of ['/purchase-orders', '/goods-receipts', '/transfers', '/audit-logs']) {
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
  await logoutUi(page);

  // 3. Negative Branch Isolation: Branch-B-only user cannot create a PO for Warehouse A (Branch A)
  await loginUi(page, seed.branchBStaff.email, seed.branchBStaff.password);
  const crossBranchStatus = await page.evaluate(async (s) => {
    const me = await (await fetch('/api/v1/auth/me', { credentials: 'include' })).json();
    const csrf = (me as { data?: { csrfToken?: string } }).data?.csrfToken ?? '';
    const res = await fetch('/api/v1/purchase-orders', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'content-type': 'application/json',
        'x-active-organization': s.orgId,
        'x-csrf-token': csrf,
      },
      body: JSON.stringify({
        supplierId: s.supplierId,
        warehouseId: s.whAId,
        expectedDate: '2030-06-01',
        items: [{ productId: s.productId, orderedQuantity: 2, unitCost: 10 }],
      }),
    });
    return res.status;
  }, seed);

  expect(crossBranchStatus).toBe(403);
  expect(serverErrors).toEqual([]);
});
