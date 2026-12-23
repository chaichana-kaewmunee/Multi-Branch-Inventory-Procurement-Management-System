/**
 * Live PostgreSQL runtime security regression tests for the 28-finding audit remediation.
 * Covers:
 * - P0: Cross-Organization Isolation (F1-F2)
 * - P0: RBAC & Branch Isolation (F4-F5, F11, F13-F15)
 * - P0: Login Lockout, Unlock & Concurrency (F6, F19-F21)
 * - P1: Inventory Transaction Integrity & Last-Owner Concurrency (F7-F10, F22-F24)
 * - P1: Registration Enumeration (F18)
 */
import { describe, expect, it, beforeAll } from 'vitest';
import { Elysia } from 'elysia';
import { and, eq } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import { seedRbac } from '../../../../database/src/seed/rbac.js';
import { authRoutes } from '../../src/routes/auth.js';
import { userApprovalRoutes } from '../../src/routes/users.js';
import { auditRoutes } from '../../src/routes/audit.js';
import { transferRoutes } from '../../src/routes/transfers.js';
import { purchaseOrderRoutes } from '../../src/routes/purchase-orders.js';
import {
  approveUser,
  listUsers,
  login,
  registerUser,
  rejectUser,
  resetAccountIpLockout,
  unlockUser,
} from '../../src/auth/service.js';
import { resolveAllowedWarehouseIds } from '../../src/auth/rbac.js';
import { TransferService } from '../../src/inventory/transfer.js';
import { deactivateProduct, deactivateWarehouse } from '../../src/catalog/service.js';
import { createStockCount, recordStockCountItems } from '../../src/inventory/stock-count-service.js';
import { postStockMovement } from '../../src/inventory/stock.js';
import { createPurchaseOrder } from '../../src/procurement/purchase-order-service.js';

const db = getDb();
const app = new Elysia()
  .use(authRoutes)
  .use(userApprovalRoutes)
  .use(auditRoutes)
  .use(transferRoutes)
  .use(purchaseOrderRoutes);

const PASSWORD = 'SecTest!Password123';
const run = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

async function createOrg(tag: string) {
  const [org] = await db
    .insert(schema.organizations)
    .values({ name: `SecOrg ${tag} ${run}`, slug: `secorg-${tag}-${run}` })
    .returning();
  return org!;
}

async function createBranchAndWarehouse(orgId: string, code: string) {
  const [branch] = await db
    .insert(schema.branches)
    .values({ organizationId: orgId, name: `Branch ${code}`, code: `${code}-${run}`.slice(0, 20) })
    .returning();
  const [wh] = await db
    .insert(schema.warehouses)
    .values({
      organizationId: orgId,
      branchId: branch!.id,
      name: `WH ${code}`,
      code: `WH-${code}-${run}`.slice(0, 20),
      isActive: true,
    })
    .returning();
  return { branch: branch!, warehouse: wh! };
}

async function createActiveMember(
  orgId: string,
  roleName: 'owner' | 'admin' | 'manager' | 'staff' | 'auditor',
  branchIds: string[],
  tag: string,
) {
  const email = `sec-${tag}-${run}@example.com`;
  const { userId } = await registerUser({ email, password: PASSWORD, displayName: tag, organizationId: orgId });
  if (!userId) throw new Error('registerUser failed');
  await db.update(schema.users).set({ status: 'active', pendingOrganizationId: null }).where(eq(schema.users.id, userId));
  const [membership] = await db
    .insert(schema.memberships)
    .values({ organizationId: orgId, userId, status: 'active', isDefault: true })
    .returning();
  const [role] = await db
    .select({ id: schema.roles.id })
    .from(schema.roles)
    .where(and(eq(schema.roles.name, roleName)));
  await db.insert(schema.membershipRoles).values({ membershipId: membership!.id, roleId: role!.id });
  for (const branchId of branchIds) {
    await db.insert(schema.userBranchAccess).values({ membershipId: membership!.id, branchId });
  }
  const session = await login({ email, password: PASSWORD });
  return {
    userId,
    email,
    membershipId: membership!.id,
    headers: {
      cookie: `sf_session=${session.token}`,
      'x-csrf-token': session.csrfToken,
      'x-active-organization': orgId,
      'content-type': 'application/json',
    },
  };
}

