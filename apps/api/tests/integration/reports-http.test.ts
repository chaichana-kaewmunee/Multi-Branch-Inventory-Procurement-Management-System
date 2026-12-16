import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Elysia } from 'elysia';
import { eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from '@stockflow/database';
import { createSession } from '../../src/auth/service.js';
import { postStockMovement } from '../../src/inventory/stock.js';
import { createPurchaseOrder, transitionPurchaseOrder } from '../../src/procurement/purchase-order-service.js';
import { reportRoutes } from '../../src/routes/reports.js';
import { auditRoutes } from '../../src/routes/audit.js';
import { escapeCsvCell, getInventoryValuation } from '../../src/reports/service.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const app = new Elysia().use(reportRoutes).use(auditRoutes);

let orgA: string;
let orgB: string;
let branchA: string;
let branchB: string;
let warehouseA: string;
let warehouseB: string;
let unitA: string;
let productA: string;
let productLow: string;
let supplierA: string;
let supplierB: string;

async function roleId(name: string): Promise<string> {
  const [row] = await db.select({ id: schema.roles.id }).from(schema.roles).where(eq(schema.roles.name, name));
  if (!row) throw new Error(`role ${name} not seeded`);
  return row.id;
}

async function userWithRole(tag: string, roleName: string, org = orgA, branchScoped = true) {
  const [u] = await db
    .insert(schema.users)
    .values({ email: `rep-${tag}-${run}@test.local`, passwordHash: 'x', displayName: tag })
    .returning({ id: schema.users.id });
  const [m] = await db
    .insert(schema.memberships)
    .values({ organizationId: org, userId: u!.id })
    .returning({ id: schema.memberships.id });
  if (org === orgA && branchScoped) {
    await db.insert(schema.userBranchAccess).values({ membershipId: m!.id, branchId: branchA });
  }
  await db.insert(schema.membershipRoles).values({ membershipId: m!.id, roleId: await roleId(roleName) });
  const issued = await createSession(u!.id);
  return { token: issued.token, csrf: issued.csrfToken, userId: u!.id };
}

type S = { token: string; csrf: string };

function req(method: string, path: string, s: S, org: string, body?: unknown) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    cookie: `sf_session=${s.token}`,
    'x-csrf-token': s.csrf,
    'x-active-organization': org,
  };
  return app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

