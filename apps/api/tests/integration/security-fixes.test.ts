import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Elysia } from 'elysia';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from '@stockflow/database';
import { createSession, unlockUser } from '../../src/auth/service.js';
import { AdjustmentService } from '../../src/inventory/adjustment.js';
import { postStockMovement } from '../../src/inventory/stock.js';
import { TransferService } from '../../src/inventory/transfer.js';
import { notifyApprovers } from '../../src/notifications/in-app.js';
import { createPurchaseOrder, transitionPurchaseOrder } from '../../src/procurement/purchase-order-service.js';
import { escapeCsvCell } from '../../src/reports/service.js';
import { adjustmentRoutes } from '../../src/routes/adjustments.js';
import { goodsReceiptRoutes } from '../../src/routes/goods-receipts.js';
import { inventoryRoutes } from '../../src/routes/inventory.js';
import { purchaseOrderRoutes } from '../../src/routes/purchase-orders.js';
import { purchaseRequisitionRoutes } from '../../src/routes/purchase-requisitions.js';
import { quarantineRoutes } from '../../src/routes/quarantine.js';
import { userApprovalRoutes } from '../../src/routes/users.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const app = new Elysia()
  .use(adjustmentRoutes)
  .use(purchaseOrderRoutes)
  .use(goodsReceiptRoutes)
  .use(purchaseRequisitionRoutes)
  .use(quarantineRoutes)
  .use(inventoryRoutes)
  .use(userApprovalRoutes);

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