beforeAll(async () => {
  await seedRbac(db);
});

describe('P0: Cross-Organization Isolation (F1-F2)', () => {
  it('prevents Org A admin from listing, approving, or rejecting Org B pending users', async () => {
    const orgA = await createOrg('p0-a');
    const orgB = await createOrg('p0-b');
    const adminA = await createActiveMember(orgA.id, 'owner', [], 'admin-a');
    const adminB = await createActiveMember(orgB.id, 'owner', [], 'admin-b');

    const pendingEmail = `pending-b-${run}@example.com`;
    const { userId: pendingBId } = await registerUser({
      email: pendingEmail,
      password: PASSWORD,
      displayName: 'Pending B',
      organizationId: orgB.id,
    });
    expect(pendingBId).toBeTruthy();

    // Org A cannot see Org B's pending user
    const listA = await listUsers(orgA.id, 'pending');
    expect(listA.some((u) => u.id === pendingBId)).toBe(false);

    // Org B can see its own pending user
    const listB = await listUsers(orgB.id, 'pending');
    expect(listB.some((u) => u.id === pendingBId)).toBe(true);

    // Org A cannot approve or reject Org B's pending user
    await expect(
      approveUser({ targetUserId: pendingBId!, adminUserId: adminA.userId, organizationId: orgA.id }),
    ).rejects.toThrow('User not found');
    await expect(
      rejectUser({ targetUserId: pendingBId!, adminUserId: adminA.userId, organizationId: orgA.id }),
    ).rejects.toThrow('User not found');

    // Org B can approve its own pending user
    const approved = await approveUser({
      targetUserId: pendingBId!,
      adminUserId: adminB.userId,
      organizationId: orgB.id,
    });
    expect(approved.status).toBe('active');
  });
});