beforeAll(async () => {
  await seedRbac(db);
  const [a] = await db
    .insert(schema.organizations)
    .values({ name: `Rep A ${run}`, slug: `rep-a-${run}` })
    .returning({ id: schema.organizations.id });
  const [b] = await db
    .insert(schema.organizations)
    .values({ name: `Rep B ${run}`, slug: `rep-b-${run}` })
    .returning({ id: schema.organizations.id });
  orgA = a!.id;
  orgB = b!.id;

  const [br] = await db
    .insert(schema.branches)
    .values({ organizationId: orgA, name: 'Main', code: `RP${run}` })
    .returning({ id: schema.branches.id });
  branchA = br!.id;

  const [wh] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgA, branchId: branchA, code: `RPW${run}`, name: 'WH Rep' })
    .returning({ id: schema.warehouses.id });
  warehouseA = wh!.id;

  const [brB] = await db
    .insert(schema.branches)
    .values({ organizationId: orgA, name: 'Second', code: `R2${run}` })
    .returning({ id: schema.branches.id });
  branchB = brB!.id;
  const [whB] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgA, branchId: branchB, code: `R2W${run}`, name: 'WH Rep Second' })
    .returning({ id: schema.warehouses.id });
  warehouseB = whB!.id;

  const [un] = await db
    .insert(schema.productUnits)
    .values({ organizationId: orgA, name: `pcs-rp-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  unitA = un!.id;

  const [p1] = await db
    .insert(schema.products)
    .values({ organizationId: orgA, sku: `RP1-${run}`, name: 'Item One', unitId: unitA, unitCost: '25' })
    .returning({ id: schema.products.id });
  const [p2] = await db
    .insert(schema.products)
    .values({ organizationId: orgA, sku: `RP2-${run}`, name: 'Item Low', unitId: unitA })
    .returning({ id: schema.products.id });
  productA = p1!.id;
  productLow = p2!.id;

  const [sup] = await db
    .insert(schema.suppliers)
    .values({ organizationId: orgA, name: `Sup Rep ${run}`, isActive: true })
    .returning({ id: schema.suppliers.id });
  const [supB] = await db
    .insert(schema.suppliers)
    .values({ organizationId: orgA, name: `Zulu Supplier ${run}`, isActive: true })
    .returning({ id: schema.suppliers.id });
  supplierA = sup!.id;
  supplierB = supB!.id;

  const seeder = await userWithRole('seed1', 'manager');
  const approver = await userWithRole('seed2', 'manager');
  await db.insert(schema.purchaseOrders).values({
    organizationId: orgA,
    warehouseId: warehouseA,
    supplierId: supplierB,
    documentNo: `PO-CANCEL-${run}`,
    status: 'cancelled',
    createdBy: seeder.userId,
  });

  await postStockMovement({
    organizationId: orgA,
    warehouseId: warehouseA,
    productId: productA,
    delta: '20',
    movementType: 'receive',
    referenceType: 'test_seed',
    referenceId: crypto.randomUUID(),
    createdBy: seeder.userId,
  });

  await postStockMovement({
    organizationId: orgA,
    warehouseId: warehouseA,
    productId: productLow,
    delta: '3',
    movementType: 'receive',
    referenceType: 'test_seed',
    referenceId: crypto.randomUUID(),
    createdBy: seeder.userId,
  });

  const po = await createPurchaseOrder(orgA, seeder.userId, {
    supplierId: supplierA,
    warehouseId: warehouseA,
    items: [{ productId: productA, orderedQuantity: 10, unitCost: 25 }],
  });
  if (!po.ok) throw new Error('PO create failed');
  await transitionPurchaseOrder(orgA, seeder.userId, po.value.id, 'submit');
  await transitionPurchaseOrder(orgA, approver.userId, po.value.id, 'approve');

  await postStockMovement({
    organizationId: orgA,
    warehouseId: warehouseB,
    productId: productA,
    delta: '40',
    movementType: 'receive',
    referenceType: 'test_seed',
    referenceId: crypto.randomUUID(),
    createdBy: seeder.userId,
  });
  const poB = await createPurchaseOrder(orgA, seeder.userId, {
    supplierId: supplierA,
    warehouseId: warehouseB,
    items: [{ productId: productA, orderedQuantity: 2, unitCost: 999 }],
  });
  if (!poB.ok) throw new Error('Second branch PO create failed');
  await transitionPurchaseOrder(orgA, seeder.userId, poB.value.id, 'submit');
  await transitionPurchaseOrder(orgA, approver.userId, poB.value.id, 'approve');
});

afterAll(async () => {
  await closeDb();
});

describe('Reports, CSV export, and Audit HTTP', () => {
  it.each(['=1+1', '+SUM(A1:A2)', '@SUM(A1:A2)', '\t=1+1', '\r=1+1', '\n=1+1', ' \t=1+1'])(
    'neutralizes CSV formula prefix %j',
    (value) => {
      const escaped = escapeCsvCell(value);
      expect(escaped.replace(/^"/, '').startsWith("'")).toBe(true);
    },
  );

  it('auditor can read dashboard and all 6 report endpoints matching seeded data', async () => {
    const sAud = await userWithRole('aud', 'auditor');

    const dash = await req('GET', '/api/v1/reports/dashboard', sAud, orgA);
    expect(dash.status).toBe(200);
    const dashBody = (await dash.json()) as { data: Record<string, unknown> };
    expect(dashBody.data.activeProducts).toBe(2);
    expect(dashBody.data.totalStockUnits).toBe('23.000');
    expect(dashBody.data.openPurchaseOrders).toBe(1);
    expect(dashBody.data.lowStockItems).toBe(1);

    const val = await req('GET', '/api/v1/reports/inventory-valuation', sAud, orgA);
    expect(val.status).toBe(200);
    const valBody = (await val.json()) as {
      data: {
        items: Array<{ sku: string; totalValue: string; unitCost: string }>;
        summary: { totalValue: string; totalUnits: string };
      };
    };
    expect(valBody.data.summary.totalValue).toBe('500.00'); // 20 * 25 + 3 * 0
    expect(valBody.data.summary.totalUnits).toBe('23.000');
    expect(valBody.data.items.find((item) => item.sku === `RP1-${run}`)?.unitCost).toBe('25.00');

    const firstPage = await req('GET', '/api/v1/reports/inventory-valuation?page=1&limit=1', sAud, orgA);
    const firstPageBody = (await firstPage.json()) as {
      data: { items: unknown[]; summary: { totalValue: string; totalUnits: string } };
    };
    expect(firstPageBody.data.items).toHaveLength(1);
    expect(firstPageBody.data.summary).toEqual({ totalUnits: '23.000', totalValue: '500.00' });

    const mov = await req('GET', '/api/v1/reports/stock-movements', sAud, orgA);
    expect(mov.status).toBe(200);
    const movBody = (await mov.json()) as { data: { total: number } };
    expect(movBody.data.total).toBe(2);

    const pur = await req('GET', '/api/v1/reports/purchase-summary', sAud, orgA);
    expect(pur.status).toBe(200);
    const purBody = (await pur.json()) as {
      data: { items: Array<{ supplierId: string; totalAmount: string; poCount: number }>; total: number };
    };
    expect(purBody.data.items[0]!.totalAmount).toBe('250.00');
    expect(purBody.data.items[0]!.poCount).toBe(1);
    expect(purBody.data.total).toBe(2);
    const secondPage = await req('GET', '/api/v1/reports/purchase-summary?page=2&limit=1', sAud, orgA);
    const secondPageBody = (await secondPage.json()) as {
      data: { items: Array<{ supplierId: string; totalAmount: string }>; total: number };
    };
    expect(secondPageBody.data.items).toHaveLength(1);
    expect(secondPageBody.data.items[0]!.supplierId).toBe(supplierB);
    expect(secondPageBody.data.items[0]!.totalAmount).toBe('0.00');
    expect(secondPageBody.data.total).toBe(2);

    const aging = await req('GET', '/api/v1/reports/stock-aging', sAud, orgA);
    expect(aging.status).toBe(200);
    const agingBody = (await aging.json()) as { data: { items: Array<{ bucket: string }> } };
    expect(agingBody.data.items).toHaveLength(2);
    expect(agingBody.data.items[0]!.bucket).toBe('0-30');

    const low = await req('GET', '/api/v1/reports/low-stock?threshold=5', sAud, orgA);
    expect(low.status).toBe(200);
    const lowBody = (await low.json()) as { data: { items: Array<{ productId: string }> } };
    expect(lowBody.data.items).toHaveLength(1);
    expect(lowBody.data.items[0]!.productId).toBe(productLow);
  });

  it('supports ?format=csv export on report endpoints', async () => {
    const sAud = await userWithRole('aud-csv', 'auditor');
    const res = await req('GET', '/api/v1/reports/inventory-valuation?format=csv', sAud, orgA);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    const text = await res.text();
    const lines = text.split('\r\n');
    expect(lines[0]).toBe('warehouseCode,warehouseName,sku,productName,quantity,unitCost,totalValue');
    expect(lines.length).toBe(3);
    expect(text).not.toContain(`R2W${run}`);
  });

  it('values inventory from per-warehouse WAC instead of the current product cost', async () => {
    await postStockMovement({
      organizationId: orgA,
      warehouseId: warehouseA,
      productId: productA,
      delta: '2',
      unitCost: '9',
      movementType: 'receipt',
      referenceType: 'test',
      referenceId: crypto.randomUUID(),
      createdBy: (await userWithRole('wac-value', 'manager')).userId,
    });

    const valuation = await getInventoryValuation(orgA, new Set([warehouseA]), {
      warehouseId: warehouseA,
    });
    const item = valuation.items.find((row) => row.productId === productA);
    expect(item?.unitCost).toBe('23.55');
    expect(item?.totalValue).toBe('518.00');
  });

  it('audit-logs, notifications, and audit/reconcile work with tenant isolation', async () => {
    const sAud = await userWithRole('aud-log', 'auditor');
    const sOwnerA = await userWithRole('own-log', 'owner', orgA, false);
    const sOwnerB = await userWithRole('own-orgb', 'owner', orgB, false);
    const sOrgWide = await userWithRole('aud-wide', 'owner', orgA, false);

    // Branch-scoped auditor is denied org-wide audit logs (F11)
    const deniedLogsRes = await req('GET', '/api/v1/audit-logs', sAud, orgA);
    expect(deniedLogsRes.status).toBe(403);

    const logsRes = await req('GET', '/api/v1/audit-logs', sOwnerA, orgA);
    expect(logsRes.status).toBe(200);
    const logsBody = (await logsRes.json()) as { data: { total: number } };
    expect(logsBody.data.total).toBeGreaterThan(0);

    const orgBLogsRes = await req('GET', '/api/v1/audit-logs', sOwnerB, orgB);
    expect(orgBLogsRes.status).toBe(200);
    expect(((await orgBLogsRes.json()) as { data: { total: number } }).data.total).toBe(0);

    const recRes = await req('POST', '/api/v1/audit/reconcile', sAud, orgA, {});
    expect(recRes.status).toBe(200);
    const scopedRec = (await recRes.json()) as { data: { mismatches: number; totalRows: number; details: Array<{ warehouseId: string }> } };
    expect(scopedRec.data.mismatches).toBe(0);
    expect(scopedRec.data.totalRows).toBe(2);
    expect(scopedRec.data.details.every((row) => row.warehouseId === warehouseA)).toBe(true);

    const wideRecRes = await req('POST', '/api/v1/audit/reconcile', sOrgWide, orgA, {});
    expect(wideRecRes.status).toBe(200);
    const wideRec = (await wideRecRes.json()) as { data: { totalRows: number } };
    expect(wideRec.data.totalRows).toBe(3);

    const wideReports = await req('GET', '/api/v1/reports/stock-movements', sOrgWide, orgA);
    expect(((await wideReports.json()) as { data: { total: number } }).data.total).toBe(4);

    const [notif] = await db
      .insert(schema.notifications)
      .values({ organizationId: orgA, userId: sAud.userId, title: 'Low Stock', body: 'Item Low below 5' })
      .returning();

    const listNotif = await req('GET', '/api/v1/notifications', sAud, orgA);
    expect(listNotif.status).toBe(200);
    expect(((await listNotif.json()) as { data: { items: unknown[] } }).data.items).toHaveLength(1);

    const markRead = await req('POST', `/api/v1/notifications/${notif!.id}/read`, sAud, orgA, {});
    expect(markRead.status).toBe(200);
    expect(((await markRead.json()) as { data: { isRead: boolean } }).data.isRead).toBe(true);
  });

  it('preserves exact decimal precision for large dashboard stock totals', async () => {
    await db.insert(schema.stockBalances).values({
      organizationId: orgA,
      warehouseId: warehouseB,
      productId: productLow,
      quantity: '999999999999999.999',
      unitCost: '0',
    });

    const owner = await userWithRole('aud-large-total', 'owner', orgA, false);
    const response = await req('GET', '/api/v1/reports/dashboard', owner, orgA);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { totalStockUnits: string } };
    expect(body.data.totalStockUnits).toBe('1000000000000064.999');
  });
});
