/**
 * Supplier over HTTP (Gate 4 · step 2): list/get/create/update/deactivate through authorize().
 * Covers CRUD + validation, cross-org masking (SEC-01 → 404), missing permission (403),
 * CSRF, audit per mutation, duplicate name (409), and the open-PO deactivate guard
 * (SUPPLIER_HAS_OPEN_PURCHASE_ORDERS 409). Fixtures are inserted directly, unique per run.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Elysia } from 'elysia';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from '@stockflow/database';
import { createSession } from '../../src/auth/service.js';
import { supplierRoutes } from '../../src/routes/suppliers.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const app = new Elysia().use(supplierRoutes);

let orgA: string;
let orgB: string;
let branchA: string;
let warehouseA: string;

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
    .values({ email: `supplier-http-${tag}-${run}@test.local`, passwordHash: 'x', displayName: tag })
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
  opts: { csrf?: boolean } = {},
) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (s) headers.cookie = `sf_session=${s.token}`;
  if (s && opts.csrf !== false) headers['x-csrf-token'] = s.csrf;
  if (org) headers['x-active-organization'] = org;
  return app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

/** Audit rows written for one supplier; the route must write them in the same request. */
async function auditFor(entityId: string) {
  return db
    .select({ action: schema.auditLogs.action, userId: schema.auditLogs.userId })
    .from(schema.auditLogs)
    .where(and(eq(schema.auditLogs.entityId, entityId), eq(schema.auditLogs.organizationId, orgA)));
}

const json = async (res: Response) =>
  (await res.json()) as {
    success: boolean;
    data?: unknown;
    error?: { code: string; message: string };
  };

/** Insert a purchase order for a supplier; status decides whether it counts as open. */
async function insertPo(supplierId: string, status: string, org = orgA) {
  await db.insert(schema.purchaseOrders).values({
    organizationId: org,
    warehouseId: warehouseA,
    supplierId,
    documentNo: `PO-${run}-${crypto.randomUUID().slice(0, 8)}`,
    status,
    createdBy: crypto.randomUUID(),
  });
}

beforeAll(async () => {
  await seedRbac(db);
  const [a] = await db
    .insert(schema.organizations)
    .values({ name: `Supplier A ${run}`, slug: `sup-a-${run}` })
    .returning({ id: schema.organizations.id });
  const [b] = await db
    .insert(schema.organizations)
    .values({ name: `Supplier B ${run}`, slug: `sup-b-${run}` })
    .returning({ id: schema.organizations.id });
  orgA = a!.id;
  orgB = b!.id;
  const [br] = await db
    .insert(schema.branches)
    .values({ organizationId: orgA, name: 'Main', code: `SA${run}` })
    .returning({ id: schema.branches.id });
  branchA = br!.id;
  const [wh] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgA, branchId: branchA, code: `SW${run}`, name: 'WH' })
    .returning({ id: schema.warehouses.id });
  warehouseA = wh!.id;
});

afterAll(async () => {
  await closeDb();
});

