import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Elysia } from 'elysia';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from '@stockflow/database';
import { createSession } from '../../src/auth/service.js';
import { postStockMovement } from '../../src/inventory/stock.js';
import { StockReconciliationService } from '../../src/inventory/reconciliation.js';
import { stockCountRoutes } from '../../src/routes/stock-counts.js';
import { adjustmentRoutes } from '../../src/routes/adjustments.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const app = new Elysia().use(stockCountRoutes).use(adjustmentRoutes);

let orgA: string;
let orgB: string;
let branchA: string;
let warehouseA: string;
let unitA: string;
let seedUserId: string;

async function roleId(name: string): Promise<string> {
  const [row] = await db.select({ id: schema.roles.id }).from(schema.roles).where(eq(schema.roles.name, name));
  if (!row) throw new Error(`role ${name} not seeded`);
  return row.id;
}

async function userWithRole(tag: string, roleName: string, org = orgA) {
  const [u] = await db
    .insert(schema.users)
    .values({ email: `sc-${tag}-${run}@test.local`, passwordHash: 'x', displayName: tag })
    .returning({ id: schema.users.id });
  const [m] = await db
    .insert(schema.memberships)
    .values({ organizationId: org, userId: u!.id })
    .returning({ id: schema.memberships.id });
  if (org === orgA) {
    await db.insert(schema.userBranchAccess).values({ membershipId: m!.id, branchId: branchA });
  }
  await db.insert(schema.membershipRoles).values({ membershipId: m!.id, roleId: await roleId(roleName) });
  const issued = await createSession(u!.id);
  return { token: issued.token, csrf: issued.csrfToken, userId: u!.id };
}

type S = { token: string; csrf: string };

function req(
  method: string,
  path: string,
  s: S,
  org: string,
  body?: unknown,
  opts: { idempotencyKey?: string } = {},
) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    cookie: `sf_session=${s.token}`,
    'x-csrf-token': s.csrf,
    'x-active-organization': org,
  };
  if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;
  return app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

const json = async (res: Response) => (await res.json()) as {
  success: boolean;
  data?: Record<string, unknown>;
  error?: { code: string; message: string };
};

async function makeProduct(tag: string) {
  const [p] = await db
    .insert(schema.products)
    .values({ organizationId: orgA, sku: `SC-${tag}-${run}`, name: `Prod ${tag}`, unitId: unitA })
    .returning({ id: schema.products.id });
  return p!.id;
}

async function seedStock(productId: string, qty: string) {
  await postStockMovement({
    organizationId: orgA,
    warehouseId: warehouseA,
    productId,
    delta: qty,
    movementType: 'receive',
    referenceType: 'test_seed',
    referenceId: crypto.randomUUID(),
    createdBy: seedUserId,
  });
}

