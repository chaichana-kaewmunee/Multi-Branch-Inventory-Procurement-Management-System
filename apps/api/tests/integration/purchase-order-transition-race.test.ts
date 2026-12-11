/**
 * Concurrency test for PO transitions (real PostgreSQL, no mocks).
 * Approve takes FOR UPDATE on the PO row first. A concurrent reject must wait for that lock;
 * after approve commits, reject sees status=approved and is refused with 409 INVALID_STATE_TRANSITION.
 * The database is checked after the run: status=approved and exactly one audit row (the approve).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema } from '@stockflow/database';
import { transitionPurchaseOrder } from '../../src/procurement/purchase-order-service.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const creator = '00000000-0000-4000-8000-000000000001';
const approver = '00000000-0000-4000-8000-000000000002';

let org: string;
let warehouse: string;
let product: string;

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

async function submittedPo(tag: string): Promise<string> {
  const [supplier] = await db
    .insert(schema.suppliers)
    .values({ organizationId: org, name: `PO race ${tag} ${run}` })
    .returning({ id: schema.suppliers.id });
  const [po] = await db
    .insert(schema.purchaseOrders)
    .values({
      organizationId: org,
      documentNo: `PO-TEST-${run}-${tag}`,
      supplierId: supplier!.id,
      warehouseId: warehouse,
      status: 'submitted',
      createdBy: creator,
    })
    .returning({ id: schema.purchaseOrders.id });
  await db
    .insert(schema.purchaseOrderItems)
    .values({ organizationId: org, purchaseOrderId: po!.id, productId: product, quantity: '1', unitCost: '1' });
  return po!.id;
}

async function poStatus(id: string): Promise<string | undefined> {
  const [row] = await db
    .select({ status: schema.purchaseOrders.status })
    .from(schema.purchaseOrders)
    .where(and(eq(schema.purchaseOrders.organizationId, org), eq(schema.purchaseOrders.id, id)));
  return row?.status;
}

async function auditActionsFor(id: string): Promise<string[]> {
  const rows = await db
    .select({ action: schema.auditLogs.action, entityId: schema.auditLogs.entityId })
    .from(schema.auditLogs)
    .where(
      and(
        eq(schema.auditLogs.organizationId, org),
        eq(schema.auditLogs.entityId, id),
        eq(schema.auditLogs.entityType, 'purchase_order'),
      ),
    );
  return rows.map((r) => r.action).sort();
}

beforeAll(async () => {
  const [o] = await db
    .insert(schema.organizations)
    .values({ name: `PO Race Org ${run}`, slug: `po-race-${run}` })
    .returning({ id: schema.organizations.id });
  org = o!.id;
  const [b] = await db
    .insert(schema.branches)
    .values({ organizationId: org, name: 'Main', code: `BR${run}` })
    .returning({ id: schema.branches.id });
  const [w] = await db
    .insert(schema.warehouses)
    .values({ organizationId: org, branchId: b!.id, code: `WR${run}`, name: 'PO Race WH' })
    .returning({ id: schema.warehouses.id });
  warehouse = w!.id;
  const [unit] = await db
    .insert(schema.productUnits)
    .values({ organizationId: org, name: `pcs-po-race-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  const [p] = await db
    .insert(schema.products)
    .values({ organizationId: org, sku: `PORACE-${run}`, name: 'PO race product', unitId: unit!.id })
    .returning({ id: schema.products.id });
  product = p!.id;
});

afterAll(async () => {
  await closeDb();
});

describe('purchase order transition race', () => {
  it('approve holds FOR UPDATE first, a concurrent reject waits and then gets 409 INVALID_STATE_TRANSITION', async () => {
    const poId = await submittedPo('A');

    const approveLocked = deferred(); // approve tx has the PO row locked
    const releaseApprove = deferred(); // test lets approve commit
    const approveRun = transitionPurchaseOrder(org, approver, poId, 'approve', {
      afterPoLock: async () => {
        approveLocked.resolve();
        await releaseApprove.promise;
      },
    });

    await approveLocked.promise;

    let rejectSettled = false;
    const rejectRun = transitionPurchaseOrder(org, approver, poId, 'reject', { reason: 'too late' }).then((r) => {
      rejectSettled = true;
      return r;
    });

    // Reject must be blocked on the row lock while approve is still open.
    await new Promise((r) => setTimeout(r, 300));
    expect(rejectSettled).toBe(false);

    releaseApprove.resolve();
    const approveResult = await approveRun;
    const rejectResult = await rejectRun;

    expect(approveResult.ok).toBe(true);
    expect(rejectResult).toMatchObject({ ok: false, error: { status: 409, code: 'INVALID_STATE_TRANSITION' } });

    expect(await poStatus(poId)).toBe('approved');
    expect(await auditActionsFor(poId)).toEqual(['PURCHASE_ORDER_APPROVED']);
  });

  it('cancel holds FOR UPDATE first, a concurrent submit waits and then gets 409 INVALID_STATE_TRANSITION', async () => {
    // Both cancel and submit are legal from draft, so the lock decides which one wins.
    const poId = await submittedPo('B');
    await db
      .update(schema.purchaseOrders)
      .set({ status: 'draft' })
      .where(and(eq(schema.purchaseOrders.organizationId, org), eq(schema.purchaseOrders.id, poId)));

    const cancelLocked = deferred();
    const releaseCancel = deferred();
    const cancelRun = transitionPurchaseOrder(org, approver, poId, 'cancel', {
      afterPoLock: async () => {
        cancelLocked.resolve();
        await releaseCancel.promise;
      },
    });

    await cancelLocked.promise;

    let submitSettled = false;
    const submitRun = transitionPurchaseOrder(org, creator, poId, 'submit').then((r) => {
      submitSettled = true;
      return r;
    });

    await new Promise((r) => setTimeout(r, 300));
    expect(submitSettled).toBe(false);

    releaseCancel.resolve();
    const cancelResult = await cancelRun;
    const submitResult = await submitRun;

    expect(cancelResult.ok).toBe(true);
    expect(submitResult).toMatchObject({ ok: false, error: { status: 409, code: 'INVALID_STATE_TRANSITION' } });

    expect(await poStatus(poId)).toBe('cancelled');
    expect(await auditActionsFor(poId)).toEqual(['PURCHASE_ORDER_CANCELLED']);
  });
});