describe('supplier HTTP', () => {
  it('manager creates, reads and updates a supplier in own org (positive control)', async () => {
    const s = await userWithRole('mgr-crud', 'manager');
    const created = await req('POST', '/api/v1/suppliers', s, orgA, {
      name: `Acme ${run}`,
      email: 'sales@acme.test',
      phone: '020000000',
    });
    expect(created.status).toBe(201);
    const id = ((await json(created)).data as { id: string }).id;

    const read = await req('GET', `/api/v1/suppliers/${id}`, s, orgA);
    expect(read.status).toBe(200);
    expect(((await json(read)).data as { name: string }).name).toBe(`Acme ${run}`);

    const patched = await req('PATCH', `/api/v1/suppliers/${id}`, s, orgA, { phone: '029999999' });
    expect(patched.status).toBe(200);
    expect(((await json(patched)).data as { phone: string }).phone).toBe('029999999');

    // Audit row per mutation, attributed to the caller.
    const logs = await auditFor(id);
    expect(logs.map((l) => l.action).sort()).toEqual(['SUPPLIER_CREATED', 'SUPPLIER_UPDATED']);
    expect(logs[0]?.userId).toBe(s.userId);
  });

  it('validation: empty name is rejected with 422', async () => {
    const s = await userWithRole('mgr-val', 'manager');
    const res = await req('POST', '/api/v1/suppliers', s, orgA, { name: '' });
    expect(res.status).toBe(422);
  });

  it('SEC-01: a supplier of another org is 404 (not 403) for read, update and deactivate', async () => {
    const s = await userWithRole('mgr-cross', 'manager');
    const [foreign] = await db
      .insert(schema.suppliers)
      .values({ organizationId: orgB, name: `Foreign ${run}` })
      .returning({ id: schema.suppliers.id });

    expect((await req('GET', `/api/v1/suppliers/${foreign!.id}`, s, orgA)).status).toBe(404);
    expect(
      (await req('PATCH', `/api/v1/suppliers/${foreign!.id}`, s, orgA, { name: 'x' })).status,
    ).toBe(404);
    expect(
      (await req('PATCH', `/api/v1/suppliers/${foreign!.id}`, s, orgA, { isActive: false })).status,
    ).toBe(404);

    // The foreign row is untouched.
    const [row] = await db
      .select({ name: schema.suppliers.name, isActive: schema.suppliers.isActive })
      .from(schema.suppliers)
      .where(eq(schema.suppliers.id, foreign!.id));
    expect(row).toEqual({ name: `Foreign ${run}`, isActive: true });
  });

  it('duplicate name in the same org returns 409 DUPLICATE_SUPPLIER', async () => {
    const s = await userWithRole('mgr-dup', 'manager');
    const body = { name: `Dup ${run}` };
    expect((await req('POST', '/api/v1/suppliers', s, orgA, body)).status).toBe(201);
    const second = await req('POST', '/api/v1/suppliers', s, orgA, body);
    expect(second.status).toBe(409);
    expect((await json(second)).error?.code).toBe('DUPLICATE_SUPPLIER');
  });

  it('deactivate with an open PO returns 409 SUPPLIER_HAS_OPEN_PURCHASE_ORDERS and writes no audit', async () => {
    const s = await userWithRole('mgr-open', 'manager');
    const created = await req('POST', '/api/v1/suppliers', s, orgA, { name: `Open ${run}` });
    const id = ((await json(created)).data as { id: string }).id;
    await insertPo(id, 'approved');

    const res = await req('PATCH', `/api/v1/suppliers/${id}`, s, orgA, { isActive: false });
    expect(res.status).toBe(409);
    expect((await json(res)).error?.code).toBe('SUPPLIER_HAS_OPEN_PURCHASE_ORDERS');

    const [row] = await db
      .select({ isActive: schema.suppliers.isActive })
      .from(schema.suppliers)
      .where(eq(schema.suppliers.id, id));
    expect(row?.isActive).toBe(true);
    expect((await auditFor(id)).map((l) => l.action)).toEqual(['SUPPLIER_CREATED']);
  });

  it('each open status blocks deactivate; closed statuses do not', async () => {
    const s = await userWithRole('mgr-status', 'manager');
    for (const status of ['draft', 'submitted', 'partially_received']) {
      const created = await req('POST', '/api/v1/suppliers', s, orgA, {
        name: `St-${status}-${run}`,
      });
      const id = ((await json(created)).data as { id: string }).id;
      await insertPo(id, status);
      const res = await req('PATCH', `/api/v1/suppliers/${id}`, s, orgA, { isActive: false });
      expect(res.status, status).toBe(409);
    }
    for (const status of ['fully_received', 'closed', 'cancelled', 'rejected']) {
      const created = await req('POST', '/api/v1/suppliers', s, orgA, {
        name: `Cl-${status}-${run}`,
      });
      const id = ((await json(created)).data as { id: string }).id;
      await insertPo(id, status);
      const res = await req('PATCH', `/api/v1/suppliers/${id}`, s, orgA, { isActive: false });
      expect(res.status, status).toBe(200);
    }
  });

  it('deactivate with no open PO succeeds and writes SUPPLIER_DEACTIVATED', async () => {
    const s = await userWithRole('mgr-free', 'manager');
    const created = await req('POST', '/api/v1/suppliers', s, orgA, { name: `Free ${run}` });
    const id = ((await json(created)).data as { id: string }).id;
    const res = await req('PATCH', `/api/v1/suppliers/${id}`, s, orgA, { isActive: false });
    expect(res.status).toBe(200);
    expect(((await json(res)).data as { isActive: boolean }).isActive).toBe(false);
    expect((await auditFor(id)).map((l) => l.action)).toEqual([
      'SUPPLIER_CREATED',
      'SUPPLIER_DEACTIVATED',
    ]);
  });

  it('auditor (supplier.read only) gets 403 Permission denied on create', async () => {
    const s = await userWithRole('auditor', 'auditor');
    const res = await req('POST', '/api/v1/suppliers', s, orgA, { name: `NoPerm ${run}` });
    expect(res.status).toBe(403);
    expect((await json(res)).error?.message).toBe('Permission denied');
  });

  it('state-changing request without CSRF token is rejected with 403', async () => {
    const s = await userWithRole('mgr-csrf', 'manager');
    const res = await req(
      'POST',
      '/api/v1/suppliers',
      s,
      orgA,
      { name: `Csrf ${run}` },
      { csrf: false },
    );
    expect(res.status).toBe(403);
    expect((await json(res)).error?.message).toBe('CSRF token missing or invalid');
  });
});