beforeAll(async () => {
  await seedRbac(db);
  const [a] = await db
    .insert(schema.organizations)
    .values({ name: `SC A ${run}`, slug: `sc-a-${run}` })
    .returning({ id: schema.organizations.id });
  const [b] = await db
    .insert(schema.organizations)
    .values({ name: `SC B ${run}`, slug: `sc-b-${run}` })
    .returning({ id: schema.organizations.id });
  orgA = a!.id;
  orgB = b!.id;

  const [br] = await db
    .insert(schema.branches)
    .values({ organizationId: orgA, name: 'Main', code: `SC${run}` })
    .returning({ id: schema.branches.id });
  branchA = br!.id;

  const [wh] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgA, branchId: branchA, code: `SCW${run}`, name: 'WH SC' })
    .returning({ id: schema.warehouses.id });
  warehouseA = wh!.id;

  const [un] = await db
    .insert(schema.productUnits)
    .values({ organizationId: orgA, name: `pcs-sc-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  unitA = un!.id;

  const seeder = await userWithRole('seed', 'owner');
  seedUserId = seeder.userId;
});

afterAll(async () => {
  await closeDb();
});

describe('Stock Count HTTP', () => {
  it('end-to-end: create -> record items -> submit (variance) -> reconcile (adjustment) -> post adjustment -> clean reconciliation', async () => {
    const sStaff = await userWithRole('staff-e2e', 'staff');
    const sMgr = await userWithRole('mgr-e2e', 'manager');
    const productId = await makeProduct('e2e');
    await seedStock(productId, '10');

    const createRes = await req('POST', '/api/v1/stock-counts', sStaff, orgA, {
      warehouseId: warehouseA,
      referencePeriod: '2026-12',
      productIds: [productId],
    });
    expect(createRes.status).toBe(200);
    const created = await json(createRes);
    const countId = (created.data!.stockCount as { id: string; status: string }).id;
    expect((created.data!.stockCount as { status: string }).status).toBe('draft');

    const recordRes = await req('POST', `/api/v1/stock-counts/${countId}/items`, sStaff, orgA, {
      items: [{ productId, countedQuantity: '7' }],
    });
    expect(recordRes.status).toBe(200);
    expect(((await json(recordRes)).data!.stockCount as { status: string }).status).toBe('counting');

    const submitKey = `stock-count-submit-${crypto.randomUUID()}`;
    const submitRes = await req('POST', `/api/v1/stock-counts/${countId}/submit`, sStaff, orgA, {}, { idempotencyKey: submitKey });
    expect(submitRes.status).toBe(200);
    const submitted = await json(submitRes);
    expect((submitted.data!.stockCount as { status: string }).status).toBe('submitted');
    const subItems = submitted.data!.items as Array<{ variance: string }>;
    expect(subItems[0]!.variance).toBe('-3.000');
    const submitReplay = await req('POST', `/api/v1/stock-counts/${countId}/submit`, sStaff, orgA, {}, { idempotencyKey: submitKey });
    expect(submitReplay.status).toBe(200);
    expect(((await json(submitReplay)).data!.stockCount as { status: string }).status).toBe('submitted');

    // Staff cannot reconcile (403)
    const staffReconcile = await req('POST', `/api/v1/stock-counts/${countId}/reconcile`, sStaff, orgA, {});
    expect(staffReconcile.status).toBe(403);

    // Manager reconciles -> creates adjustment draft
    const reconcileKey = `stock-count-reconcile-${crypto.randomUUID()}`;
    const mgrReconcile = await req('POST', `/api/v1/stock-counts/${countId}/reconcile`, sMgr, orgA, {}, { idempotencyKey: reconcileKey });
    expect(mgrReconcile.status).toBe(200);
    const reconciled = await json(mgrReconcile);
    expect((reconciled.data!.stockCount as { status: string }).status).toBe('reconciled');
    const adjustmentId = reconciled.data!.adjustmentId as string;
    expect(adjustmentId).toBeTruthy();
    const reconcileReplay = await req('POST', `/api/v1/stock-counts/${countId}/reconcile`, sMgr, orgA, {}, { idempotencyKey: reconcileKey });
    expect(reconcileReplay.status).toBe(200);
    expect((await json(reconcileReplay)).data!.adjustmentId).toBe(adjustmentId);

    // Submit, approve, and post the generated adjustment (Separation of Duties: different approver/poster)
    const sPoster = await userWithRole('sc-poster', 'manager');
    await req('POST', `/inventory/adjustments/${adjustmentId}/submit`, sMgr, orgA, {});
    await req('POST', `/inventory/adjustments/${adjustmentId}/approve`, sPoster, orgA, {});
    const postAdjRes = await req('POST', `/inventory/adjustments/${adjustmentId}/post`, sPoster, orgA, {});
    expect(postAdjRes.status).toBe(200);

    const [bal] = await db
      .select({ quantity: schema.stockBalances.quantity })
      .from(schema.stockBalances)
      .where(and(eq(schema.stockBalances.warehouseId, warehouseA), eq(schema.stockBalances.productId, productId)));
    expect(bal?.quantity).toBe('7.000');

    const recon = await new StockReconciliationService().verifyAll(orgA);
    expect(recon.mismatches).toBe(0);
  });

  it('reconcile with zero variance sets status reconciled and creates no adjustment document', async () => {
    const sMgr = await userWithRole('mgr-zero', 'manager');
    const productId = await makeProduct('zero');
    await seedStock(productId, '5');

    const createRes = await req('POST', '/api/v1/stock-counts', sMgr, orgA, {
      warehouseId: warehouseA,
      referencePeriod: '2026-12',
      productIds: [productId],
    });
    const countId = ((await json(createRes)).data!.stockCount as { id: string }).id;

    await req('POST', `/api/v1/stock-counts/${countId}/items`, sMgr, orgA, {
      items: [{ productId, countedQuantity: '5' }],
    });
    await req('POST', `/api/v1/stock-counts/${countId}/submit`, sMgr, orgA, {});

    const reconcileRes = await req('POST', `/api/v1/stock-counts/${countId}/reconcile`, sMgr, orgA, {});
    expect(reconcileRes.status).toBe(200);
    const body = await json(reconcileRes);
    expect((body.data!.stockCount as { status: string }).status).toBe('reconciled');
    expect(body.data!.adjustmentId).toBeNull();
  });

  it('cancellation rules and state violations: cancel counting succeeds, cancel reconciled fails with 409', async () => {
    const sMgr = await userWithRole('mgr-cancel', 'manager');
    const productId = await makeProduct('cancel');
    await seedStock(productId, '5');

    const c1 = ((await json(await req('POST', '/api/v1/stock-counts', sMgr, orgA, {
      warehouseId: warehouseA,
      referencePeriod: '2026-12',
      productIds: [productId],
    }))).data!.stockCount as { id: string }).id;

    const cancelRes = await req('POST', `/api/v1/stock-counts/${c1}/cancel`, sMgr, orgA, {});
    expect(cancelRes.status).toBe(200);
    expect(((await json(cancelRes)).data as { status: string }).status).toBe('cancelled');

    const submitCancelled = await req('POST', `/api/v1/stock-counts/${c1}/submit`, sMgr, orgA, {});
    expect(submitCancelled.status).toBe(409);

    // Reconciled count cannot be cancelled
    const c2 = ((await json(await req('POST', '/api/v1/stock-counts', sMgr, orgA, {
      warehouseId: warehouseA,
      referencePeriod: '2026-12',
      productIds: [productId],
    }))).data!.stockCount as { id: string }).id;
    await req('POST', `/api/v1/stock-counts/${c2}/submit`, sMgr, orgA, {});
    await req('POST', `/api/v1/stock-counts/${c2}/reconcile`, sMgr, orgA, {});

    const cancelReconciled = await req('POST', `/api/v1/stock-counts/${c2}/cancel`, sMgr, orgA, {});
    expect(cancelReconciled.status).toBe(409);
    expect((await json(cancelReconciled)).error?.code).toBe('INVALID_STATE_TRANSITION');
  });

  it('rejects negative countedQuantity and enforces tenant isolation', async () => {
    const sMgr = await userWithRole('mgr-neg', 'manager');
    const sOrgB = await userWithRole('mgr-orgb', 'manager', orgB);
    const productId = await makeProduct('neg');

    const createRes = await req('POST', '/api/v1/stock-counts', sMgr, orgA, {
      warehouseId: warehouseA,
      referencePeriod: '2026-12',
      productIds: [productId],
    });
    const countId = ((await json(createRes)).data!.stockCount as { id: string }).id;

    const negRes = await req('POST', `/api/v1/stock-counts/${countId}/items`, sMgr, orgA, {
      items: [{ productId, countedQuantity: '-1' }],
    });
    expect(negRes.status).toBe(400);

    const xOrgGet = await req('GET', `/api/v1/stock-counts/${countId}`, sOrgB, orgB);
    expect(xOrgGet.status).toBe(404);
  });
});
