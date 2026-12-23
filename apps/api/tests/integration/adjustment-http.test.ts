/**
 * Adjustment over HTTP (Phase 3): endpoints for creating and posting stock adjustments.
 * Covers draft creation, atomic posting, non-negative stock guard,
 * document numbering (ODR-19), RBAC (SEC-10/11), and cross-org masking.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Elysia } from 'elysia';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from '@stockflow/database';
import { createSession } from '../../src/auth/service.js';
import { adjustmentRoutes } from '../../src/routes/adjustments.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const app = new Elysia().use(adjustmentRoutes);

let orgA: string;
let orgB: string;
let branchA: string;
let unitA: string;
let unitB: string;
let warehouseA: string;
let warehouseB: string;

async function roleId(name: string): Promise<string> {
  const [row] = await db
    .select({ id: schema.roles.id })
    .from(schema.roles)
    .where(eq(schema.roles.name, name));
  if (!row) throw new Error(`role ${name} not seeded`);
  return row.id;
}

async function userWithRole(tag: string, roleName: string) {
  const [u] = await db
    .insert(schema.users)
    .values({ email: `adj-http-${tag}-${run}@test.local`, passwordHash: 'x', displayName: tag })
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

const json = async (res: Response) => (await res.json()) as {
  success: boolean;
  data?: Record<string, unknown>;
  error?: { code: string; message: string };
};

beforeAll(async () => {
  await seedRbac(db);
  const [a] = await db
    .insert(schema.organizations)
    .values({ name: `Adj A ${run}`, slug: `adj-a-${run}` })
    .returning({ id: schema.organizations.id });
  const [b] = await db
    .insert(schema.organizations)
    .values({ name: `Adj B ${run}`, slug: `adj-b-${run}` })
    .returning({ id: schema.organizations.id });
  orgA = a!.id;
  orgB = b!.id;
  const [brA] = await db
    .insert(schema.branches)
    .values({ organizationId: orgA, name: 'Main', code: `MA${run}` })
    .returning({ id: schema.branches.id });
  branchA = brA!.id;
  const [uA] = await db
    .insert(schema.productUnits)
    .values({ organizationId: orgA, name: `pcs-a-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  unitA = uA!.id;
  const [uB] = await db
    .insert(schema.productUnits)
    .values({ organizationId: orgB, name: `pcs-b-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  unitB = uB!.id;
  const [brB] = await db
    .insert(schema.branches)
    .values({ organizationId: orgB, name: 'Other', code: `MB${run}` })
    .returning({ id: schema.branches.id });
  const [wh] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgA, branchId: branchA, code: `WA${run}`, name: 'WH A' })
    .returning({ id: schema.warehouses.id });
  warehouseA = wh!.id;
  const [otherWarehouse] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgB, branchId: brB!.id, code: `WB${run}`, name: 'WH B' })
    .returning({ id: schema.warehouses.id });
  warehouseB = otherWarehouse!.id;
});

afterAll(async () => {
  await closeDb();
});

describe('Adjustment HTTP', () => {
  it('manager can create a draft adjustment', async () => {
    const s = await userWithRole('mgr-draft', 'manager');
    const [p] = await db
      .insert(schema.products)
      .values({ organizationId: orgA, sku: `ADJ-P-${run}`, name: 'Product', unitId: unitA })
      .returning({ id: schema.products.id });

    const res = await req('POST', '/inventory/adjustments', s, orgA, {
      warehouseId: warehouseA,
      reason: 'Cycle count',
      items: [{ productId: p!.id, quantityChange: 10, reason: 'found' }],
    });
    expect(res.status).toBe(200);
    const data = await json(res);
    expect(data.data!.documentNo).toMatch(/^DRAFT-/);
    expect(data.data!.status).toBe('draft');
  });

  it('manager can post a draft and it generates a document number and updates stock', async () => {
    const s = await userWithRole('mgr-post', 'manager');
    const [p] = await db
      .insert(schema.products)
      .values({ organizationId: orgA, sku: `ADJ-P2-${run}`, name: 'Product 2', unitId: unitA })
      .returning({ id: schema.products.id });

    const draftRes = await req('POST', '/inventory/adjustments', s, orgA, {
      warehouseId: warehouseA,
      reason: 'Adjustment',
      items: [{ productId: p!.id, quantityChange: 100, reason: 'initial' }],
    });
    expect(draftRes.status).toBe(200);
    const draft = await json(draftRes);
    const adjId = draft.data!.id as string;

    const poster = await userWithRole('mgr-post-2', 'manager');
    await req('POST', `/inventory/adjustments/${adjId}/submit`, s, orgA);
    await req('POST', `/inventory/adjustments/${adjId}/approve`, poster, orgA);
    const idempotencyKey = `adjustment-post-${crypto.randomUUID()}`;
    const postRes = await req('POST', `/inventory/adjustments/${adjId}/post`, poster, orgA, undefined, { idempotencyKey });
    const posted = await json(postRes);
    if (postRes.status !== 200) {
      console.error('Post error:', posted.error);
    }
    expect(postRes.status).toBe(200);
    
    expect(posted.data!.status).toBe('posted');
    expect(posted.data!.documentNo).toMatch(/^ADJ-\d{4}-\d{5}$/);
    const replay = await req('POST', `/inventory/adjustments/${adjId}/post`, poster, orgA, undefined, { idempotencyKey });
    expect(replay.status).toBe(200);
    expect((await json(replay)).data!.id).toBe(posted.data!.id);

    // Audit rows for the adjustment: draft created, then posted, both in the same request flow.
    const logs = await db
      .select({ action: schema.auditLogs.action })
      .from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.entityId, adjId), eq(schema.auditLogs.organizationId, orgA)));
    expect(logs.map((l) => l.action).sort()).toEqual([
      'ADJUSTMENT_APPROVED',
      'ADJUSTMENT_DRAFT_CREATED',
      'ADJUSTMENT_POSTED',
      'ADJUSTMENT_SUBMITTED',
    ]);

    // Verify balance
    const [bal] = await db
      .select()
      .from(schema.stockBalances)
      .where(and(eq(schema.stockBalances.warehouseId, warehouseA), eq(schema.stockBalances.productId, p!.id)));
    expect(bal?.quantity).toBe('100.000');
  });

  it('posting an adjustment that results in negative stock fails with 400 and rolls back', async () => {
    const s = await userWithRole('mgr-neg', 'manager');
    const [p] = await db
      .insert(schema.products)
      .values({ organizationId: orgA, sku: `ADJ-P3-${run}`, name: 'Product 3', unitId: unitA })
      .returning({ id: schema.products.id });

    const draftRes = await req('POST', '/inventory/adjustments', s, orgA, {
      warehouseId: warehouseA,
      reason: 'Bad Adj',
      items: [{ productId: p!.id, quantityChange: -50, reason: 'loss' }],
    });
    expect(draftRes.status).toBe(200);
    const draft = await json(draftRes);
    const adjId = draft.data!.id;

    const poster = await userWithRole('mgr-neg-2', 'manager');
    await req('POST', `/inventory/adjustments/${adjId}/submit`, s, orgA);
    await req('POST', `/inventory/adjustments/${adjId}/approve`, poster, orgA);
    const postRes = await req('POST', `/inventory/adjustments/${adjId}/post`, poster, orgA);
    expect(postRes.status).toBe(400);
    expect((await json(postRes)).error?.message).toMatch(/Insufficient stock/);

    // Verify no balance was created/updated
    const [bal] = await db
      .select()
      .from(schema.stockBalances)
      .where(and(eq(schema.stockBalances.warehouseId, warehouseA), eq(schema.stockBalances.productId, p!.id)));
    expect(bal).toBeUndefined();
  });

  it('sequential posting results in gapless numbers', async () => {
    const s = await userWithRole('mgr-seq', 'manager');
    const [p] = await db
      .insert(schema.products)
      .values({ organizationId: orgA, sku: `ADJ-P4-${run}`, name: 'Product 4', unitId: unitA })
      .returning({ id: schema.products.id });

    const drafts = [];
    for (let i = 0; i < 3; i++) {
      const res = await req('POST', '/inventory/adjustments', s, orgA, {
        warehouseId: warehouseA,
        reason: `Seq ${i}`,
        items: [{ productId: p!.id, quantityChange: 1, reason: 'test' }],
      });
      expect(res.status).toBe(200);
      const d = await json(res);
      drafts.push(d.data);
    }

    const seqPoster = await userWithRole('mgr-seq-2', 'manager');
    const postedNos: string[] = [];
    for (const d of drafts) {
      if (!d) continue;
      const adj = d as Record<string, unknown>;
      await req('POST', `/inventory/adjustments/${adj.id}/submit`, s, orgA);
      await req('POST', `/inventory/adjustments/${adj.id}/approve`, seqPoster, orgA);
      const res = await req('POST', `/inventory/adjustments/${adj.id}/post`, seqPoster, orgA);
      const posted = await json(res);
      if (res.status !== 200) {
        console.error('Post error for draft', adj.id, posted.error);
      }
      const postedData = posted.data as Record<string, unknown>;
      postedNos.push(postedData?.documentNo as string);
    }

    // Extract numeric part and check sequence
    const nums = postedNos.map(n => parseInt((n || '').split('-')[2] || '0'));
    for (let i = 1; i < nums.length; i++) {
      expect(nums[i]).toBe((nums[i-1] ?? 0) + 1);
    }
  });

  it('SEC-01/02: posting a draft of another org is 404 masking', async () => {
    const s = await userWithRole('mgr-cross', 'manager');
    await db
      .insert(schema.products)
      .values({ organizationId: orgB, sku: `ADJ-P-B-${run}`, name: 'Other', unitId: unitB })
      .returning({ id: schema.products.id });
    
  const [adjB] = await db
    .insert(schema.inventoryAdjustments)
    .values({
      organizationId: orgB,
      warehouseId: warehouseB,
      reason: 'Foreign',
      createdBy: crypto.randomUUID(),
      documentNo: 'DRAFT',
      status: 'draft',
    })
    .returning({ id: schema.inventoryAdjustments.id });

    const res = await req('POST', `/inventory/adjustments/${adjB!.id}/post`, s, orgA);
    expect(res.status).toBe(404);
  });

  it('auditor (no inventory.adjust.create) gets 403 Permission denied', async () => {
    const s = await userWithRole('auditor', 'auditor');
    const res = await req('POST', '/inventory/adjustments', s, orgA, {
      warehouseId: warehouseA,
      reason: 'no perms',
      items: [],
    });
    expect(res.status).toBe(403);
    const data = await json(res);
    expect(data.error?.message).toBe('Permission denied');
  });
});
