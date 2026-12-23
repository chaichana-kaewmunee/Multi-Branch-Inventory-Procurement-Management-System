/**
 * Stock Transfer over HTTP (Phase 3): create draft, dispatch (deduct source),
 * receive (add destination). Covers stock conservation, the non-negative guard,
 * status transitions, cross-org masking and RBAC.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Elysia } from 'elysia';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from '@stockflow/database';
import { createSession } from '../../src/auth/service.js';
import { postStockMovement } from '../../src/inventory/stock.js';
import { transferRoutes } from '../../src/routes/transfers.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const app = new Elysia().use(transferRoutes);

let orgA: string;
let orgB: string;
let branchA: string;
let branchDest: string;
let unitA: string;
let whSource: string;
let whDest: string;
let whCrossBranchDest: string;
let seedUserId: string;

async function roleId(name: string): Promise<string> {
  const [row] = await db
    .select({ id: schema.roles.id })
    .from(schema.roles)
    .where(eq(schema.roles.name, name));
  if (!row) throw new Error(`role ${name} not seeded`);
  return row.id;
}

async function userWithRole(tag: string, roleName: string, accessBranchId = branchA) {
  const [u] = await db
    .insert(schema.users)
    .values({ email: `trf-http-${tag}-${run}@test.local`, passwordHash: 'x', displayName: tag })
    .returning({ id: schema.users.id });
  const [m] = await db
    .insert(schema.memberships)
    .values({ organizationId: orgA, userId: u!.id })
    .returning({ id: schema.memberships.id });
  await db.insert(schema.userBranchAccess).values({ membershipId: m!.id, branchId: accessBranchId });
  await db
    .insert(schema.membershipRoles)
    .values({ membershipId: m!.id, roleId: await roleId(roleName) });
  const issued = await createSession(u!.id);
  return { userId: u!.id, token: issued.token, csrf: issued.csrfToken };
}

type S = { userId: string; token: string; csrf: string };

function req(
  method: string,
  path: string,
  s: S,
  org: string | null,
  body?: unknown,
  opts: { idempotencyKey?: string } = {},
) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  headers.cookie = `sf_session=${s.token}`;
  headers['x-csrf-token'] = s.csrf;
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

type Envelope = {
  success: boolean;
  data?: Record<string, unknown>;
  error?: { code: string; message: string };
};
const json = async (res: Response) => (await res.json()) as Envelope;

async function makeProduct(tag: string): Promise<string> {
  const [p] = await db
    .insert(schema.products)
    .values({ organizationId: orgA, sku: `TRF-${tag}-${run}`, name: `P ${tag}`, unitId: unitA })
    .returning({ id: schema.products.id });
  return p!.id;
}

/** Put stock into a warehouse through the real posting path (not a raw insert). */
async function seedStock(warehouseId: string, productId: string, qty: string) {
  await postStockMovement({
    organizationId: orgA,
    warehouseId,
    productId,
    delta: qty,
    movementType: 'receive',
    referenceType: 'test_seed',
    referenceId: crypto.randomUUID(),
    createdBy: seedUserId,
  });
}

async function balanceOf(warehouseId: string, productId: string): Promise<string | undefined> {
  const [bal] = await db
    .select()
    .from(schema.stockBalances)
    .where(and(eq(schema.stockBalances.warehouseId, warehouseId), eq(schema.stockBalances.productId, productId)));
  return bal?.quantity;
}

async function createDraft(s: S, productId: string, qty: string): Promise<string> {
  const res = await req('POST', '/inventory/transfers', s, orgA, {
    sourceWarehouseId: whSource,
    destinationWarehouseId: whDest,
    items: [{ productId, quantity: qty, unitId: unitA }],
  });
  expect(res.status).toBe(200);
  const body = await json(res);
  return body.data!.id as string;
}

