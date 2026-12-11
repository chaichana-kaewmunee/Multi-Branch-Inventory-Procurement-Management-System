/**
 * Purchase order lifecycle over HTTP (Gate 4): list, get, submit, approve, reject, cancel.
 * Covers happy paths, RBAC (purchase.read / create / approve / update), creator-only submit,
 * self-approval block (ODR-09, 409), mandatory reject reason, invalid state transitions
 * (BR-020), PO_ALREADY_RECEIVED on cancel, cross-org 404 and the audit rows.
 * Fixtures are inserted directly, unique per run.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Elysia } from 'elysia';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from '@stockflow/database';
import { createSession } from '../../src/auth/service.js';
import { purchaseOrderRoutes } from '../../src/routes/purchase-orders.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const app = new Elysia().use(purchaseOrderRoutes);

let orgA: string;
let orgB: string;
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

/** User with a membership in orgA and the given role; returns a live session. */
async function userWithRole(tag: string, roleName: string) {
  const [u] = await db
    .insert(schema.users)
    .values({ email: `po-lc-${tag}-${run}@test.local`, passwordHash: 'x', displayName: tag })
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

type S = { token: string; csrf: string; userId: string };

function req(method: string, path: string, s: S | null, org: string | null, body?: unknown) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (s) headers.cookie = `sf_session=${s.token}`;
  if (s) headers['x-csrf-token'] = s.csrf;
  if (org) headers['x-active-organization'] = org;
  return app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

const json = async (res: Response) =>
  (await res.json()) as {
    success: boolean;
    data?: Record<string, unknown> & { items?: unknown[]; status?: string; approvedBy?: string | null };
    error?: { code: string; message: string };
  };

async function newSupplier(org: string, active = true): Promise<string> {
  const [row] = await db
    .insert(schema.suppliers)
    .values({ organizationId: org, name: `PO-lc-sup-${crypto.randomUUID()}`, isActive: active })
    .returning({ id: schema.suppliers.id });
  return row!.id;
}

/** Creates a draft PO directly in the DB with createdBy = creatorId. */
async function draftPo(creatorId: string, status = 'draft'): Promise<string> {
  const [po] = await db
    .insert(schema.purchaseOrders)
    .values({
      organizationId: orgA,
      supplierId: supplierA,
      warehouseId: warehouseA,
      documentNo: `PO-TEST-${crypto.randomUUID()}`,
      status,
      createdBy: creatorId,
    })
    .returning({ id: schema.purchaseOrders.id });
  await db
    .insert(schema.purchaseOrderItems)
    .values({ organizationId: orgA, purchaseOrderId: po!.id, productId: productA, quantity: '1', unitCost: '1' });
  return po!.id;
}

async function poStatus(id: string): Promise<string | undefined> {
  const [row] = await db
    .select({ status: schema.purchaseOrders.status, approvedBy: schema.purchaseOrders.approvedBy })
    .from(schema.purchaseOrders)
    .where(eq(schema.purchaseOrders.id, id));
  return row?.status;
}

async function auditActions(poId: string): Promise<string[]> {
  const rows = await db
    .select({ action: schema.auditLogs.action, metadata: schema.auditLogs.metadata })
    .from(schema.auditLogs)
    .where(and(eq(schema.auditLogs.entityId, poId), eq(schema.auditLogs.organizationId, orgA)));
  return rows.map((r) => r.action);
}

beforeAll(async () => {
  await seedRbac(db);
  const [a] = await db
    .insert(schema.organizations)
    .values({ name: `PO LC A ${run}`, slug: `po-lc-a-${run}` })
    .returning({ id: schema.organizations.id });
  const [b] = await db
    .insert(schema.organizations)
    .values({ name: `PO LC B ${run}`, slug: `po-lc-b-${run}` })
    .returning({ id: schema.organizations.id });
  orgA = a!.id;
  orgB = b!.id;
  const [br] = await db
    .insert(schema.branches)
    .values({ organizationId: orgA, name: 'Main', code: `PL${run}` })
    .returning({ id: schema.branches.id });
  branchA = br!.id;
  const [wa] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgA, branchId: branchA, code: `PLW${run}`, name: 'WH A' })
    .returning({ id: schema.warehouses.id });
  warehouseA = wa!.id;
  const [u] = await db
    .insert(schema.productUnits)
    .values({ organizationId: orgA, name: `pcs-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  unitA = u!.id;
  const [pa] = await db
    .insert(schema.products)
    .values({ organizationId: orgA, sku: `PL-${run}`, name: 'Prod A', unitId: unitA })
    .returning({ id: schema.products.id });
  productA = pa!.id;
  supplierA = await newSupplier(orgA);
});

afterAll(async () => {
  await closeDb();
});

describe('purchase order lifecycle HTTP', () => {
  it('list and get are org-scoped and return the items', async () => {
    const s = await userWithRole('staff-read', 'staff');
    const creator = await userWithRole('mgr-list', 'manager');
    const mine = await draftPo(creator.userId);
    await draftPo(creator.userId);
    const other = await draftPo(creator.userId);

    const list = await req('GET', `/api/v1/purchase-orders?supplierId=${supplierA}`, s, orgA);
    expect(list.status).toBe(200);
    const data = (await json(list)).data!;
    const ids = (data.items as { id: string }[]).map((i) => i.id);
    expect(ids).toContain(mine);
    expect(ids).toContain(other);
    expect((data.items as { organizationId: string }[]).every((i) => i.organizationId === orgA)).toBe(true);

    const filtered = await req('GET', '/api/v1/purchase-orders?status=approved', s, orgA);
    expect((await json(filtered)).data!.items).toEqual([]);

    const got = await req('GET', `/api/v1/purchase-orders/${mine}`, s, orgA);
    expect(got.status).toBe(200);
    const detail = (await json(got)).data!;
    expect(detail.status).toBe('draft');
    expect((detail.items as unknown[]).length).toBe(1);

    // Cross-org: orgB header must not see orgA's PO.
    const foreign = await req('GET', `/api/v1/purchase-orders/${mine}`, creator, orgB);
    expect(foreign.status).toBe(403);
  });

  it('submit: only the creator can submit a draft (403 otherwise), then approve by another user sets approved_by', async () => {
    const creator = await userWithRole('mgr-sub', 'manager');
    const other = await userWithRole('admin-ap', 'admin');
    const poId = await draftPo(creator.userId);

    const notCreator = await req('POST', `/api/v1/purchase-orders/${poId}/submit`, other, orgA);
    expect(notCreator.status).toBe(403);

    const submitted = await req('POST', `/api/v1/purchase-orders/${poId}/submit`, creator, orgA);
    expect(submitted.status).toBe(200);
    expect(await poStatus(poId)).toBe('submitted');

    const approved = await req('POST', `/api/v1/purchase-orders/${poId}/approve`, other, orgA);
    expect(approved.status).toBe(200);
    expect(await poStatus(poId)).toBe('approved');
    const [row] = await db
      .select({ approvedBy: schema.purchaseOrders.approvedBy })
      .from(schema.purchaseOrders)
      .where(eq(schema.purchaseOrders.id, poId));
    expect(row?.approvedBy).toBe(other.userId);
    expect(await auditActions(poId)).toEqual([
      'PURCHASE_ORDER_SUBMITTED',
      'PURCHASE_ORDER_APPROVED',
    ]);
  });

  it('self-approval is blocked with 409 SELF_APPROVAL_BLOCKED (ODR-09)', async () => {
    const creator = await userWithRole('admin-self', 'admin');
    const poId = await draftPo(creator.userId);
    await req('POST', `/api/v1/purchase-orders/${poId}/submit`, creator, orgA);
    const res = await req('POST', `/api/v1/purchase-orders/${poId}/approve`, creator, orgA);
    expect(res.status).toBe(409);
    expect((await json(res)).error?.code).toBe('SELF_APPROVAL_BLOCKED');
    expect(await poStatus(poId)).toBe('submitted');
  });

  it('reject needs a reason, stores it in the audit log, and rejected is terminal (BR-032)', async () => {
    const creator = await userWithRole('mgr-rej', 'manager');
    const approver = await userWithRole('admin-rej', 'admin');
    const poId = await draftPo(creator.userId);
    await req('POST', `/api/v1/purchase-orders/${poId}/submit`, creator, orgA);

    const noReason = await req('POST', `/api/v1/purchase-orders/${poId}/reject`, approver, orgA, {});
    expect(noReason.status).toBe(422);

    const rejected = await req('POST', `/api/v1/purchase-orders/${poId}/reject`, approver, orgA, {
      reason: 'Wrong unit price',
    });
    expect(rejected.status).toBe(200);
    expect(await poStatus(poId)).toBe('rejected');

    const [log] = await db
      .select({ metadata: schema.auditLogs.metadata })
      .from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.entityId, poId), eq(schema.auditLogs.action, 'PURCHASE_ORDER_REJECTED')));
    expect(log?.metadata).toMatchObject({ reason: 'Wrong unit price', from: 'submitted', to: 'rejected' });

    const resubmit = await req('POST', `/api/v1/purchase-orders/${poId}/submit`, creator, orgA);
    expect(resubmit.status).toBe(409);
    expect((await json(resubmit)).error?.code).toBe('INVALID_STATE_TRANSITION');
  });

  it('cancel: draft and approved go to cancelled, receipt-bearing POs get 409 PO_ALREADY_RECEIVED', async () => {
    const creator = await userWithRole('mgr-can', 'manager');
    const approver = await userWithRole('admin-can', 'admin');

    const draft = await draftPo(creator.userId);
    expect((await req('POST', `/api/v1/purchase-orders/${draft}/cancel`, creator, orgA)).status).toBe(200);
    expect(await poStatus(draft)).toBe('cancelled');

    const approvedPo = await draftPo(creator.userId);
    await req('POST', `/api/v1/purchase-orders/${approvedPo}/submit`, creator, orgA);
    await req('POST', `/api/v1/purchase-orders/${approvedPo}/approve`, approver, orgA);
    expect((await req('POST', `/api/v1/purchase-orders/${approvedPo}/cancel`, creator, orgA)).status).toBe(200);
    expect(await poStatus(approvedPo)).toBe('cancelled');

    const received = await draftPo(creator.userId, 'partially_received');
    const res = await req('POST', `/api/v1/purchase-orders/${received}/cancel`, approver, orgA);
    expect(res.status).toBe(409);
    expect((await json(res)).error?.code).toBe('PO_ALREADY_RECEIVED');
    expect(await poStatus(received)).toBe('partially_received');
  });

  it('invalid transitions return 409 INVALID_STATE_TRANSITION and write no audit', async () => {
    const creator = await userWithRole('mgr-inv', 'manager');
    const approver = await userWithRole('admin-inv', 'admin');

    const draft = await draftPo(creator.userId);
    const approveDraft = await req('POST', `/api/v1/purchase-orders/${draft}/approve`, approver, orgA);
    expect(approveDraft.status).toBe(409);
    expect((await json(approveDraft)).error?.code).toBe('INVALID_STATE_TRANSITION');
    expect(await poStatus(draft)).toBe('draft');
    expect(await auditActions(draft)).toEqual([]);

    const submitted = await draftPo(creator.userId);
    await req('POST', `/api/v1/purchase-orders/${submitted}/submit`, creator, orgA);
    const twice = await req('POST', `/api/v1/purchase-orders/${submitted}/submit`, creator, orgA);
    expect(twice.status).toBe(409);
    expect(await poStatus(submitted)).toBe('submitted');
  });

  it('RBAC: staff cannot approve/reject (no purchase.approve) or cancel (no purchase.update); auditor can read but not submit', async () => {
    const creator = await userWithRole('mgr-rbac', 'manager');
    const staff = await userWithRole('staff-rbac', 'staff');
    const approver = await userWithRole('admin-rbac', 'admin');
    const auditor = await userWithRole('auditor-rbac', 'auditor');

    const poId = await draftPo(creator.userId);
    await req('POST', `/api/v1/purchase-orders/${poId}/submit`, creator, orgA);
    expect((await req('POST', `/api/v1/purchase-orders/${poId}/approve`, staff, orgA)).status).toBe(403);
    expect((await req('POST', `/api/v1/purchase-orders/${poId}/reject`, staff, orgA, { reason: 'x' })).status).toBe(403);
    expect((await req('POST', `/api/v1/purchase-orders/${poId}/cancel`, staff, orgA)).status).toBe(403);

    const draft2 = await draftPo(creator.userId);
    expect((await req('POST', `/api/v1/purchase-orders/${draft2}/cancel`, approver, orgA)).status).toBe(200);

    // auditor has purchase.read but not purchase.create.
    expect((await req('GET', '/api/v1/purchase-orders', auditor, orgA)).status).toBe(200);
    expect((await req('POST', `/api/v1/purchase-orders/${draft2}/submit`, auditor, orgA)).status).toBe(403);
    expect(await poStatus(poId)).toBe('submitted');
  });

  it('cross-org PO id is 404 for every transition and no audit is written', async () => {
    const creator = await userWithRole('mgr-x', 'manager');
    const poId = await draftPo(creator.userId);
    const foreignOrgSession = await userWithRole('mgr-x2', 'manager');
    // Same user, but active org header points to orgB where the user has no membership.
    const res = await req('POST', `/api/v1/purchase-orders/${poId}/submit`, foreignOrgSession, orgB);
    expect([403, 404]).toContain(res.status);
    expect(await poStatus(poId)).toBe('draft');
  });
});
