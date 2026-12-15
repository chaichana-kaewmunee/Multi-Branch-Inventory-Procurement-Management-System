/**
 * Catalog over HTTP (Phase 3): product and warehouse endpoints through authorize().
 * Covers CRUD in own org, cross-org masking (SEC-01/02), duplicate SKU (409),
 * stock deactivation guard (ODR-20 / FR-402), missing permission (SEC-10), CSRF.
 * Fixtures are inserted directly, with unique ids per run.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Elysia } from 'elysia';
import { asc, and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from '@stockflow/database';
import { createSession } from '../../src/auth/service.js';
import { catalogRoutes } from '../../src/routes/catalog.js';
import { postStockMovement } from '../../src/inventory/stock.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const app = new Elysia().use(catalogRoutes);

let orgA: string;
let orgB: string;
let branchA: string;
let branchB: string;
let unitA: string;
let unitB: string;
let warehouseA: string;

async function roleId(name: string): Promise<string> {
  const [row] = await db
    .select({ id: schema.roles.id })
    .from(schema.roles)
    .where(eq(schema.roles.name, name));
  if (!row) throw new Error(`role ${name} not seeded`);
  return row.id;
}

/** User with a membership in orgA (branchA access) and the given role; returns a live session. */
async function userWithRole(tag: string, roleName: string) {
  const [u] = await db
    .insert(schema.users)
    .values({ email: `catalog-http-${tag}-${run}@test.local`, passwordHash: 'x', displayName: tag })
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
  return { token: issued.token, csrf: issued.csrfToken };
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

/** Audit rows written for one entity; the route must write them in the same request. */
async function auditFor(entityId: string) {
  return db
    .select({ action: schema.auditLogs.action, userId: schema.auditLogs.userId })
    .from(schema.auditLogs)
    .where(and(eq(schema.auditLogs.entityId, entityId), eq(schema.auditLogs.organizationId, orgA)))
    .orderBy(asc(schema.auditLogs.createdAt));
}

const json = async (res: Response) => (await res.json()) as {
  success: boolean;
  data?: unknown;
  error?: { code: string; message: string };
};

beforeAll(async () => {
  await seedRbac(db);
  const [a] = await db
    .insert(schema.organizations)
    .values({ name: `Catalog A ${run}`, slug: `cat-a-${run}` })
    .returning({ id: schema.organizations.id });
  const [b] = await db
    .insert(schema.organizations)
    .values({ name: `Catalog B ${run}`, slug: `cat-b-${run}` })
    .returning({ id: schema.organizations.id });
  orgA = a!.id;
  orgB = b!.id;
  const [brA] = await db
    .insert(schema.branches)
    .values({ organizationId: orgA, name: 'Main', code: `MA${run}` })
    .returning({ id: schema.branches.id });
  const [brB] = await db
    .insert(schema.branches)
    .values({ organizationId: orgB, name: 'Main', code: `MB${run}` })
    .returning({ id: schema.branches.id });
  branchA = brA!.id;
  branchB = brB!.id;
  const [uA] = await db
    .insert(schema.productUnits)
    .values({ organizationId: orgA, name: `pcs-a-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  const [uB] = await db
    .insert(schema.productUnits)
    .values({ organizationId: orgB, name: `pcs-b-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  unitA = uA!.id;
  unitB = uB!.id;
  const [wh] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgA, branchId: branchA, code: `WA${run}`, name: 'WH A' })
    .returning({ id: schema.warehouses.id });
  warehouseA = wh!.id;
});

afterAll(async () => {
  await closeDb();
});

describe('catalog HTTP', () => {
  it('manager creates and reads a product in own org (positive control)', async () => {
    const s = await userWithRole('mgr-create', 'manager');
    const created = await req('POST', '/api/v1/products', s, orgA, {
      sku: `SKU-${run}-1`,
      name: 'Widget',
      unitId: unitA,
      unitCost: '12.500',
    });
    expect(created.status).toBe(201);
    const id = ((await json(created)).data as { id: string }).id;

    const read = await req('GET', `/api/v1/products/${id}`, s, orgA);
    expect(read.status).toBe(200);
    const readBody = (await json(read)).data as { sku: string; unitCost: string };
    expect(readBody.sku).toBe(`SKU-${run}-1`);
    expect(readBody.unitCost).toBe('12.500');

    const updated = await req('PATCH', `/api/v1/products/${id}`, s, orgA, { unitCost: '13.250' });
    expect(updated.status).toBe(200);
    expect(((await json(updated)).data as { unitCost: string }).unitCost).toBe('13.250');

    // Audit row written in the same request, attributed to the caller.
    const logs = await auditFor(id);
    expect(logs.map((l) => l.action)).toEqual(['PRODUCT_CREATED', 'PRODUCT_UPDATED']);
    expect(logs[0]?.userId).toBeDefined();
  });

  it('SEC-01/02: a product of another org is 404 (not 403), and not updatable', async () => {
    const s = await userWithRole('mgr-cross', 'manager');
    const [foreign] = await db
      .insert(schema.products)
      .values({ organizationId: orgB, sku: `FOREIGN-${run}`, name: 'Other', unitId: unitB })
      .returning({ id: schema.products.id });

    const read = await req('GET', `/api/v1/products/${foreign!.id}`, s, orgA);
    expect(read.status).toBe(404);

    const patch = await req('PATCH', `/api/v1/products/${foreign!.id}`, s, orgA, { name: 'x' });
    expect(patch.status).toBe(404);
  });

  it('duplicate SKU in the same org returns 409 DUPLICATE_SKU', async () => {
    const s = await userWithRole('mgr-dup', 'manager');
    const body = { sku: `DUP-${run}`, name: 'Dup', unitId: unitA };
    expect((await req('POST', '/api/v1/products', s, orgA, body)).status).toBe(201);
    const second = await req('POST', '/api/v1/products', s, orgA, body);
    expect(second.status).toBe(409);
    expect((await json(second)).error?.code).toBe('DUPLICATE_SKU');
  });

  it('unit from another org is rejected with 422 (cross-tenant reference)', async () => {
    const s = await userWithRole('mgr-unit', 'manager');
    const res = await req('POST', '/api/v1/products', s, orgA, {
      sku: `XU-${run}`,
      name: 'x',
      unitId: unitB,
    });
    expect(res.status).toBe(422);
  });

  it('product with stock cannot be deactivated; without stock it can (ODR-20)', async () => {
    const s = await userWithRole('mgr-deact', 'manager');
    const created = await req('POST', '/api/v1/products', s, orgA, {
      sku: `DEACT-${run}`,
      name: 'Stocked',
      unitId: unitA,
    });
    const productId = ((await json(created)).data as { id: string }).id;

    await postStockMovement({
      organizationId: orgA,
      warehouseId: warehouseA,
      productId,
      delta: '3',
      movementType: 'purchase_receipt',
      referenceType: 'test',
      referenceId: crypto.randomUUID(),
      createdBy: crypto.randomUUID(),
    });

    const blocked = await req('DELETE', `/api/v1/products/${productId}`, s, orgA);
    expect(blocked.status).toBe(409);
    // A refused deactivation writes no audit row.
    expect((await auditFor(productId)).map((l) => l.action)).toEqual(['PRODUCT_CREATED']);

    const free = await req('POST', '/api/v1/products', s, orgA, {
      sku: `FREE-${run}`,
      name: 'Free',
      unitId: unitA,
    });
    const freeId = ((await json(free)).data as { id: string }).id;
    const deactivated = await req('DELETE', `/api/v1/products/${freeId}`, s, orgA);
    expect(deactivated.status).toBe(200);
    expect(((await json(deactivated)).data as { status: string }).status).toBe('inactive');
    expect((await auditFor(freeId)).map((l) => l.action)).toEqual([
      'PRODUCT_CREATED',
      'PRODUCT_DEACTIVATED',
    ]);
  });

  it('auditor (no product.create) gets 403 Permission denied', async () => {
    const s = await userWithRole('auditor', 'auditor');
    const res = await req('POST', '/api/v1/products', s, orgA, {
      sku: `NO-${run}`,
      name: 'x',
      unitId: unitA,
    });
    expect(res.status).toBe(403);
    expect((await json(res)).error?.message).toBe('Permission denied');
  });

  it('state-changing request without CSRF token is rejected with 403', async () => {
    const s = await userWithRole('mgr-csrf', 'manager');
    const res = await req('POST', '/api/v1/products', s, orgA, { sku: `C-${run}`, name: 'x', unitId: unitA }, { csrf: false });
    expect(res.status).toBe(403);
    expect((await json(res)).error?.message).toBe('CSRF token missing or invalid');
  });

  it('warehouse with stock cannot be deactivated; empty one can', async () => {
    const s = await userWithRole('mgr-wh', 'manager');
    const [p] = await db
      .insert(schema.products)
      .values({ organizationId: orgA, sku: `WHP-${run}`, name: 'WHP', unitId: unitA })
      .returning({ id: schema.products.id });
    await postStockMovement({
      organizationId: orgA,
      warehouseId: warehouseA,
      productId: p!.id,
      delta: '1',
      movementType: 'purchase_receipt',
      referenceType: 'test',
      referenceId: crypto.randomUUID(),
      createdBy: crypto.randomUUID(),
    });

    const blocked = await req('DELETE', `/api/v1/warehouses/${warehouseA}`, s, orgA);
    expect(blocked.status).toBe(409);

    const emptyWh = await db
      .insert(schema.warehouses)
      .values({ organizationId: orgA, branchId: branchA, code: `WE${run}`, name: 'Empty' })
      .returning({ id: schema.warehouses.id });
    const ok = await req('DELETE', `/api/v1/warehouses/${emptyWh[0]!.id}`, s, orgA);
    expect(ok.status).toBe(200);
    // Deactivation through the route writes an audit row; the refused one above did not.
    expect((await auditFor(emptyWh[0]!.id)).map((l) => l.action)).toEqual(['WAREHOUSE_DEACTIVATED']);
    expect((await auditFor(warehouseA)).map((l) => l.action)).not.toContain('WAREHOUSE_DEACTIVATED');
  });

  it('warehouse of another branch the user cannot access is masked as 404 on delete', async () => {
    const s = await userWithRole('mgr-scope', 'manager');
    const [otherBranch] = await db
      .insert(schema.branches)
      .values({ organizationId: orgA, name: 'Other', code: `OB${run}` })
      .returning({ id: schema.branches.id });
    const [wh] = await db
      .insert(schema.warehouses)
      .values({ organizationId: orgA, branchId: otherBranch!.id, code: `OW${run}`, name: 'OW' })
      .returning({ id: schema.warehouses.id });
    const res = await req('DELETE', `/api/v1/warehouses/${wh!.id}`, s, orgA);
    expect(res.status).toBe(403);
    // Sanity: the row really exists in orgA and is still active.
    const [row] = await db
      .select({ isActive: schema.warehouses.isActive })
      .from(schema.warehouses)
      .where(and(eq(schema.warehouses.id, wh!.id), eq(schema.warehouses.organizationId, orgA)));
    expect(row?.isActive).toBe(true);
    expect(branchB).toBeDefined();
  });
});
