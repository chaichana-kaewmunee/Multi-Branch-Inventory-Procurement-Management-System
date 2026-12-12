import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Elysia } from 'elysia';
import { eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from '@stockflow/database';
import { createSession } from '../../src/auth/service.js';
import { AdjustmentService } from '../../src/inventory/adjustment.js';
import { postStockMovement } from '../../src/inventory/stock.js';
import { createPurchaseOrder, transitionPurchaseOrder } from '../../src/procurement/purchase-order-service.js';
import { escapeCsvCell } from '../../src/reports/service.js';
import { adjustmentRoutes } from '../../src/routes/adjustments.js';
import { goodsReceiptRoutes } from '../../src/routes/goods-receipts.js';
import { purchaseOrderRoutes } from '../../src/routes/purchase-orders.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const app = new Elysia().use(adjustmentRoutes).use(purchaseOrderRoutes).use(goodsReceiptRoutes);

let orgA: string;
let orgB: string;
let orgSuspended: string;
let branchA: string;
let branchB: string;
let whA: string;
let whB_inOrgA: string;
let whOrgB: string;
let unitA: string;
let productA: string;
let supplierA: string;

async function roleId(name: string): Promise<string> {
  const [row] = await db.select({ id: schema.roles.id }).from(schema.roles).where(eq(schema.roles.name, name));
  if (!row) throw new Error(`role ${name} not seeded`);
  return row.id;
}

async function userWithRole(tag: string, roleName: string, org = orgA, branch = branchA) {
  const [u] = await db
    .insert(schema.users)
    .values({ email: `secfix-${tag}-${run}@test.local`, passwordHash: 'x', displayName: tag })
    .returning({ id: schema.users.id });
  const [m] = await db
    .insert(schema.memberships)
    .values({ organizationId: org, userId: u!.id })
    .returning({ id: schema.memberships.id });
  if (branch) {
    await db.insert(schema.userBranchAccess).values({ membershipId: m!.id, branchId: branch });
  }
  await db.insert(schema.membershipRoles).values({ membershipId: m!.id, roleId: await roleId(roleName) });
  const issued = await createSession(u!.id);
  return { token: issued.token, csrf: issued.csrfToken, userId: u!.id };
}

function req(method: string, path: string, s: { token: string; csrf: string }, org: string, body?: unknown) {
  return app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        cookie: `sf_session=${s.token}`,
        'x-csrf-token': s.csrf,
        'x-active-organization': org,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

beforeAll(async () => {
  await seedRbac(db);
  const [a] = await db
    .insert(schema.organizations)
    .values({ name: `SecA ${run}`, slug: `seca-${run}`, status: 'active' })
    .returning({ id: schema.organizations.id });
  const [b] = await db
    .insert(schema.organizations)
    .values({ name: `SecB ${run}`, slug: `secb-${run}`, status: 'active' })
    .returning({ id: schema.organizations.id });
  const [susp] = await db
    .insert(schema.organizations)
    .values({ name: `SecSusp ${run}`, slug: `secsusp-${run}`, status: 'suspended' })
    .returning({ id: schema.organizations.id });
  orgA = a!.id;
  orgB = b!.id;
  orgSuspended = susp!.id;

  const [brA] = await db
    .insert(schema.branches)
    .values({ organizationId: orgA, name: 'Branch A', code: `SA${run}` })
    .returning({ id: schema.branches.id });
  const [brB] = await db
    .insert(schema.branches)
    .values({ organizationId: orgA, name: 'Branch B', code: `SB${run}` })
    .returning({ id: schema.branches.id });
  const [brOrgB] = await db
    .insert(schema.branches)
    .values({ organizationId: orgB, name: 'Branch OrgB', code: `SBB${run}` })
    .returning({ id: schema.branches.id });
  branchA = brA!.id;
  branchB = brB!.id;

  const [w1] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgA, branchId: branchA, code: `WA${run}`, name: 'WH A' })
    .returning({ id: schema.warehouses.id });
  const [w2] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgA, branchId: branchB, code: `WB${run}`, name: 'WH B' })
    .returning({ id: schema.warehouses.id });
  const [w3] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgB, branchId: brOrgB!.id, code: `WOB${run}`, name: 'WH OrgB' })
    .returning({ id: schema.warehouses.id });
  whA = w1!.id;
  whB_inOrgA = w2!.id;
  whOrgB = w3!.id;

  const [u] = await db
    .insert(schema.productUnits)
    .values({ organizationId: orgA, name: `pcs-sf-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  unitA = u!.id;

  const [p] = await db
    .insert(schema.products)
    .values({ organizationId: orgA, sku: `SF-${run}`, name: 'Prod SF', unitId: unitA })
    .returning({ id: schema.products.id });
  productA = p!.id;

  const [sup] = await db
    .insert(schema.suppliers)
    .values({ organizationId: orgA, name: `Sup SF ${run}`, isActive: true })
    .returning({ id: schema.suppliers.id });
  supplierA = sup!.id;
});

afterAll(async () => {
  await closeDb();
});

describe('Security audit regression fixes', () => {
  it('blocks API access when organization is suspended (F-c527b93165)', async () => {
    const s = await userWithRole('susp', 'manager', orgSuspended, '');
    const res = await req('GET', '/api/v1/purchase-orders', s, orgSuspended);
    expect(res.status).toBe(403);
  });

  it('rejects cross-tenant warehouseId in AdjustmentService.create (F-cf0773a50b)', async () => {
    const s = await userWithRole('xten', 'manager');
    await expect(
      AdjustmentService.create(orgA, s.userId, {
        warehouseId: whOrgB,
        reason: 'x-tenant test',
        items: [{ productId: productA, quantityChange: '5', reason: 'test' }],
      }),
    ).rejects.toThrow('Warehouse not found');
  });

  it('enforces branch scope on PO and adjustment creation (F-24eee25bde)', async () => {
    const s = await userWithRole('branch-a-only', 'manager', orgA, branchA);

    const poRes = await req('POST', '/api/v1/purchase-orders', s, orgA, {
      supplierId: supplierA,
      warehouseId: whB_inOrgA,
      items: [{ productId: productA, orderedQuantity: 5, unitCost: 10 }],
    });
    expect(poRes.status).toBe(403);

    const adjRes = await req('POST', '/inventory/adjustments', s, orgA, {
      warehouseId: whB_inOrgA,
      reason: 'out of branch',
      items: [{ productId: productA, quantityChange: 1, reason: 'test' }],
    });
    expect(adjRes.status).toBe(403);
  });

  it('requires inventory.adjust.post (not create) on adjustment post (X-66096ed76b)', async () => {
    const sStaff = await userWithRole('staff-adj', 'staff');
    const adj = await AdjustmentService.create(orgA, sStaff.userId, {
      warehouseId: whA,
      reason: 'staff draft',
      items: [{ productId: productA, quantityChange: '2', reason: 'test' }],
    });

    const postRes = await req('POST', `/inventory/adjustments/${adj.id}/post`, sStaff, orgA, {});
    expect(postRes.status).toBe(403);
  });

  it('serializes concurrent AdjustmentService.post calls so only one succeeds (F-dba03cdef8)', async () => {
    const sMgr = await userWithRole('mgr-race', 'manager');
    await postStockMovement({
      organizationId: orgA,
      warehouseId: whA,
      productId: productA,
      delta: '10',
      movementType: 'receive',
      referenceType: 'test_seed',
      referenceId: crypto.randomUUID(),
      createdBy: sMgr.userId,
    });

    const adj = await AdjustmentService.create(orgA, sMgr.userId, {
      warehouseId: whA,
      reason: 'race test',
      items: [{ productId: productA, quantityChange: '5', reason: 'test' }],
    });

    const sPoster = await userWithRole('adj-poster', 'manager');
    const results = await Promise.allSettled([
      AdjustmentService.post(adj.id, sPoster.userId, orgA),
      AdjustmentService.post(adj.id, sPoster.userId, orgA),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });

  it('rejects duplicate poItemId in goods receipt creation (X-00bf172fe9)', async () => {
    const s1 = await userWithRole('gr-c1', 'manager');
    const s2 = await userWithRole('gr-c2', 'manager');
    const po = await createPurchaseOrder(orgA, s1.userId, {
      supplierId: supplierA,
      warehouseId: whA,
      items: [{ productId: productA, orderedQuantity: 10, unitCost: 5 }],
    });
    if (!po.ok) throw new Error('PO failed');
    await transitionPurchaseOrder(orgA, s1.userId, po.value.id, 'submit');
    await transitionPurchaseOrder(orgA, s2.userId, po.value.id, 'approve');

    const [poi] = await db
      .select()
      .from(schema.purchaseOrderItems)
      .where(eq(schema.purchaseOrderItems.purchaseOrderId, po.value.id));

    const grRes = await req('POST', '/api/v1/goods-receipts', s1, orgA, {
      poId: po.value.id,
      warehouseId: whA,
      receivedDate: '2026-12-12',
      items: [
        { poItemId: poi!.id, receivedQuantity: '6', damagedQuantity: '0' },
        { poItemId: poi!.id, receivedQuantity: '6', damagedQuantity: '0' },
      ],
    });
    expect(grRes.status).toBe(400);
  });

  it('neutralizes CSV formula injection prefixes (F-7ef2c21da1)', () => {
    expect(escapeCsvCell('=CMD()')).toBe("'=CMD()");
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('-1+1')).toBe("'-1+1");
    expect(escapeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(escapeCsvCell('normal')).toBe('normal');
  });
});
