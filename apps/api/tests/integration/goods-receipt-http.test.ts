import { afterAll, beforeAll, describe, expect, it, beforeEach } from 'vitest';
import { Elysia } from 'elysia';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from '@stockflow/database';
import { createSession } from '../../src/auth/service.js';
import { createIdempotencyContext } from '../../src/idempotency.js';
import { goodsReceiptRoutes } from '../../src/routes/goods-receipts.js';
import { purchaseOrderRoutes } from '../../src/routes/purchase-orders.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const app = new Elysia()
  .use(purchaseOrderRoutes)
  .use(goodsReceiptRoutes);

let orgA: string;
let branchA: string;
let warehouseA: string;
let unitA: string;
let productA: string;
let supplierA: string;

async function roleId(name: string): Promise<string> {
  const [row] = await db
    .select({ id: schema.roles.id })
    .from(schema.roles)
    .where(eq(schema.roles.name, name));
  if (!row) throw new Error(`role ${name} not seeded`);
  return row.id;
}

async function userWithRole(tag: string, roleName: string) {
  const uniqueTag = `${tag}-${crypto.randomUUID().slice(0, 8)}`;
  const [u] = await db
    .insert(schema.users)
    .values({ email: `gr-http-${uniqueTag}-${run}@test.local`, passwordHash: 'x', displayName: tag })
    .returning({ id: schema.users.id });
  const [m] = await db
    .insert(schema.memberships)
    .values({ organizationId: orgA, userId: u!.id })
    .returning({ id: schema.memberships.id });
  await db.insert(schema.userBranchAccess).values({ membershipId: m!.id, branchId: branchA });
  await db
    .insert(schema.membershipRoles)
    .values({ membershipId: m!.id, roleId: await roleId(roleName) });
  const issued = await createSession(u!.id);
  return { token: issued.token, csrf: issued.csrfToken, userId: u!.id };
}

type S = { token: string; csrf: string };

function req(
  method: string,
  path: string,
  s: S | null,
  org: string | null,
  body?: unknown,
  opts: { csrf?: boolean; idempotencyKey?: string } = {},
) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (s) headers.cookie = `sf_session=${s.token}`;
  if (s && opts.csrf !== false) headers['x-csrf-token'] = s.csrf;
  if (org) headers['x-active-organization'] = org;
  if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;
  return app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

const json = async (res: Response) => {
  const text = await res.text();
  try {
    return JSON.parse(text) as {
      success: boolean;
      data?: Record<string, unknown>;
      error?: { code: string; message: string };
    };
  } catch {
    return { success: false, error: { code: 'PARSE_ERROR', message: text } };
  }
};

async function newSupplier(org: string, active = true): Promise<string> {
  const [row] = await db
    .insert(schema.suppliers)
    .values({ organizationId: org, name: `GR-sup-${crypto.randomUUID()}`, isActive: active })
    .returning({ id: schema.suppliers.id });
  return row!.id;
}