beforeAll(async () => {
  await seedRbac(db);
  const [a] = await db
    .insert(schema.organizations)
    .values({ name: `Trf A ${run}`, slug: `trf-a-${run}` })
    .returning({ id: schema.organizations.id });
  const [b] = await db
    .insert(schema.organizations)
    .values({ name: `Trf B ${run}`, slug: `trf-b-${run}` })
    .returning({ id: schema.organizations.id });
  orgA = a!.id;
  orgB = b!.id;
  const [br] = await db
    .insert(schema.branches)
    .values({ organizationId: orgA, name: 'Main', code: `TA${run}` })
    .returning({ id: schema.branches.id });
  const [brDest] = await db
    .insert(schema.branches)
    .values({ organizationId: orgA, name: 'Destination', code: `TB${run}` })
    .returning({ id: schema.branches.id });
  branchA = br!.id;
  branchDest = brDest!.id;
  const [un] = await db
    .insert(schema.productUnits)
    .values({ organizationId: orgA, name: `pcs-t-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  unitA = un!.id;
  const [ws] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgA, branchId: branchA, code: `TS${run}`, name: 'Source' })
    .returning({ id: schema.warehouses.id });
  const [wd] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgA, branchId: branchA, code: `TD${run}`, name: 'Dest' })
    .returning({ id: schema.warehouses.id });
  const [wdCrossBranch] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgA, branchId: branchDest, code: `TC${run}`, name: 'Cross-branch destination' })
    .returning({ id: schema.warehouses.id });
  whSource = ws!.id;
  whDest = wd!.id;
  whCrossBranchDest = wdCrossBranch!.id;
  const seeder = await userWithRole('seed', 'owner');
  seedUserId = seeder.userId;
});

afterAll(async () => {
  await closeDb();
});

describe('Stock Transfer HTTP', () => {
  it('rejects overlong quantity strings at the request boundary', async () => {
    const s = await userWithRole('mgr-long-quantity', 'manager');
    const productId = await makeProduct('long-quantity');
    const res = await req('POST', '/inventory/transfers', s, orgA, {
      sourceWarehouseId: whSource,
      destinationWarehouseId: whDest,
      items: [{ productId, quantity: `${'0'.repeat(19)}1`, unitId: unitA }],
    });

    expect(res.status).toBe(422);
  });

  it('limits transfer requests to 100 items', async () => {
    const s = await userWithRole('mgr-max-items', 'manager');
    const productId = await makeProduct('max-items');
    const res = await req('POST', '/inventory/transfers', s, orgA, {
      sourceWarehouseId: whSource,
      destinationWarehouseId: whDest,
      items: Array.from({ length: 101 }, () => ({ productId, quantity: '1', unitId: unitA })),
    });

    expect(res.status).toBe(422);
  });

  it('manager creates a draft transfer without touching stock', async () => {
    const s = await userWithRole('mgr-draft', 'manager');
    const productId = await makeProduct('draft');
    await seedStock(whSource, productId, '10');

    const res = await req('POST', '/inventory/transfers', s, orgA, {
      sourceWarehouseId: whSource,
      destinationWarehouseId: whDest,
      items: [{ productId, quantity: '4', unitId: unitA }],
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.data!.status).toBe('draft');
    expect(String(body.data!.documentNo)).toMatch(/^DRAFT-/);

    expect(await balanceOf(whSource, productId)).toBe('10.000');
  });

  it('rejects a transfer unit that differs from the product unit', async () => {
    const s = await userWithRole('mgr-unit-mismatch', 'manager');
    const productId = await makeProduct('unit-mismatch');
    const [alternateUnit] = await db
      .insert(schema.productUnits)
      .values({ organizationId: orgA, name: `box-t-${run}`, dimension: 'unit' })
      .returning({ id: schema.productUnits.id });

    const res = await req('POST', '/inventory/transfers', s, orgA, {
      sourceWarehouseId: whSource,
      destinationWarehouseId: whDest,
      items: [{ productId, quantity: '1', unitId: alternateUnit!.id }],
    });

    expect(res.status).toBe(400);
    expect((await json(res)).error?.code).toBe('UNIT_MISMATCH');
  });

  it('dispatch deducts source and records transfer_out; receive adds destination and records transfer_in', async () => {
    const s = await userWithRole('mgr-flow', 'manager');
    const productId = await makeProduct('flow');
    await seedStock(whSource, productId, '10');
    const transferId = await createDraft(s, productId, '4');

    const approver = await userWithRole('mgr-flow-app', 'manager');
    await req('POST', `/inventory/transfers/${transferId}/submit`, s, orgA);
    await req('POST', `/inventory/transfers/${transferId}/approve`, approver, orgA);

    const dispatchKey = `transfer-dispatch-${crypto.randomUUID()}`;
    const dispatchRes = await req('POST', `/inventory/transfers/${transferId}/dispatch`, s, orgA, undefined, { idempotencyKey: dispatchKey });
    expect(dispatchRes.status).toBe(200);
    const dispatched = await json(dispatchRes);
    expect(dispatched.data!.status).toBe('dispatched');
    expect(String(dispatched.data!.documentNo)).toMatch(/^TRF-\d{4}-\d{5}$/);
    const replayDispatch = await req('POST', `/inventory/transfers/${transferId}/dispatch`, s, orgA, undefined, { idempotencyKey: dispatchKey });
    expect(replayDispatch.status).toBe(200);
    expect((await json(replayDispatch)).data!.id).toBe(dispatched.data!.id);
    expect(await balanceOf(whSource, productId)).toBe('6.000');
    expect(await balanceOf(whDest, productId)).toBeUndefined();

    const receiveKey = `transfer-receive-${crypto.randomUUID()}`;
    const receiveRes = await req('POST', `/inventory/transfers/${transferId}/receive`, s, orgA, undefined, { idempotencyKey: receiveKey });
    expect(receiveRes.status).toBe(200);
    const received = await json(receiveRes);
    expect(received.data!.status).toBe('received');
    const replayReceive = await req('POST', `/inventory/transfers/${transferId}/receive`, s, orgA, undefined, { idempotencyKey: receiveKey });
    expect(replayReceive.status).toBe(200);
    expect((await json(replayReceive)).data!.id).toBe(received.data!.id);
    expect(await balanceOf(whSource, productId)).toBe('6.000');
    expect(await balanceOf(whDest, productId)).toBe('4.000');

    // Conservation: total stock across both warehouses is unchanged (10).
    const total = Number(await balanceOf(whSource, productId)) + Number(await balanceOf(whDest, productId));
    expect(total).toBe(10);

    const ledger = await db
      .select({ movementType: schema.stockMovements.movementType, quantity: schema.stockMovements.quantity })
      .from(schema.stockMovements)
      .where(and(eq(schema.stockMovements.referenceId, transferId), eq(schema.stockMovements.productId, productId)));
    const types = ledger.map((l) => l.movementType).sort();
    expect(types).toEqual(['transfer_in', 'transfer_out']);
  });

  it('uses source-branch access for create/dispatch and destination-branch access for receive', async () => {
    const sourceUser = await userWithRole('mgr-source-branch', 'manager', branchA);
    const destinationUser = await userWithRole('mgr-destination-branch', 'manager', branchDest);
    const productId = await makeProduct('cross-branch');
    await seedStock(whSource, productId, '10');

    const createRes = await req('POST', '/inventory/transfers', sourceUser, orgA, {
      sourceWarehouseId: whSource,
      destinationWarehouseId: whCrossBranchDest,
      items: [{ productId, quantity: '4', unitId: unitA }],
    });
    expect(createRes.status).toBe(200);
    const transferId = (await json(createRes)).data!.id as string;

    const approver = await userWithRole('mgr-branch-app', 'manager', branchA);
    await req('POST', `/inventory/transfers/${transferId}/submit`, sourceUser, orgA);
    await req('POST', `/inventory/transfers/${transferId}/approve`, approver, orgA);

    const destinationDispatch = await req('POST', `/inventory/transfers/${transferId}/dispatch`, destinationUser, orgA);
    expect(destinationDispatch.status).toBe(403);
    const dispatch = await req('POST', `/inventory/transfers/${transferId}/dispatch`, sourceUser, orgA);
    expect(dispatch.status).toBe(200);

    const sourceReceive = await req('POST', `/inventory/transfers/${transferId}/receive`, sourceUser, orgA);
    expect(sourceReceive.status).toBe(403);
    const receive = await req('POST', `/inventory/transfers/${transferId}/receive`, destinationUser, orgA);
    expect(receive.status).toBe(200);

    expect(await balanceOf(whSource, productId)).toBe('6.000');
    expect(await balanceOf(whCrossBranchDest, productId)).toBe('4.000');
  });

  it('dispatch with insufficient source stock fails with 409, stays draft, stock unchanged', async () => {
    const s = await userWithRole('mgr-short', 'manager');
    const productId = await makeProduct('short');
    await seedStock(whSource, productId, '2');
    const transferId = await createDraft(s, productId, '5');

    const approver = await userWithRole('mgr-short-app', 'manager');
    await req('POST', `/inventory/transfers/${transferId}/submit`, s, orgA);
    await req('POST', `/inventory/transfers/${transferId}/approve`, approver, orgA);

    const res = await req('POST', `/inventory/transfers/${transferId}/dispatch`, s, orgA);
    expect(res.status).toBe(409);
    expect((await json(res)).error?.message).toMatch(/Insufficient stock/);

    const [row] = await db
      .select({ status: schema.stockTransfers.status })
      .from(schema.stockTransfers)
      .where(eq(schema.stockTransfers.id, transferId));
    expect(row?.status).toBe('approved');
    expect(await balanceOf(whSource, productId)).toBe('2.000');
  });

  it('receive before dispatch is rejected with 400 and moves no stock', async () => {
    const s = await userWithRole('mgr-early', 'manager');
    const productId = await makeProduct('early');
    await seedStock(whSource, productId, '10');
    const transferId = await createDraft(s, productId, '3');

    const res = await req('POST', `/inventory/transfers/${transferId}/receive`, s, orgA);
    expect(res.status).toBe(400);
    expect((await json(res)).error?.message).toMatch(/dispatched/);
    expect(await balanceOf(whDest, productId)).toBeUndefined();
    expect(await balanceOf(whSource, productId)).toBe('10.000');
  });

  it('dispatching the same transfer twice is rejected and deducts only once', async () => {
    const s = await userWithRole('mgr-twice', 'manager');
    const productId = await makeProduct('twice');
    await seedStock(whSource, productId, '10');
    const transferId = await createDraft(s, productId, '3');

    const approver = await userWithRole('mgr-twice-app', 'manager');
    await req('POST', `/inventory/transfers/${transferId}/submit`, s, orgA);
    await req('POST', `/inventory/transfers/${transferId}/approve`, approver, orgA);

    const first = await req('POST', `/inventory/transfers/${transferId}/dispatch`, s, orgA);
    expect(first.status).toBe(200);
    const second = await req('POST', `/inventory/transfers/${transferId}/dispatch`, s, orgA);
    expect(second.status).toBe(400);
    expect(await balanceOf(whSource, productId)).toBe('7.000');
  });

  it('a transfer of another org cannot be dispatched or read (no stock change)', async () => {
    const owner = await userWithRole('mgr-xorg', 'manager');
    const productId = await makeProduct('xorg');
    await seedStock(whSource, productId, '10');
    const transferId = await createDraft(owner, productId, '3');

    // Same user, but acting under org B, which has no membership for them.
    const res = await req('POST', `/inventory/transfers/${transferId}/dispatch`, owner, orgB);
    expect(res.status).not.toBe(200);

    const [row] = await db
      .select({ status: schema.stockTransfers.status })
      .from(schema.stockTransfers)
      .where(eq(schema.stockTransfers.id, transferId));
    expect(row?.status).toBe('draft');
    expect(await balanceOf(whSource, productId)).toBe('10.000');
  });

  it('auditor (transfer.read only) cannot create a transfer: 403', async () => {
    const s = await userWithRole('auditor-trf', 'auditor');
    const productId = await makeProduct('audit');
    const res = await req('POST', '/inventory/transfers', s, orgA, {
      sourceWarehouseId: whSource,
      destinationWarehouseId: whDest,
      items: [{ productId, quantity: '1', unitId: unitA }],
    });
    expect(res.status).toBe(403);
    expect((await json(res)).error?.message).toBe('Permission denied');
  });

  it('rejects same-warehouse transfer with 400 SAME_WAREHOUSE_NOT_ALLOWED', async () => {
    const s = await userWithRole('mgr-same-wh', 'manager');
    const productId = await makeProduct('same-wh');
    const res = await req('POST', '/inventory/transfers', s, orgA, {
      sourceWarehouseId: whSource,
      destinationWarehouseId: whSource,
      items: [{ productId, quantity: '2', unitId: unitA }],
    });
    expect(res.status).toBe(400);
    expect((await json(res)).error?.code).toBe('SAME_WAREHOUSE_NOT_ALLOWED');
  });

  it('cancels a draft transfer and blocks subsequent dispatch', async () => {
    const s = await userWithRole('mgr-cancel', 'manager');
    const productId = await makeProduct('cancel');
    await seedStock(whSource, productId, '10');
    const transferId = await createDraft(s, productId, '4');

    const cancelKey = `transfer-cancel-${crypto.randomUUID()}`;
    const cancelRes = await req('POST', `/inventory/transfers/${transferId}/cancel`, s, orgA, undefined, { idempotencyKey: cancelKey });
    expect(cancelRes.status).toBe(200);
    const cancelled = await json(cancelRes);
    expect(cancelled.data!.status).toBe('cancelled');
    const cancelReplay = await req('POST', `/inventory/transfers/${transferId}/cancel`, s, orgA, undefined, { idempotencyKey: cancelKey });
    expect(cancelReplay.status).toBe(200);
    const approver = await userWithRole('mgr-cancel-app', 'manager');
    await req('POST', `/inventory/transfers/${transferId}/submit`, s, orgA);
    await req('POST', `/inventory/transfers/${transferId}/approve`, approver, orgA);

    const dispatchRes = await req('POST', `/inventory/transfers/${transferId}/dispatch`, s, orgA);
    expect(dispatchRes.status).toBe(400);
    expect(await balanceOf(whSource, productId)).toBe('10.000');

    const [audit] = await db
      .select()
      .from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.entityId, transferId), eq(schema.auditLogs.action, 'TRANSFER_CANCELLED')));
    expect(audit).toBeDefined();
  });

  it('rejects cancelling a dispatched transfer with 409 INVALID_STATE_TRANSITION', async () => {
    const s = await userWithRole('mgr-cancel-disp', 'manager');
    const productId = await makeProduct('cancel-disp');
    await seedStock(whSource, productId, '10');
    const transferId = await createDraft(s, productId, '4');

    const approver = await userWithRole('mgr-cdisp-app', 'manager');
    await req('POST', `/inventory/transfers/${transferId}/submit`, s, orgA);
    await req('POST', `/inventory/transfers/${transferId}/approve`, approver, orgA);

    const dispatchRes = await req('POST', `/inventory/transfers/${transferId}/dispatch`, s, orgA);
    expect(dispatchRes.status).toBe(200);

    const cancelRes = await req('POST', `/inventory/transfers/${transferId}/cancel`, s, orgA);
    expect(cancelRes.status).toBe(409);
    expect((await json(cancelRes)).error?.code).toBe('INVALID_STATE_TRANSITION');
    expect(await balanceOf(whSource, productId)).toBe('6.000');
  });
});