async function userWithRole(tag: string, roleName: string, org = orgA, branch: string | null = branchA) {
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
    await AdjustmentService.submit(adj.id, sMgr.userId, orgA);
    await AdjustmentService.approve(adj.id, sPoster.userId, orgA);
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

  it('prevents Org A owner from unlocking an invited-only Org B user (X-3faeed2a67)', async () => {
    const ownerA = await userWithRole('owner-unlock', 'owner');
    const orgBUser = await userWithRole('orgb-locked', 'staff', orgB, null);
    await db
      .update(schema.users)
      .set({ failedLoginCount: 5, lockedUntil: new Date(Date.now() + 60_000) })
      .where(eq(schema.users.id, orgBUser.userId));
    await db.insert(schema.memberships).values({
      organizationId: orgA,
      userId: orgBUser.userId,
      status: 'invited',
      isDefault: false,
    });

    await expect(
      unlockUser({ targetUserId: orgBUser.userId, adminUserId: ownerA.userId, organizationId: orgA }),
    ).rejects.toThrow('User not found');

    const [u] = await db
      .select({ failedLoginCount: schema.users.failedLoginCount, lockedUntil: schema.users.lockedUntil })
      .from(schema.users)
      .where(eq(schema.users.id, orgBUser.userId));
    expect(u?.failedLoginCount).toBe(5);
    expect(u?.lockedUntil).not.toBeNull();
  });

  it('rejects posting a draft adjustment and dispatching a draft transfer (X-4ae46abffe, F-2f23d9c4ad)', async () => {
    const creator = await userWithRole('draft-creator', 'manager');
    const poster = await userWithRole('draft-poster', 'manager');
    await postStockMovement({
      organizationId: orgA,
      warehouseId: whA,
      productId: productA,
      delta: '10',
      movementType: 'receive',
      referenceType: 'test_seed',
      referenceId: crypto.randomUUID(),
      createdBy: creator.userId,
    });

    const adj = await AdjustmentService.create(orgA, creator.userId, {
      warehouseId: whA,
      reason: 'draft guard',
      items: [{ productId: productA, quantityChange: '1', reason: 'test' }],
    });
    await expect(AdjustmentService.post(adj.id, poster.userId, orgA)).rejects.toThrow('Only approved adjustments can be posted');

    const trf = await TransferService.create(orgA, creator.userId, {
      sourceWarehouseId: whA,
      destinationWarehouseId: whB_inOrgA,
      items: [{ productId: productA, quantity: '1', unitId: unitA }],
    });
    await expect(TransferService.dispatch(trf.id, poster.userId, orgA)).rejects.toThrow('Only approved transfers can be dispatched');
  });

  it('prevents outbound stock postings from deducting reserved stock (X-40b62762b4)', async () => {
    const creator = await userWithRole('res-creator', 'manager');
    const poster = await userWithRole('res-poster', 'manager');
    const prodRes = await db
      .insert(schema.products)
      .values({ organizationId: orgA, sku: `RES-P-${run}`, name: 'Reserved Prod', unitId: unitA })
      .returning({ id: schema.products.id });
    const prodId = prodRes[0]!.id;

    await postStockMovement({
      organizationId: orgA,
      warehouseId: whA,
      productId: prodId,
      delta: '10',
      movementType: 'receive',
      referenceType: 'test_seed',
      referenceId: crypto.randomUUID(),
      createdBy: creator.userId,
    });

    const resCreate = await req('POST', '/api/v1/inventory/reservations', creator, orgA, {
      warehouseId: whA,
      productId: prodId,
      quantity: '8',
      referenceType: 'order',
      notes: 'SO-RES-1',
    });
    expect(resCreate.status).toBe(201);

    const adj = await AdjustmentService.create(orgA, creator.userId, {
      warehouseId: whA,
      reason: 'deduct reserved',
      items: [{ productId: prodId, quantityChange: '-5', reason: 'test' }],
    });
    await AdjustmentService.submit(adj.id, creator.userId, orgA);
    await AdjustmentService.approve(adj.id, poster.userId, orgA);
    await expect(AdjustmentService.post(adj.id, poster.userId, orgA)).rejects.toThrow('Insufficient stock');
  });

  it('enforces branch scope and serializes convert-to-po on purchase requisitions (F-664f9bc9a5, X-9dd6ed378a, F-ce93693500)', async () => {
    const creatorA = await userWithRole('pr-creator-a', 'manager', orgA, branchA);
    const approverA = await userWithRole('pr-approver-a', 'manager', orgA, branchA);
    const mgrB = await userWithRole('pr-mgr-b', 'manager', orgA, branchB);

    const createRes = await req('POST', '/api/v1/purchase-requisitions', creatorA, orgA, {
      warehouseId: whA,
      reason: 'Branch A PR',
      items: [{ productId: productA, quantity: 5, estimatedUnitCost: 10 }],
    });
    expect(createRes.status).toBe(201);
    const prId = ((await createRes.json()) as { data: { id: string } }).data.id;

    // Branch B manager cannot submit/approve/reject/convert Branch A PR
    expect((await req('POST', `/api/v1/purchase-requisitions/${prId}/submit`, mgrB, orgA, {})).status).toBe(403);
    expect((await req('POST', `/api/v1/purchase-requisitions/${prId}/submit`, creatorA, orgA, {})).status).toBe(200);
    expect((await req('POST', `/api/v1/purchase-requisitions/${prId}/approve`, mgrB, orgA, {})).status).toBe(403);
    expect((await req('POST', `/api/v1/purchase-requisitions/${prId}/reject`, mgrB, orgA, {})).status).toBe(403);
    expect((await req('POST', `/api/v1/purchase-requisitions/${prId}/approve`, approverA, orgA, {})).status).toBe(200);
    expect(
      (await req('POST', `/api/v1/purchase-requisitions/${prId}/convert-to-po`, mgrB, orgA, { supplierId: supplierA })).status,
    ).toBe(403);

    // Concurrent convert-to-po creates only one PO
    const convResults = await Promise.all([
      req('POST', `/api/v1/purchase-requisitions/${prId}/convert-to-po`, approverA, orgA, { supplierId: supplierA }),
      req('POST', `/api/v1/purchase-requisitions/${prId}/convert-to-po`, approverA, orgA, { supplierId: supplierA }),
    ]);
    const statuses = convResults.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409]);
  });

  it('returns uniform 202 on POST /api/v1/users/invite to prevent cross-tenant email enumeration (F-09575f1ca2)', async () => {
    const owner = await userWithRole('inv-owner', 'owner');
    const existing = await userWithRole('inv-existing', 'staff', orgA, branchA);

    const unknownRes = await req('POST', '/api/v1/users/invite', owner, orgA, {
      email: `nonexistent-${run}@example.com`,
      roleName: 'staff',
      branchIds: [branchA],
    });
    const memberRes = await req('POST', '/api/v1/users/invite', owner, orgA, {
      email: `inv-existing-${run}@test.local`,
      roleName: 'staff',
      branchIds: [branchA],
    });

    expect(unknownRes.status).toBe(202);
    expect(memberRes.status).toBe(202);
    expect(await unknownRes.json()).toEqual(await memberRes.json());
    expect(existing.userId).toBeTruthy();
  });

  it('does not send branch-scoped notifyApprovers notifications to zero-branch non-owners (F-771304b2bc)', async () => {
    const submitter = await userWithRole('notif-sub', 'manager', orgA, branchA);
    const zeroBranchMgr = await userWithRole('notif-zero', 'manager', orgA, null);
    const branchAMgr = await userWithRole('notif-ba', 'manager', orgA, branchA);

    await notifyApprovers({
      organizationId: orgA,
      permission: 'purchase.approve',
      excludeUserId: submitter.userId,
      branchId: branchA,
      title: `Notif test ${run}`,
      body: 'Check scope',
    });

    const zeroNotifs = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, zeroBranchMgr.userId), eq(schema.notifications.title, `Notif test ${run}`)));
    const branchANotifs = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, branchAMgr.userId), eq(schema.notifications.title, `Notif test ${run}`)));

    expect(zeroNotifs).toHaveLength(0);
    expect(branchANotifs).toHaveLength(1);
  });

  it('serializes concurrent quarantine resolve requests so only one succeeds (F-1fb144dc9d)', async () => {
    const mgr = await userWithRole('quar-mgr', 'manager', orgA, branchA);
    const po = await createPurchaseOrder(orgA, mgr.userId, {
      supplierId: supplierA,
      warehouseId: whA,
      items: [{ productId: productA, orderedQuantity: 5, unitCost: 10 }],
    });
    if (!po.ok) throw new Error('PO failed');
    const [gr] = await db
      .insert(schema.goodsReceipts)
      .values({
        organizationId: orgA,
        documentNo: `GRN-Q-${run}`,
        purchaseOrderId: po.value.id,
        warehouseId: whA,
        receivedAt: new Date('2026-12-12'),
        status: 'posted',
        receivedBy: mgr.userId,
      })
      .returning({ id: schema.goodsReceipts.id });
    const [qr] = await db
      .insert(schema.quarantineRecords)
      .values({
        organizationId: orgA,
        goodsReceiptId: gr!.id,
        warehouseId: whA,
        productId: productA,
        quantity: '2.000',
        status: 'open',
      })
      .returning({ id: schema.quarantineRecords.id });

    const res = await Promise.all([
      req('POST', `/api/v1/quarantine/${qr!.id}/resolve`, mgr, orgA, { status: 'claimed', notes: 'first' }),
      req('POST', `/api/v1/quarantine/${qr!.id}/resolve`, mgr, orgA, { status: 'returned', notes: 'second' }),
    ]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
  });
});