beforeAll(async () => {
  await seedRbac(db);
  const [a] = await db
    .insert(schema.organizations)
    .values({ name: `GR A ${run}`, slug: `gr-a-${run}` })
    .returning({ id: schema.organizations.id });
  orgA = a!.id;
  const [br] = await db
    .insert(schema.branches)
    .values({ organizationId: orgA, name: 'Main', code: `GA${run}` })
    .returning({ id: schema.branches.id });
  branchA = br!.id;
  const [wa] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgA, branchId: branchA, code: `GW${run}`, name: 'WH A' })
    .returning({ id: schema.warehouses.id });
  warehouseA = wa!.id;
  const [u] = await db
    .insert(schema.productUnits)
    .values({ organizationId: orgA, name: `pcs-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  unitA = u!.id;
  const [pa] = await db
    .insert(schema.products)
    .values({ organizationId: orgA, sku: `GA-${run}`, name: 'Prod A', unitId: unitA })
    .returning({ id: schema.products.id });
  productA = pa!.id;
  supplierA = await newSupplier(orgA);
});

afterAll(async () => {
  await closeDb();
});

describe('Goods Receipt HTTP', () => {
  let poId: string;
  let poItemId: string;

  beforeEach(async () => {
    const sCreator = await userWithRole('setup-creator', 'manager');
    const sApprover = await userWithRole('setup-approver', 'manager');
    const poRes = await req('POST', '/api/v1/purchase-orders', sCreator, orgA, {
      supplierId: supplierA,
      warehouseId: warehouseA,
      expectedDate: '2030-01-20',
      items: [{ productId: productA, orderedQuantity: 100, unitCost: 10 }],
    });
    const poData = await json(poRes);
    if (!poData.success) {
      throw new Error(`PO create failed: ${poData.error?.code} ${poData.error?.message}`);
    }
    poId = (poData.data as Record<string, unknown>).id as string;
    const poItems = await db.query.purchaseOrderItems.findFirst({
      where: eq(schema.purchaseOrderItems.purchaseOrderId, poId)
    });
    if (!poItems) throw new Error('PO items not found');
    poItemId = poItems.id;

    const subRes = await req('POST', `/api/v1/purchase-orders/${poId}/submit`, sCreator, orgA, {});
    if (!subRes.ok) throw new Error(`PO submit failed: ${subRes.status}`);
    const appRes = await req('POST', `/api/v1/purchase-orders/${poId}/approve`, sApprover, orgA, {});
    if (!appRes.ok) throw new Error(`PO approve failed: ${appRes.status}`);
  });

  it('should create a GRN draft and then post it (Partial Receipt)', async () => {
    const sStaff = await userWithRole('staff', 'staff');
    const sMgr = await userWithRole('mgr', 'manager');

    const createRes = await req('POST', '/api/v1/goods-receipts', sStaff, orgA, {
      poId,
      warehouseId: warehouseA,
      receivedDate: '2025-01-18',
      items: [{ poItemId, receivedQuantity: '40', damagedQuantity: '10' }]
    });
    expect(createRes.status).toBe(200);
    const grnData = await json(createRes);
    const grnId = ((grnData.data as Record<string, unknown>).grn as { id: string }).id;

    const postRes = await req('POST', `/api/v1/goods-receipts/${grnId}/post`, sMgr, orgA, {});
    expect(postRes.status).toBe(200);

    const po = await db.query.purchaseOrders.findFirst({ where: eq(schema.purchaseOrders.id, poId) });
    if (!po) throw new Error('PO not found');
    expect(po.status).toBe('partially_received');

    const poi = await db.query.purchaseOrderItems.findFirst({ where: eq(schema.purchaseOrderItems.id, poItemId) });
    if (!poi) throw new Error('POI not found');
    expect(Number(poi.receivedQuantity)).toBe(50);

    const balance = await db.query.stockBalances.findFirst({
      where: and(eq(schema.stockBalances.productId, productA), eq(schema.stockBalances.warehouseId, warehouseA))
    });
    if (!balance) throw new Error('Stock balance not found');
    // Only good/sellable units (40) enter on-hand stock; damaged units (10) are excluded from sellable balance
    expect(Number(balance.quantity)).toBe(40);
  });

  it('should reject over-receipt (BR-042)', async () => {
    const sStaff = await userWithRole('staff', 'staff');
    const sMgr = await userWithRole('mgr', 'manager');

    const createRes = await req('POST', '/api/v1/goods-receipts', sStaff, orgA, {
      poId,
      warehouseId: warehouseA,
      receivedDate: '2025-01-18',
      items: [{ poItemId, receivedQuantity: '110', damagedQuantity: '0' }]
    });
    const grnData = await json(createRes);
    const grnId = ((grnData.data as Record<string, unknown>).grn as { id: string }).id;

    const postRes = await req('POST', `/api/v1/goods-receipts/${grnId}/post`, sMgr, orgA, {});
    expect(postRes.status).toBe(409);
    expect((await json(postRes)).error?.code).toBe('OVER_RECEIVE_REJECTED');
  });

  it('should update PO status to fully_received when all items are received', async () => {
    const sStaff = await userWithRole('staff', 'staff');
    const sMgr = await userWithRole('mgr', 'manager');

    const createRes = await req('POST', '/api/v1/goods-receipts', sStaff, orgA, {
      poId,
      warehouseId: warehouseA,
      receivedDate: '2025-01-18',
      items: [{ poItemId, receivedQuantity: '100', damagedQuantity: '0' }]
    });
    const grnData = await json(createRes);
    const grnId = ((grnData.data as Record<string, unknown>).grn as { id: string }).id;

    await req('POST', `/api/v1/goods-receipts/${grnId}/post`, sMgr, orgA, {});

    const po = await db.query.purchaseOrders.findFirst({ where: eq(schema.purchaseOrders.id, poId) });
    if (!po) throw new Error('PO not found');
    expect(po.status).toBe('fully_received');
  });

  it('should enforce RBAC for posting GRN', async () => {
    const sStaff = await userWithRole('staff', 'staff');

    const createRes = await req('POST', '/api/v1/goods-receipts', sStaff, orgA, {
      poId,
      warehouseId: warehouseA,
      receivedDate: '2025-01-18',
      items: [{ poItemId, receivedQuantity: '10', damagedQuantity: '0' }]
    });
    const grnData = await json(createRes);
    const grnId = ((grnData.data as Record<string, unknown>).grn as { id: string }).id;

    const postRes = await req('POST', `/api/v1/goods-receipts/${grnId}/post`, sStaff, orgA, {});
    expect(postRes.status).toBe(403);
  });

  it('should prevent posting a cancelled GRN', async () => {
    const sStaff = await userWithRole('staff', 'staff');
    const sMgr = await userWithRole('mgr', 'manager');

    const createRes = await req('POST', '/api/v1/goods-receipts', sStaff, orgA, {
      poId,
      warehouseId: warehouseA,
      receivedDate: '2025-01-18',
      items: [{ poItemId, receivedQuantity: '10', damagedQuantity: '0' }]
    });
    const grnData = await json(createRes);
    const grnId = ((grnData.data as Record<string, unknown>).grn as { id: string }).id;

    await req('POST', `/api/v1/goods-receipts/${grnId}/cancel`, sStaff, orgA, {});

    const postRes = await req('POST', `/api/v1/goods-receipts/${grnId}/post`, sMgr, orgA, {});
    expect(postRes.status).toBe(409);
    expect((await json(postRes)).error?.code).toBe('INVALID_STATE_TRANSITION');
  });

  it('should return same result without double stock movement on re-post with same Idempotency-Key (SEC-12) and 409 on different key (SEC-13)', async () => {
    const sStaff = await userWithRole('staff', 'staff');
    const sMgr = await userWithRole('mgr', 'manager');

    const createRes = await req('POST', '/api/v1/goods-receipts', sStaff, orgA, {
      poId,
      warehouseId: warehouseA,
      receivedDate: '2025-01-18',
      items: [{ poItemId, receivedQuantity: '30', damagedQuantity: '0' }],
    });
    const grnData = await json(createRes);
    const grnId = ((grnData.data as Record<string, unknown>).grn as { id: string }).id;

    const balBefore = await db.query.stockBalances.findFirst({
      where: and(eq(schema.stockBalances.productId, productA), eq(schema.stockBalances.warehouseId, warehouseA)),
    });
    const qtyBefore = Number(balBefore?.quantity ?? '0');

    const key1 = `grn-post-${crypto.randomUUID()}`;
    const firstPost = await req('POST', `/api/v1/goods-receipts/${grnId}/post`, sMgr, orgA, {}, { idempotencyKey: key1 });
    expect(firstPost.status).toBe(200);
    const firstBody = await json(firstPost);
    expect(firstBody.success).toBe(true);

    // SEC-12: Re-post with same Idempotency-Key returns same result, no double stock movement
    const secondPost = await req('POST', `/api/v1/goods-receipts/${grnId}/post`, sMgr, orgA, {}, { idempotencyKey: key1 });
    expect(secondPost.status).toBe(200);
    const secondBody = await json(secondPost);
    expect(secondBody.success).toBe(true);
    expect(secondBody.data?.id).toBe(firstBody.data?.id);

    const balAfter = await db.query.stockBalances.findFirst({
      where: and(eq(schema.stockBalances.productId, productA), eq(schema.stockBalances.warehouseId, warehouseA)),
    });
    expect(Number(balAfter?.quantity ?? '0')).toBe(qtyBefore + 30);

    // SEC-13: Re-post with different key returns 409 INVALID_STATE_TRANSITION
    const key2 = `grn-post-${crypto.randomUUID()}`;
    const thirdPost = await req('POST', `/api/v1/goods-receipts/${grnId}/post`, sMgr, orgA, {}, { idempotencyKey: key2 });
    expect(thirdPost.status).toBe(409);
    expect((await json(thirdPost)).error?.code).toBe('INVALID_STATE_TRANSITION');
  });

  it('should reject a malformed cached idempotency response', async () => {
    const sStaff = await userWithRole('staff', 'staff');
    const sMgr = await userWithRole('mgr', 'manager');
    const createRes = await req('POST', '/api/v1/goods-receipts', sStaff, orgA, {
      poId,
      warehouseId: warehouseA,
      receivedDate: '2025-01-18',
      items: [{ poItemId, receivedQuantity: '10', damagedQuantity: '0' }],
    });
    const grnData = await json(createRes);
    const grnId = ((grnData.data as Record<string, unknown>).grn as { id: string }).id;
    const key = `grn-invalid-cache-${crypto.randomUUID()}`;
    await db.insert(schema.idempotencyKeys).values({
      organizationId: orgA,
      requestKey: key,
      endpoint: `POST /api/v1/goods-receipts/${grnId}/post`,
      requestHash: createIdempotencyContext(key, `POST /api/v1/goods-receipts/${grnId}/post`)!.requestHash,
      responseCode: 200,
      responseBody: '{',
    });

    const response = await req('POST', `/api/v1/goods-receipts/${grnId}/post`, sMgr, orgA, {}, { idempotencyKey: key });
    expect(response.status).toBe(500);
    expect((await json(response)).error?.code).toBe('INVALID_IDEMPOTENCY_RESPONSE');
  });
});
