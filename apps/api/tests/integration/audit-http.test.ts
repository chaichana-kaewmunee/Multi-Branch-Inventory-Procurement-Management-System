/**
 * Audit Trail & Reconciliation HTTP RBAC + Multi-Tenant Isolation Tests:
 * - Authorized: system `owner` (any branch count) and `admin`/`auditor` holding
 *   access to ALL branches of the active organization.
 * - Unauthorized (RBAC): `manager` and `staff` (lack `audit.read`) denied 403 even
 *   when assigned to all branches.
 * - Unauthorized (Branch Isolation / F11): partial-branch `admin`/`auditor` (e.g.
 *   Branch A only in a multi-branch org) and zero-branch `admin`/`auditor` denied
 *   403 on `GET /api/v1/audit-logs`, while partial-branch `admin`/`auditor` can
 *   still run branch-scoped `POST /api/v1/audit/reconcile`.
 * - Multi-Tenant Isolation: Org A principals never see Org B audit rows and receive
 *   403 when sending `X-Active-Organization: orgB`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Elysia } from 'elysia';
import { eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from '@stockflow/database';
import { createSession } from '../../src/auth/service.js';
import { SESSION_COOKIE } from '../../src/auth/http.js';
import { AuditService } from '../../src/inventory/audit.js';
import { authRoutes } from '../../src/routes/auth.js';
import { auditRoutes } from '../../src/routes/audit.js';

const db = getDb();
const audit = new AuditService();
const app = new Elysia().use(authRoutes).use(auditRoutes);
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

interface TestActor {
  userId: string;
  membershipId: string;
  cookie: string;
  csrfToken: string;
}

async function createOrg(slugSuffix: string) {
  const [org] = await db
    .insert(schema.organizations)
    .values({
      name: `Audit HTTP ${slugSuffix} ${run}`,
      slug: `audit-http-${slugSuffix}-${run}`,
      status: 'active',
    })
    .returning({ id: schema.organizations.id });
  return org!.id;
}

async function createBranchAndWarehouse(orgId: string, code: string) {
  const [branch] = await db
    .insert(schema.branches)
    .values({ organizationId: orgId, name: `Branch ${code}`, code: `${code}-${run.slice(-4)}` })
    .returning({ id: schema.branches.id });
  const [warehouse] = await db
    .insert(schema.warehouses)
    .values({
      organizationId: orgId,
      branchId: branch!.id,
      name: `WH ${code}`,
      code: `WH-${code}-${run.slice(-4)}`,
      isActive: true,
    })
    .returning({ id: schema.warehouses.id });
  return { branchId: branch!.id, warehouseId: warehouse!.id };
}

async function createMember(
  orgId: string,
  roleName: 'owner' | 'admin' | 'manager' | 'staff' | 'auditor',
  branchIds: string[],
  tag: string,
): Promise<TestActor> {
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `audit-http-${tag}-${run}@test.local`,
      passwordHash: 'unused',
      displayName: tag,
      status: 'active',
    })
    .returning({ id: schema.users.id });

  const [membership] = await db
    .insert(schema.memberships)
    .values({ organizationId: orgId, userId: user!.id, status: 'active' })
    .returning({ id: schema.memberships.id });

  const [role] = await db
    .select({ id: schema.roles.id })
    .from(schema.roles)
    .where(eq(schema.roles.name, roleName))
    .limit(1);

  await db.insert(schema.membershipRoles).values({
    membershipId: membership!.id,
    roleId: role!.id,
  });

  if (branchIds.length > 0) {
    await db
      .insert(schema.userBranchAccess)
      .values(branchIds.map((branchId) => ({ membershipId: membership!.id, branchId })));
  }

  const issued = await createSession(user!.id);
  return {
    userId: user!.id,
    membershipId: membership!.id,
    cookie: `${SESSION_COOKIE}=${issued.token}`,
    csrfToken: issued.csrfToken,
  };
}

function getAuditLogs(actor: TestActor, orgId: string) {
  return app.handle(
    new Request('http://localhost/api/v1/audit-logs?page=1&limit=25', {
      headers: {
        cookie: actor.cookie,
        'x-active-organization': orgId,
      },
    }),
  );
}

function postReconcile(actor: TestActor, orgId: string) {
  return app.handle(
    new Request('http://localhost/api/v1/audit/reconcile', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: actor.cookie,
        'x-csrf-token': actor.csrfToken,
        'x-active-organization': orgId,
      },
      body: JSON.stringify({}),
    }),
  );
}

function getAuthMe(actor: TestActor) {
  return app.handle(
    new Request('http://localhost/api/v1/auth/me', {
      headers: { cookie: actor.cookie },
    }),
  );
}

beforeAll(async () => {
  await seedRbac(db);
});

afterAll(async () => {
  await closeDb();
});

describe('GET /api/v1/audit-logs & POST /api/v1/audit/reconcile RBAC and tenant isolation', () => {
  it('allows owner, full-org admin, and full-org auditor in single-branch and multi-branch orgs', async () => {
    // 1. Single-branch org (matches stockflow-demo topology)
    const singleOrg = await createOrg('single');
    const { branchId: onlyBranch } = await createBranchAndWarehouse(singleOrg, 'BKK');

    const singleAdmin = await createMember(singleOrg, 'admin', [onlyBranch], 'single-admin');
    const singleAuditor = await createMember(singleOrg, 'auditor', [onlyBranch], 'single-auditor');
    const singleOwnerZeroBranch = await createMember(singleOrg, 'owner', [], 'single-owner');

    await audit.log({
      organizationId: singleOrg,
      userId: singleOwnerZeroBranch.userId,
      action: 'product.created',
      entityType: 'product',
      entityId: '00000000-0000-4000-8000-000000000010',
    });

    for (const actor of [singleOwnerZeroBranch, singleAdmin, singleAuditor]) {
      const res = await getAuditLogs(actor, singleOrg);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { data: { items: Array<{ organizationId: string }>; total: number } };
      expect(body.data.total).toBeGreaterThanOrEqual(1);
      expect(body.data.items.every((item) => item.organizationId === singleOrg)).toBe(true);

      const rec = await postReconcile(actor, singleOrg);
      expect(rec.status).toBe(200);

      const meRes = await getAuthMe(actor);
      expect(meRes.status).toBe(200);
      const meBody = (await meRes.json()) as {
        data: { organizations: Array<{ id: string; canReadAuditLogs: boolean; canReconcileAudit: boolean }> };
      };
      const orgEntry = meBody.data.organizations.find((o) => o.id === singleOrg);
      expect(orgEntry?.canReadAuditLogs).toBe(true);
      expect(orgEntry?.canReconcileAudit).toBe(true);
    }

    // 2. Multi-branch org: admin & auditor covering ALL branches are authorized
    const multiOrg = await createOrg('multi-ok');
    const { branchId: brA } = await createBranchAndWarehouse(multiOrg, 'MA');
    const { branchId: brB } = await createBranchAndWarehouse(multiOrg, 'MB');

    const fullAdmin = await createMember(multiOrg, 'admin', [brA, brB], 'full-admin');
    const fullAuditor = await createMember(multiOrg, 'auditor', [brA, brB], 'full-auditor');

    expect((await getAuditLogs(fullAdmin, multiOrg)).status).toBe(200);
    expect((await getAuditLogs(fullAuditor, multiOrg)).status).toBe(200);

    // Adding a third branch immediately revokes org-wide audit-log visibility until granted
    await createBranchAndWarehouse(multiOrg, 'MC');
    expect((await getAuditLogs(fullAdmin, multiOrg)).status).toBe(403);
    expect((await getAuditLogs(fullAuditor, multiOrg)).status).toBe(403);
  });

  it('denies manager/staff (missing audit.read), partial-branch admin/auditor, and zero-branch admin/auditor', async () => {
    const org = await createOrg('denied');
    const { branchId: brA } = await createBranchAndWarehouse(org, 'DA');
    const { branchId: brB } = await createBranchAndWarehouse(org, 'DB');

    const fullManager = await createMember(org, 'manager', [brA, brB], 'full-mgr');
    const fullStaff = await createMember(org, 'staff', [brA, brB], 'full-staff');
    const partialAdmin = await createMember(org, 'admin', [brA], 'partial-admin');
    const partialAuditor = await createMember(org, 'auditor', [brA], 'partial-auditor');
    const zeroAdmin = await createMember(org, 'admin', [], 'zero-admin');
    const zeroAuditor = await createMember(org, 'auditor', [], 'zero-auditor');

    // Manager & staff lack audit.read -> 403 on both audit-logs and reconcile
    for (const actor of [fullManager, fullStaff]) {
      const logRes = await getAuditLogs(actor, org);
      expect(logRes.status).toBe(403);
      const logBody = (await logRes.json()) as { error: { message: string } };
      expect(logBody.error.message).toBe('Permission denied');

      expect((await postReconcile(actor, org)).status).toBe(403);

      const meBody = (await (await getAuthMe(actor)).json()) as {
        data: { organizations: Array<{ id: string; canReadAuditLogs: boolean; canReconcileAudit: boolean }> };
      };
      const orgEntry = meBody.data.organizations.find((o) => o.id === org);
      expect(orgEntry?.canReadAuditLogs).toBe(false);
      expect(orgEntry?.canReconcileAudit).toBe(false);
    }

    // Partial-branch admin/auditor -> 403 on org-wide audit-logs, 200 on branch-scoped reconcile
    for (const actor of [partialAdmin, partialAuditor]) {
      const logRes = await getAuditLogs(actor, org);
      expect(logRes.status).toBe(403);
      const logBody = (await logRes.json()) as { error: { message: string } };
      expect(logBody.error.message).toContain('Org-wide access');

      expect((await postReconcile(actor, org)).status).toBe(200);

      const meBody = (await (await getAuthMe(actor)).json()) as {
        data: { organizations: Array<{ id: string; canReadAuditLogs: boolean; canReconcileAudit: boolean }> };
      };
      const orgEntry = meBody.data.organizations.find((o) => o.id === org);
      expect(orgEntry?.canReadAuditLogs).toBe(false);
      expect(orgEntry?.canReconcileAudit).toBe(true);
    }

    // Zero-branch non-owners fail closed -> 403 on audit-logs
    expect((await getAuditLogs(zeroAdmin, org)).status).toBe(403);
    expect((await getAuditLogs(zeroAuditor, org)).status).toBe(403);
  });

  it('enforces strict multi-tenant isolation between organizations on audit logs and reconciliation', async () => {
    const orgA = await createOrg('tenant-a');
    const orgB = await createOrg('tenant-b');
    const { branchId: brA } = await createBranchAndWarehouse(orgA, 'TA');
    const { branchId: brB } = await createBranchAndWarehouse(orgB, 'TB');

    const ownerA = await createMember(orgA, 'owner', [brA], 'owner-a');
    const adminA = await createMember(orgA, 'admin', [brA], 'admin-a');
    const ownerB = await createMember(orgB, 'owner', [brB], 'owner-b');

    await audit.log({
      organizationId: orgA,
      userId: ownerA.userId,
      action: 'orgA.secret_event',
      entityType: 'product',
      entityId: '00000000-0000-4000-8000-0000000000a1',
    });
    await audit.log({
      organizationId: orgB,
      userId: ownerB.userId,
      action: 'orgB.secret_event',
      entityType: 'product',
      entityId: '00000000-0000-4000-8000-0000000000b1',
    });

    // Org A admin & owner only receive Org A audit logs
    for (const actor of [ownerA, adminA]) {
      const resA = await getAuditLogs(actor, orgA);
      expect(resA.status).toBe(200);
      const bodyA = (await resA.json()) as {
        data: { items: Array<{ organizationId: string; action: string }> };
      };
      expect(bodyA.data.items.length).toBeGreaterThanOrEqual(1);
      expect(bodyA.data.items.every((r) => r.organizationId === orgA)).toBe(true);
      expect(bodyA.data.items.some((r) => r.action === 'orgB.secret_event')).toBe(false);

      // Cross-tenant header -> 403
      const crossLogs = await getAuditLogs(actor, orgB);
      expect(crossLogs.status).toBe(403);

      const crossRec = await postReconcile(actor, orgB);
      expect(crossRec.status).toBe(403);
    }
  });
});