describe('P0: RBAC & Branch Isolation (F4-F5, F11, F13-F15)', () => {
  it('fails closed for zero-branch non-owner members and enforces branch scope on audit, approval, and member updates', async () => {
    const org = await createOrg('p0-rbac');
    const { branch: branchA } = await createBranchAndWarehouse(org.id, 'BA');
    const { branch: branchB } = await createBranchAndWarehouse(org.id, 'BB');

    const owner = await createActiveMember(org.id, 'owner', [branchA.id, branchB.id], 'owner-r');
    const zeroBranchStaff = await createActiveMember(org.id, 'staff', [], 'zero-staff');
    const zeroBranchAdmin = await createActiveMember(org.id, 'admin', [], 'zero-admin');
    const branchAAdmin = await createActiveMember(org.id, 'admin', [branchA.id], 'branch-a-admin');
    const branchBStaff = await createActiveMember(org.id, 'staff', [branchB.id], 'branch-b-staff');
    const branchAAuditor = await createActiveMember(org.id, 'auditor', [branchA.id], 'branch-a-auditor');

    // F4: resolveAllowedWarehouseIds fails closed (empty Set) for non-owner with 0 branches
    const emptyScope = await resolveAllowedWarehouseIds(org.id, new Set(), false);
    expect(emptyScope).not.toBeNull();
    expect(emptyScope!.size).toBe(0);
    expect(await resolveAllowedWarehouseIds(org.id, new Set(), true)).toBeNull();

    // F13: GET /inventory/transfers fails closed for zero-branch staff
    const trfRes = await app.handle(
      new Request('http://localhost/inventory/transfers', { headers: zeroBranchStaff.headers }),
    );
    expect(trfRes.status).toBe(200);
    const trfBody = (await trfRes.json()) as { data: { items: unknown[] } };
    expect(trfBody.data.items).toHaveLength(0);

    // F11: GET /api/v1/audit-logs rejects branch-scoped auditor (403) and allows org-wide owner (200)
    const auditDenied = await app.handle(
      new Request('http://localhost/api/v1/audit-logs', { headers: branchAAuditor.headers }),
    );
    expect(auditDenied.status).toBe(403);
    const auditAllowed = await app.handle(
      new Request('http://localhost/api/v1/audit-logs', { headers: owner.headers }),
    );
    expect(auditAllowed.status).toBe(200);

    // Branch A admin can list only memberships overlapping Branch A.
    // Branch assignments returned to the caller are also restricted to Branch A.
    const membersRes = await app.handle(
      new Request('http://localhost/api/v1/users/members', {
        headers: branchAAdmin.headers,
      }),
    );
    expect(membersRes.status).toBe(200);
    const membersBody = (await membersRes.json()) as {
      data: { items: Array<{ membershipId: string; branchIds: string[] }> };
    };
    const memberIds = new Set(membersBody.data.items.map((item) => item.membershipId));
    expect(memberIds.has(branchAAdmin.membershipId)).toBe(true);
    expect(memberIds.has(branchAAuditor.membershipId)).toBe(true);
    expect(memberIds.has(branchBStaff.membershipId)).toBe(false);
    for (const item of membersBody.data.items) {
      expect(item.branchIds.every((branchId) => branchId === branchA.id)).toBe(true);
    }

    // F15: Zero-branch non-owner admin cannot grant branches via PATCH /members/:membershipId
    const zeroAdminPatch = await app.handle(
      new Request(`http://localhost/api/v1/users/members/${zeroBranchStaff.membershipId}`, {
        method: 'PATCH',
        headers: zeroBranchAdmin.headers,
        body: JSON.stringify({ roleName: 'staff', branchIds: [branchA.id] }),
      }),
    );
    expect(zeroAdminPatch.status).toBe(403);

    // F14: Branch A admin cannot demote/overwrite Branch B staff
    const outOfScopePatch = await app.handle(
      new Request(`http://localhost/api/v1/users/members/${branchBStaff.membershipId}`, {
        method: 'PATCH',
        headers: branchAAdmin.headers,
        body: JSON.stringify({ roleName: 'staff', branchIds: [branchA.id] }),
      }),
    );
    expect(outOfScopePatch.status).toBe(403);

    // F5: Branch A admin approving a pending user inherits Branch A (never zero-branch)
    const { userId: pId } = await registerUser({
      email: `p5-${run}@example.com`,
      password: PASSWORD,
      displayName: 'P5 User',
      organizationId: org.id,
    });
    const approveRes = await app.handle(
      new Request(`http://localhost/api/v1/users/${pId}/approve`, {
        method: 'POST',
        headers: branchAAdmin.headers,
      }),
    );
    expect(approveRes.status).toBe(200);
    const [newMem] = await db
      .select({ id: schema.memberships.id })
      .from(schema.memberships)
      .where(and(eq(schema.memberships.organizationId, org.id), eq(schema.memberships.userId, pId!)));
    const newBranches = await db
      .select({ branchId: schema.userBranchAccess.branchId })
      .from(schema.userBranchAccess)
      .where(eq(schema.userBranchAccess.membershipId, newMem!.id));
    expect(newBranches.map((b) => b.branchId)).toEqual([branchA.id]);
  });
});

