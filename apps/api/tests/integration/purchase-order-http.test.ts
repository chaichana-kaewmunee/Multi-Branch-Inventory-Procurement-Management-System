/**
 * Purchase order create over HTTP (Gate 4 · phase 2). Covers the happy path (number, header,
 * items, audit in the same request), SUPPLIER_INACTIVE 409, cross-org supplier/warehouse/product
 * returning 404 (SEC-01), validation (422), missing permission (403) and CSRF (403).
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
let warehouseB: string;
let unitA: string;
let unitB: string;
let productA: string;
let productB: string;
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
    .values({ email: `po-http-${tag}-${run}@test.local`, passwordHash: 'x', displayName: tag })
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

const json = async (res: Response) =>
  (await res.json()) as {
    success: boolean;
    data?: Record<string, unknown>;
    error?: { code: string; message: string };
  };

async function newSupplier(org: string, active = true): Promise<string> {
  const [row] = await db
    .insert(schema.suppliers)
    .values({ organizationId: org, name: `PO-sup-${crypto.randomUUID()}`, isActive: active })
    .returning({ id: schema.suppliers.id });
  return row!.id;
}

const validBody = () => ({
  supplierId: supplierA,
  warehouseId: warehouseA,
  expectedDate: '2030-01-15',
  items: [{ productId: productA, orderedQuantity: 10, unitCost: 2.5 }],
});

beforeAll(async () => {
  await seedRbac(db);
  const [a] = await db
    .insert(schema.organizations)
    .values({ name: `PO A ${run}`, slug: `po-a-${run}` })
    .returning({ id: schema.organizations.id });
  const [b] = await db
    .insert(schema.organizations)
    .values({ name: `PO B ${run}`, slug: `po-b-${run}` })
    .returning({ id: schema.organizations.id });
  orgA = a!.id;
  orgB = b!.id;
  const [br] = await db
    .insert(schema.branches)
    .values({ organizationId: orgA, name: 'Main', code: `PA${run}` })
    .returning({ id: schema.branches.id });
  branchA = br!.id;
  const [wa] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgA, branchId: branchA, code: `PW${run}`, name: 'WH A' })
    .returning({ id: schema.warehouses.id });
  warehouseA = wa!.id;
  const [ob] = await db
    .insert(schema.branches)
    .values({ organizationId: orgB, name: 'Main B', code: `PB${run}` })
    .returning({ id: schema.branches.id });
  const [wb] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgB, branchId: ob!.id, code: `PX${run}`, name: 'WH B' })
    .returning({ id: schema.warehouses.id });
  warehouseB = wb!.id;
  const [u] = await db
    .insert(schema.productUnits)
    .values({ organizationId: orgA, name: `pcs-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  unitA = u!.id;
  const [uB] = await db
    .insert(schema.productUnits)
    .values({ organizationId: orgB, name: `pcs-b-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  unitB = uB!.id;
  const [pa] = await db
    .insert(schema.products)
    .values({ organizationId: orgA, sku: `PA-${run}`, name: 'Prod A', unitId: unitA })
    .returning({ id: schema.products.id });
  productA = pa!.id;
  const [pb] = await db
    .insert(schema.products)
    .values({ organizationId: orgB, sku: `PB-${run}`, name: 'Prod B', unitId: unitB })
    .returning({ id: schema.products.id });
  productB = pb!.id;
  supplierA = await newSupplier(orgA);
});

afterAll(async () => {
  await closeDb();
});

describe('purchase order create HTTP', () => {
  it('replays successful lifecycle transitions and rejects key reuse across endpoints', async () => {
    const creator = await userWithRole('mgr-idempotency-create', 'manager');
    const approver = await userWithRole('mgr-idempotency-approve', 'manager');
    const createRes = await req('POST', '/api/v1/purchase-orders', creator, orgA, validBody());
    expect(createRes.status).toBe(201);
    const purchaseOrderId = (await json(createRes)).data!.id as string;

    const approveKey = `po-approve-${crypto.randomUUID()}`;
    const approvePath = `/api/v1/purchase-orders/${purchaseOrderId}/approve`;
    const rejectedApprove = await req('POST', approvePath, approver, orgA, undefined, { idempotencyKey: approveKey });
    expect(rejectedApprove.status).toBe(409);
    expect((await json(rejectedApprove)).error?.code).toBe('INVALID_STATE_TRANSITION');

    const submitKey = `po-submit-${crypto.randomUUID()}`;
    const submitPath = `/api/v1/purchase-orders/${purchaseOrderId}/submit`;
    const submitRes = await req('POST', submitPath, creator, orgA, undefined, { idempotencyKey: submitKey });
    expect(submitRes.status).toBe(200);
    const submitted = await json(submitRes);
    expect(submitted.data!.status).toBe('submitted');

    const submitReplay = await req('POST', submitPath, creator, orgA, undefined, { idempotencyKey: submitKey });
    expect(submitReplay.status).toBe(200);
    expect((await json(submitReplay)).data!.id).toBe(submitted.data!.id);

    const reusedKey = await req('POST', approvePath, approver, orgA, undefined, { idempotencyKey: submitKey });
    expect(reusedKey.status).toBe(409);
    expect((await json(reusedKey)).error?.code).toBe('IDEMPOTENCY_KEY_REUSED');

    const approveRes = await req('POST', approvePath, approver, orgA, undefined, { idempotencyKey: approveKey });
    expect(approveRes.status).toBe(200);
    expect((await json(approveRes)).data!.status).toBe('approved');
  });

  it('manager creates a PO: 201, PO-YYYY-NNNNNN number, draft, items, audit in the same request', async () => {
    const s = await userWithRole('mgr-ok', 'manager');
    const res = await req('POST', '/api/v1/purchase-orders', s, orgA, validBody());
    expect(res.status).toBe(201);
    const po = (await json(res)).data as { id: string; documentNo: string; status: string };
    expect(po.status).toBe('draft');
    expect(po.documentNo).toMatch(new RegExp(`^PO-${new Date().getFullYear()}-\\d{6}$`));

    const items = await db
      .select({ productId: schema.purchaseOrderItems.productId })
      .from(schema.purchaseOrderItems)
      .where(eq(schema.purchaseOrderItems.purchaseOrderId, po.id));
    expect(items.map((i) => i.productId)).toEqual([productA]);

    const logs = await db
      .select({ action: schema.auditLogs.action, userId: schema.auditLogs.userId })
      .from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.entityId, po.id), eq(schema.auditLogs.organizationId, orgA)));
    expect(logs.map((l) => l.action)).toEqual(['PURCHASE_ORDER_CREATED']);
    expect(logs[0]?.userId).toBe(s.userId);
  });

  it('inactive supplier returns 409 SUPPLIER_INACTIVE and creates no PO', async () => {
    const s = await userWithRole('mgr-inactive', 'manager');
    const inactive = await newSupplier(orgA, false);
    const before = await db
      .select({ id: schema.purchaseOrders.id })
      .from(schema.purchaseOrders)
      .where(eq(schema.purchaseOrders.supplierId, inactive));
    const res = await req('POST', '/api/v1/purchase-orders', s, orgA, {
      ...validBody(),
      supplierId: inactive,
    });
    expect(res.status).toBe(409);
    expect((await json(res)).error?.code).toBe('SUPPLIER_INACTIVE');
    const after = await db
      .select({ id: schema.purchaseOrders.id })
      .from(schema.purchaseOrders)
      .where(eq(schema.purchaseOrders.supplierId, inactive));
    expect(after.length).toBe(before.length);
  });

  it('SEC-01: supplier, warehouse or product of another org is 404', async () => {
    const s = await userWithRole('mgr-cross', 'manager');
    const foreignSupplier = await newSupplier(orgB);
    expect(
      (await req('POST', '/api/v1/purchase-orders', s, orgA, { ...validBody(), supplierId: foreignSupplier })).status,
    ).toBe(404);
    expect(
      (await req('POST', '/api/v1/purchase-orders', s, orgA, { ...validBody(), warehouseId: warehouseB })).status,
    ).toBe(404);
    expect(
      (
        await req('POST', '/api/v1/purchase-orders', s, orgA, {
          ...validBody(),
          items: [{ productId: productB, orderedQuantity: 1, unitCost: 1 }],
        })
      ).status,
    ).toBe(404);
  });

  it('validation: empty items and more than 3 decimals on quantity are rejected', async () => {
    const s = await userWithRole('mgr-val', 'manager');
    expect(
      (await req('POST', '/api/v1/purchase-orders', s, orgA, { ...validBody(), items: [] })).status,
    ).toBe(422);
    const bad = await req('POST', '/api/v1/purchase-orders', s, orgA, {
      ...validBody(),
      items: [{ productId: productA, orderedQuantity: 1.2345, unitCost: 1 }],
    });
    expect(bad.status).toBe(422);
  });

  it('enforces item count bounds (1..100) and creates no PO, items, or audit logs on invalid counts', async () => {
    const s = await userWithRole('mgr-item-bounds', 'manager');
    const makeItems = (n: number) =>
      Array.from({ length: n }, () => ({ productId: productA, orderedQuantity: 1, unitCost: 2.5 }));

    const countBefore = async () => {
      const [pos, poItems, logs] = await Promise.all([
        db.select({ id: schema.purchaseOrders.id }).from(schema.purchaseOrders).where(eq(schema.purchaseOrders.createdBy, s.userId)),
        db.select({ id: schema.purchaseOrderItems.id }).from(schema.purchaseOrderItems).where(eq(schema.purchaseOrderItems.organizationId, orgA)),
        db
          .select({ id: schema.auditLogs.id })
          .from(schema.auditLogs)
          .where(and(eq(schema.auditLogs.organizationId, orgA), eq(schema.auditLogs.userId, s.userId), eq(schema.auditLogs.action, 'PURCHASE_ORDER_CREATED'))),
      ]);
      return { pos: pos.length, poItems: poItems.length, logs: logs.length };
    };

    const before = await countBefore();

    // 0 items, missing items, 101 items, 1000 items -> all rejected with 422
    expect((await req('POST', '/api/v1/purchase-orders', s, orgA, { ...validBody(), items: [] })).status).toBe(422);
    expect((await req('POST', '/api/v1/purchase-orders', s, orgA, { supplierId: supplierA, warehouseId: warehouseA })).status).toBe(422);
    expect((await req('POST', '/api/v1/purchase-orders', s, orgA, { ...validBody(), items: makeItems(101) })).status).toBe(422);
    expect((await req('POST', '/api/v1/purchase-orders', s, orgA, { ...validBody(), items: makeItems(1000) })).status).toBe(422);

    const afterInvalid = await countBefore();
    expect(afterInvalid).toEqual(before);

    // 1 item -> accepted (201)
    const oneRes = await req('POST', '/api/v1/purchase-orders', s, orgA, { ...validBody(), items: makeItems(1) });
    expect(oneRes.status).toBe(201);

    // 100 items -> accepted (201)
    const hundredRes = await req('POST', '/api/v1/purchase-orders', s, orgA, { ...validBody(), items: makeItems(100) });
    expect(hundredRes.status).toBe(201);
  });

  it('auditor (no purchase.create) gets 403 Permission denied', async () => {
    const s = await userWithRole('auditor-po', 'auditor');
    const res = await req('POST', '/api/v1/purchase-orders', s, orgA, validBody());
    expect(res.status).toBe(403);
    expect((await json(res)).error?.message).toBe('Permission denied');
  });

  it('state-changing request without CSRF token is rejected with 403', async () => {
    const s = await userWithRole('mgr-csrf-po', 'manager');
    const res = await req('POST', '/api/v1/purchase-orders', s, orgA, validBody(), { csrf: false });
    expect(res.status).toBe(403);
    expect((await json(res)).error?.message).toBe('CSRF token missing or invalid');
  });
});
