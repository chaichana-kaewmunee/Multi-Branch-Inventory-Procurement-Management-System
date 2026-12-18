/**
 * Regression tests for security verification follow-ups (SF-01, SF-02, SF-03, SF-05, SF-07).
 */
import { describe, expect, it, beforeAll } from 'vitest';
import { Elysia } from 'elysia';
import { and, eq } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import { seedRbac } from '../../../../database/src/seed/rbac.js';
import { authRoutes } from '../../src/routes/auth.js';
import { userApprovalRoutes } from '../../src/routes/users.js';
import { purchaseOrderRoutes } from '../../src/routes/purchase-orders.js';
import { login, registerUser } from '../../src/auth/service.js';
import { createPurchaseOrder, transitionPurchaseOrder } from '../../src/procurement/purchase-order-service.js';
import { StockReconciliationService } from '../../src/inventory/reconciliation.js';

const db = getDb();
const app = new Elysia()
  .use(authRoutes)
  .use(userApprovalRoutes)
  .use(purchaseOrderRoutes);

const PASSWORD = 'SecVer!Password123';
const run = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

async function createOrg(tag: string) {
  const [org] = await db
    .insert(schema.organizations)
    .values({ name: `VerOrg ${tag} ${run}`, slug: `verorg-${tag}-${run}` })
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
  const email = `ver-${tag}-${run}@example.com`;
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

describe('SF-01: GET /api/v1/users branch-scope filtering', () => {
  it('hides Branch B users from a Branch A-scoped admin', async () => {
    const org = await createOrg('sf01');
    const { branch: branchA } = await createBranchAndWarehouse(org.id, 'A');
    const { branch: branchB } = await createBranchAndWarehouse(org.id, 'B');

    const adminA = await createActiveMember(org.id, 'admin', [branchA.id], 'sf01-admin-a');
    const staffA = await createActiveMember(org.id, 'staff', [branchA.id], 'sf01-staff-a');
    const staffB = await createActiveMember(org.id, 'staff', [branchB.id], 'sf01-staff-b');

    const res = await app.handle(
      new Request('http://localhost/api/v1/users?status=active', {
        headers: adminA.headers,
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; data: { items: Array<{ id: string }> } };
    const returnedIds = new Set(body.data.items.map((u) => u.id));
    expect(returnedIds.has(staffA.userId)).toBe(true);
    expect(returnedIds.has(staffB.userId)).toBe(false);
  });
});

describe('SF-02: POST /api/v1/users/:id/unlock clears IP-scoped lockout', () => {
  it('allows immediate login from the locked IP after owner unlocks the account', async () => {
    const org = await createOrg('sf02');
    const { branch } = await createBranchAndWarehouse(org.id, 'U');
    const owner = await createActiveMember(org.id, 'owner', [branch.id], 'sf02-owner');
    const victim = await createActiveMember(org.id, 'staff', [branch.id], 'sf02-victim');
    const clientIp = '203.0.113.42';

    for (let i = 0; i < 6; i++) {
      await expect(login({ email: victim.email, password: 'Wrong!Password999', clientIp })).rejects.toThrow();
    }
    await expect(login({ email: victim.email, password: PASSWORD, clientIp })).rejects.toThrow();

    const unlockRes = await app.handle(
      new Request(`http://localhost/api/v1/users/${victim.userId}/unlock`, {
        method: 'POST',
        headers: owner.headers,
      }),
    );
    expect(unlockRes.status).toBe(200);

    const session = await login({ email: victim.email, password: PASSWORD, clientIp });
    expect(session.token).toBeTruthy();
  });
});

describe('SF-03: Concurrent duplicate registration returns uniform 202', () => {
  it('returns 202 for both concurrent duplicate POST /api/v1/auth/register requests', async () => {
    const org = await createOrg('sf03');
    const email = `dup-race-${run}@example.com`;
    const payload = JSON.stringify({
      email,
      password: PASSWORD,
      displayName: 'Race User',
      organizationId: org.id,
    });

    const [r1, r2] = await Promise.all([
      app.handle(new Request('http://localhost/api/v1/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: payload })),
      app.handle(new Request('http://localhost/api/v1/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: payload })),
    ]);

    expect(r1.status).toBe(202);
    expect(r2.status).toBe(202);
  });
});

describe('SF-05: StockReconciliationService detects orphaned stock_movements', () => {
  it('flags a movement row with no corresponding stock_balances row as a mismatch', async () => {
    const org = await createOrg('sf05');
    const { branch, warehouse } = await createBranchAndWarehouse(org.id, 'R');
    const owner = await createActiveMember(org.id, 'owner', [branch.id], 'sf05-owner');

    const [unit] = await db
      .insert(schema.productUnits)
      .values({ organizationId: org.id, name: `EA-${run}`.slice(0, 20), dimension: 'unit' })
      .returning();
    const [product] = await db
      .insert(schema.products)
      .values({
        organizationId: org.id,
        sku: `ORPHAN-${run}`,
        name: 'Orphan Test Product',
        unitId: unit!.id,
        unitCost: '10.000',
      })
      .returning();

    // Insert a movement without any stock_balances row
    await db.insert(schema.stockMovements).values({
      organizationId: org.id,
      warehouseId: warehouse.id,
      productId: product!.id,
      movementType: 'receipt',
      quantity: '5.000',
      unitCost: '10.000000',
      referenceType: 'test_orphan',
      referenceId: crypto.randomUUID(),
      createdBy: owner.userId,
    });

    const service = new StockReconciliationService();
    const report = await service.verifyAll(org.id, new Set([warehouse.id]));
    const orphanRow = report.details.find((d) => d.productId === product!.id && d.warehouseId === warehouse.id);
    expect(orphanRow).toBeDefined();
    expect(orphanRow?.isCorrect).toBe(false);
    expect(report.mismatches).toBeGreaterThanOrEqual(1);
  });
});

describe('SF-07: Cross-actor idempotency replay returns 409', () => {
  it('rejects a second user reusing the same Idempotency-Key on the same endpoint', async () => {
    const org = await createOrg('sf07');
    const { branch, warehouse } = await createBranchAndWarehouse(org.id, 'I');
    const creator = await createActiveMember(org.id, 'manager', [branch.id], 'sf07-creator');
    const approverA = await createActiveMember(org.id, 'owner', [branch.id], 'sf07-approver-a');
    const approverB = await createActiveMember(org.id, 'owner', [branch.id], 'sf07-approver-b');

    const [unit] = await db
      .insert(schema.productUnits)
      .values({ organizationId: org.id, name: `U7-${run}`.slice(0, 20), dimension: 'unit' })
      .returning();
    const [product] = await db
      .insert(schema.products)
      .values({ organizationId: org.id, sku: `IDEM-${run}`, name: 'Idem Product', unitId: unit!.id, unitCost: '5.000' })
      .returning();
    const [supplier] = await db
      .insert(schema.suppliers)
      .values({ organizationId: org.id, name: `Sup ${run}`, isActive: true })
      .returning();

    const created = await createPurchaseOrder(org.id, creator.userId, {
      supplierId: supplier!.id,
      warehouseId: warehouse.id,
      items: [{ productId: product!.id, orderedQuantity: 2, unitCost: 5 }],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const submitted = await transitionPurchaseOrder(org.id, creator.userId, created.value.id, 'submit');
    expect(submitted.ok).toBe(true);

    const idemKey = `sf07-key-${run}`;
    const resA = await app.handle(
      new Request(`http://localhost/api/v1/purchase-orders/${created.value.id}/approve`, {
        method: 'POST',
        headers: { ...approverA.headers, 'idempotency-key': idemKey },
      }),
    );
    expect(resA.status).toBe(200);

    const resB = await app.handle(
      new Request(`http://localhost/api/v1/purchase-orders/${created.value.id}/approve`, {
        method: 'POST',
        headers: { ...approverB.headers, 'idempotency-key': idemKey },
      }),
    );
    expect(resB.status).toBe(409);
  });
});

describe('0019: Database-level user_branch_access cross-tenant trigger (SF-06)', () => {
  it('rejects direct SQL insertion of a foreign-org branch into user_branch_access', async () => {
    const orgA = await createOrg('sf06-a');
    const orgB = await createOrg('sf06-b');
    const { branch: branchB } = await createBranchAndWarehouse(orgB.id, 'FB');
    const memberA = await createActiveMember(orgA.id, 'staff', [], 'sf06-staff-a');

    await expect(
      db.insert(schema.userBranchAccess).values({
        membershipId: memberA.membershipId,
        branchId: branchB.id,
      }),
    ).rejects.toThrow();
  });
});