describe('P0: Login Lockout, Unlock & Concurrency (F6, F19-F21)', () => {
  it('scopes lockout by (email, IP), returns uniform 401 on locked accounts, supports admin unlock, and blocks post-lockout concurrent login', async () => {
    const org = await createOrg('p0-lock');
    const owner = await createActiveMember(org.id, 'owner', [], 'lock-owner');
    const victim = await createActiveMember(org.id, 'staff', [], 'lock-victim');

    resetAccountIpLockout(victim.email, '198.51.100.1');
    resetAccountIpLockout(victim.email, '203.0.113.5');

    // 5 failed attempts from attacker IP A
    for (let i = 0; i < 5; i++) {
      await expect(
        login({ email: victim.email, password: 'WrongPassword!1', clientIp: '198.51.100.1' }),
      ).rejects.toMatchObject({ status: 401 });
    }

    // F19/F20: 6th attempt from attacker IP A returns uniform 401 (not 429)
    await expect(
      login({ email: victim.email, password: PASSWORD, clientIp: '198.51.100.1' }),
    ).rejects.toMatchObject({ status: 401 });

    // F6: Legitimate owner logging in from IP B is NOT locked out
    const okSession = await login({ email: victim.email, password: PASSWORD, clientIp: '203.0.113.5' });
    expect(okSession.token).toBeTruthy();

    // F21 + Unlock: DB-locked account rejects concurrent login with 401 and recovers via unlockUser
    await db
      .update(schema.users)
      .set({ lockedUntil: new Date(Date.now() + 60_000) })
      .where(eq(schema.users.id, victim.userId));
    const concurrent = await Promise.allSettled([
      login({ email: victim.email, password: PASSWORD }),
      login({ email: victim.email, password: PASSWORD }),
    ]);
    expect(concurrent.every((r) => r.status === 'rejected')).toBe(true);

    await unlockUser({ targetUserId: victim.userId, adminUserId: owner.userId, organizationId: org.id });
    const recovered = await login({ email: victim.email, password: PASSWORD });
    expect(recovered.token).toBeTruthy();
  });
});

describe('P1: Inventory Transaction Integrity & Last-Owner Concurrency (F7-F10, F22-F24)', () => {
  it('enforces unitId tenant ownership, blocks deactivation during in-transit transfers, prevents partial stock-count commits, and preserves last owner under concurrency', async () => {
    const orgA = await createOrg('p1-a');
    const orgB = await createOrg('p1-b');
    const { branch: bA, warehouse: whSrc } = await createBranchAndWarehouse(orgA.id, 'SRC');
    const { warehouse: whDst } = await createBranchAndWarehouse(orgA.id, 'DST');
    const owner1 = await createActiveMember(orgA.id, 'owner', [bA.id], 'o1');
    const owner2 = await createActiveMember(orgA.id, 'owner', [bA.id], 'o2');

    const [unitA] = await db
      .insert(schema.productUnits)
      .values({ organizationId: orgA.id, name: 'PCS', dimension: 'unit' })
      .returning();
    const [unitB] = await db
      .insert(schema.productUnits)
      .values({ organizationId: orgB.id, name: 'BOX', dimension: 'unit' })
      .returning();
    const [prod] = await db
      .insert(schema.products)
      .values({
        organizationId: orgA.id,
        sku: `SKU-${run}`,
        name: 'Test Product',
        unitId: unitA!.id,
        status: 'active',
      })
      .returning();
    const [supplier] = await db
      .insert(schema.suppliers)
      .values({ organizationId: orgA.id, name: `Sup-${run}`, isActive: true })
      .returning();

    // Seed stock in whSrc
    await postStockMovement({
      organizationId: orgA.id,
      warehouseId: whSrc.id,
      productId: prod!.id,
      delta: '10.000',
      movementType: 'receipt',
      referenceType: 'test',
      referenceId: prod!.id,
      createdBy: owner1.userId,
    });

    // F22: TransferService.create rejects Org B unitId
    await expect(
      TransferService.create(orgA.id, owner1.userId, {
        sourceWarehouseId: whSrc.id,
        destinationWarehouseId: whDst.id,
        items: [{ productId: prod!.id, quantity: '2.000', unitId: unitB!.id }],
      }),
    ).rejects.toThrow('Unit not found');

    // F7/F8/F10: Dispatch transfer -> cannot deactivate destination warehouse or product while in-transit
    const trf = await TransferService.create(orgA.id, owner1.userId, {
      sourceWarehouseId: whSrc.id,
      destinationWarehouseId: whDst.id,
      items: [{ productId: prod!.id, quantity: '10.000', unitId: unitA!.id }],
    });
    await TransferService.submit(trf.id, owner1.userId, orgA.id);
    await TransferService.approve(trf.id, crypto.randomUUID(), orgA.id);
    await TransferService.dispatch(trf.id, owner1.userId, orgA.id);

    const deactWh = await deactivateWarehouse(orgA.id, owner1.userId, whDst.id);
    expect(deactWh.ok).toBe(false);
    if (!deactWh.ok) expect(deactWh.error.status).toBe(409);

    const deactProd = await deactivateProduct(orgA.id, owner1.userId, prod!.id);
    expect(deactProd.ok).toBe(false);
    if (!deactProd.ok) expect(deactProd.error.status).toBe(409);

    // F9: Partial stock count failure must NOT commit stock_counts header or items
    const badProdId = '00000000-0000-4000-8000-000000000099';
    const scFail = await createStockCount(orgA.id, owner1.userId, {
      warehouseId: whSrc.id,
      referencePeriod: `P9-${run}`,
      productIds: [prod!.id, badProdId],
    });
    expect(scFail.ok).toBe(false);
    const leakedCounts = await db
      .select({ id: schema.stockCounts.id })
      .from(schema.stockCounts)
      .where(and(eq(schema.stockCounts.organizationId, orgA.id), eq(schema.stockCounts.referencePeriod, `P9-${run}`)));
    expect(leakedCounts).toHaveLength(0);

    // F9: recordStockCountItems with valid item 1 + invalid item 2 commits zero updates
    const scOk = await createStockCount(orgA.id, owner1.userId, {
      warehouseId: whSrc.id,
      referencePeriod: `P9-OK-${run}`,
      productIds: [prod!.id],
    });
    expect(scOk.ok).toBe(true);
    if (scOk.ok) {
      const recFail = await recordStockCountItems(orgA.id, owner1.userId, scOk.value.stockCount.id, [
        { productId: prod!.id, countedQuantity: '99.000' },
        { productId: prod!.id, countedQuantity: '1.23456' },
      ]);
      expect(recFail.ok).toBe(false);
      const [itemAfter] = await db
        .select({ countedQuantity: schema.stockCountItems.countedQuantity })
        .from(schema.stockCountItems)
        .where(eq(schema.stockCountItems.stockCountId, scOk.value.stockCount.id));
      expect(itemAfter!.countedQuantity).toBe('0.000');
    }

    // F23: Inactive warehouse cannot be used to create a PO
    const { warehouse: inactiveWh } = await createBranchAndWarehouse(orgA.id, 'INA');
    await deactivateWarehouse(orgA.id, owner1.userId, inactiveWh.id);
    const poRes = await createPurchaseOrder(orgA.id, owner1.userId, {
      supplierId: supplier!.id,
      warehouseId: inactiveWh.id,
      items: [{ productId: prod!.id, orderedQuantity: 5, unitCost: 10 }],
    });
    expect(poRes.ok).toBe(false);
    if (!poRes.ok) expect(poRes.error.status).toBe(409);

    // F24: Concurrent demotion of the last two owners preserves at least 1 active owner
    const [r1, r2] = await Promise.all([
      app.handle(
        new Request(`http://localhost/api/v1/users/members/${owner1.membershipId}`, {
          method: 'PATCH',
          headers: owner2.headers,
          body: JSON.stringify({ roleName: 'admin', branchIds: [bA.id] }),
        }),
      ),
      app.handle(
        new Request(`http://localhost/api/v1/users/members/${owner2.membershipId}`, {
          method: 'PATCH',
          headers: owner1.headers,
          body: JSON.stringify({ roleName: 'admin', branchIds: [bA.id] }),
        }),
      ),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses[0]).toBe(200);
    expect([403, 409]).toContain(statuses[1]);
    // Verify exactly 1 active owner remains in the database
    const remainingOwners = await db
      .select({ id: schema.memberships.id })
      .from(schema.memberships)
      .innerJoin(schema.membershipRoles, eq(schema.membershipRoles.membershipId, schema.memberships.id))
      .innerJoin(schema.roles, eq(schema.roles.id, schema.membershipRoles.roleId))
      .where(
        and(
          eq(schema.memberships.organizationId, orgA.id),
          eq(schema.memberships.status, 'active'),
          eq(schema.roles.name, 'owner'),
        ),
      );
    expect(remainingOwners).toHaveLength(1);
  });
});

describe('P1: Registration Enumeration (F18)', () => {
  it('returns identical 202 response for both new and existing email addresses', async () => {
    const org = await createOrg('p1-enum');
    const email = `enum-${run}@example.com`;
    const body = JSON.stringify({
      email,
      password: PASSWORD,
      displayName: 'Enum User',
      organizationId: org.id,
    });

    const res1 = await app.handle(
      new Request('http://localhost/api/v1/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      }),
    );
    const res2 = await app.handle(
      new Request('http://localhost/api/v1/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      }),
    );

    expect(res1.status).toBe(202);
    expect(res2.status).toBe(202);
    expect(await res1.json()).toEqual(await res2.json());
  });
});

describe('P0: Registration Rate Limiting (P0-2, P2-3)', () => {
  it('enforces 5 req/15min per IP on /api/v1/auth/register with uniform 429 after limit', async () => {
    const org = await createOrg('p0-reg-rl');
    const email = `reg-rl-${run}@example.com`;
    const body = JSON.stringify({
      email,
      password: PASSWORD,
      displayName: 'Rate Limit User',
      organizationId: org.id,
    });
    const headers = { 'content-type': 'application/json' };

    // Prior test (P1: Registration Enumeration) already consumed 2 of the 5 requests
    // for the 'local' IP bucket; exhaust the remaining 3 requests before verifying 429.
    let hit429 = false;
    for (let i = 0; i < 5; i++) {
      const res = await app.handle(
        new Request('http://localhost/api/v1/auth/register', {
          method: 'POST',
          headers,
          body,
        })
      );
      if (res.status === 429) {
        hit429 = true;
        break;
      }
      expect(res.status).toBe(202);
    }
    expect(hit429).toBe(true);

    // Subsequent request must remain rate limited (429)
    const limited = await app.handle(
      new Request('http://localhost/api/v1/auth/register', {
        method: 'POST',
        headers,
        body,
      })
    );
    expect(limited.status).toBe(429);
    const body429 = await limited.json() as { error?: { code: string } };
    expect(body429.error?.code).toBe('RATE_LIMITED');

    // Subsequent requests from same IP also limited
    const limited2 = await app.handle(
      new Request('http://localhost/api/v1/auth/register', {
        method: 'POST',
        headers,
        body,
      })
    );
    expect(limited2.status).toBe(429);

    // Different IP should NOT be limited (new limiter instance per request in tests, but in production it's per-IP)
    // Note: This test runs against the real in-memory limiter, so same process = same IP
    // Production deployment behind nginx/Caddy uses X-Forwarded-For for IP resolution
  });

  it('registration rate limit returns uniform response shape (no enumeration leak)', async () => {
    const org = await createOrg('p0-reg-rl2');
    const email1 = `uniform1-${run}@example.com`;
    const email2 = `uniform2-${run}@example.com`;
    const headers = { 'content-type': 'application/json' };

    // Exhaust rate limit with first email
    for (let i = 0; i < 5; i++) {
      await app.handle(
        new Request('http://localhost/api/v1/auth/register', {
          method: 'POST',
          headers,
          body: JSON.stringify({ email: email1, password: PASSWORD, displayName: 'U1', organizationId: org.id }),
        })
      );
    }
    const limited1 = await app.handle(
      new Request('http://localhost/api/v1/auth/register', {
        method: 'POST',
        headers,
        body: JSON.stringify({ email: email1, password: PASSWORD, displayName: 'U1', organizationId: org.id }),
      })
    );
    expect(limited1.status).toBe(429);

    // New email from same IP also gets 429 (rate limit is per-IP, not per-email)
    const limited2 = await app.handle(
      new Request('http://localhost/api/v1/auth/register', {
        method: 'POST',
        headers,
        body: JSON.stringify({ email: email2, password: PASSWORD, displayName: 'U2', organizationId: org.id }),
      })
    );
    expect(limited2.status).toBe(429);

    // Both 429 responses should have identical error shape
    const err1 = await limited1.json() as { error?: { code: string; message: string } };
    const err2 = await limited2.json() as { error?: { code: string; message: string } };
    expect(err1.error?.code).toBe('RATE_LIMITED');
    expect(err2.error?.code).toBe('RATE_LIMITED');
    expect(err1.error?.message).toBe(err2.error?.message);
  });
});
