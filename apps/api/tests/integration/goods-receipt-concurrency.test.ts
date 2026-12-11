import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from '@stockflow/database';
import { createPurchaseOrder, transitionPurchaseOrder } from '../../src/procurement/purchase-order-service.js';
import { createGoodsReceipt, postGoodsReceipt } from '../../src/procurement/goods-receipt-service.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

let orgId: string;
let warehouseId: string;
let productId: string;
let supplierId: string;
let creatorId: string;
let approverId: string;

beforeAll(async () => {
  await seedRbac(db);
  const [org] = await db
    .insert(schema.organizations)
    .values({ name: `GR Race ${run}`, slug: `gr-race-${run}` })
    .returning({ id: schema.organizations.id });
  orgId = org!.id;

  const [br] = await db
    .insert(schema.branches)
    .values({ organizationId: orgId, name: 'Main', code: `GRR${run}` })
    .returning({ id: schema.branches.id });

  const [wh] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgId, branchId: br!.id, code: `WHR${run}`, name: 'WH Race' })
    .returning({ id: schema.warehouses.id });
  warehouseId = wh!.id;

  const [u] = await db
    .insert(schema.productUnits)
    .values({ organizationId: orgId, name: `pcs-r-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });

  const [prod] = await db
    .insert(schema.products)
    .values({ organizationId: orgId, sku: `SKUR-${run}`, name: 'Prod Race', unitId: u!.id })
    .returning({ id: schema.products.id });
  productId = prod!.id;

  const [sup] = await db
    .insert(schema.suppliers)
    .values({ organizationId: orgId, name: `Sup Race ${run}`, isActive: true })
    .returning({ id: schema.suppliers.id });
  supplierId = sup!.id;

  const [u1] = await db
    .insert(schema.users)
    .values({ email: `gr-c1-${run}@test.local`, passwordHash: 'x', displayName: 'Creator' })
    .returning({ id: schema.users.id });
  creatorId = u1!.id;

  const [u2] = await db
    .insert(schema.users)
    .values({ email: `gr-c2-${run}@test.local`, passwordHash: 'x', displayName: 'Approver' })
    .returning({ id: schema.users.id });
  approverId = u2!.id;
});

afterAll(async () => {
  await closeDb();
});

async function createApprovedPo(orderedQuantity: number) {
  const poRes = await createPurchaseOrder(orgId, creatorId, {
    supplierId,
    warehouseId,
    expectedDate: '2030-01-20',
    items: [{ productId, orderedQuantity, unitCost: 10 }],
  });
  if (!poRes.ok) throw new Error(`PO create failed: ${poRes.error.message}`);
  const poId = poRes.value.id;

  const subRes = await transitionPurchaseOrder(orgId, creatorId, poId, 'submit');
  if (!subRes.ok) throw new Error(`PO submit failed: ${subRes.error.message}`);

  const appRes = await transitionPurchaseOrder(orgId, approverId, poId, 'approve');
  if (!appRes.ok) throw new Error(`PO approve failed: ${appRes.error.message}`);

  const [poi] = await db
    .select()
    .from(schema.purchaseOrderItems)
    .where(eq(schema.purchaseOrderItems.purchaseOrderId, poId));
  if (!poi) throw new Error('PO item missing');
  return { poId, poItemId: poi.id };
}

describe('Goods Receipt concurrency (C-03, C-05)', () => {
  it('C-03: concurrent GRN post retries with the same Idempotency-Key produce exactly one ledger effect', async () => {
    const { poId, poItemId } = await createApprovedPo(100);

    const grnRes = await createGoodsReceipt(orgId, creatorId, {
      poId,
      warehouseId,
      receivedDate: '2025-01-18',
      items: [{ poItemId, receivedQuantity: '25', damagedQuantity: '0' }],
    });
    if (!grnRes.ok) throw new Error(`GRN create failed: ${grnRes.error.message}`);
    const grnId = grnRes.value.grn.id;

    const balBefore = await db.query.stockBalances.findFirst({
      where: and(eq(schema.stockBalances.productId, productId), eq(schema.stockBalances.warehouseId, warehouseId)),
    });
    const qtyBefore = Number(balBefore?.quantity ?? '0');

    const key = `c03-${crypto.randomUUID()}`;
    const results = await Promise.all([
      postGoodsReceipt(orgId, approverId, grnId, key),
      postGoodsReceipt(orgId, approverId, grnId, key),
      postGoodsReceipt(orgId, approverId, grnId, key),
      postGoodsReceipt(orgId, approverId, grnId, key),
    ]);

    expect(results.every((r) => r.ok)).toBe(true);

    const movements = await db
      .select()
      .from(schema.stockMovements)
      .where(and(eq(schema.stockMovements.referenceType, 'goods_receipt'), eq(schema.stockMovements.referenceId, grnId)));
    expect(movements).toHaveLength(1);
    expect(Number(movements[0]!.quantity)).toBe(25);

    const balAfter = await db.query.stockBalances.findFirst({
      where: and(eq(schema.stockBalances.productId, productId), eq(schema.stockBalances.warehouseId, warehouseId)),
    });
    expect(Number(balAfter?.quantity ?? '0')).toBe(qtyBefore + 25);
  });

  it('C-05: two concurrent GRN posts for the same PO line at the edge of over-receive allow one and reject the other', async () => {
    const { poId, poItemId } = await createApprovedPo(100);

    const grn1 = await createGoodsReceipt(orgId, creatorId, {
      poId,
      warehouseId,
      receivedDate: '2025-01-18',
      items: [{ poItemId, receivedQuantity: '60', damagedQuantity: '0' }],
    });
    const grn2 = await createGoodsReceipt(orgId, creatorId, {
      poId,
      warehouseId,
      receivedDate: '2025-01-18',
      items: [{ poItemId, receivedQuantity: '60', damagedQuantity: '0' }],
    });
    if (!grn1.ok || !grn2.ok) throw new Error('GRN create failed');

    const [r1, r2] = await Promise.all([
      postGoodsReceipt(orgId, approverId, grn1.value.grn.id, `c05-1-${crypto.randomUUID()}`),
      postGoodsReceipt(orgId, approverId, grn2.value.grn.id, `c05-2-${crypto.randomUUID()}`),
    ]);

    const okCount = [r1, r2].filter((r) => r.ok).length;
    const rejected = [r1, r2].filter((r) => !r.ok);

    expect(okCount).toBe(1);
    expect(rejected).toHaveLength(1);
    if (!rejected[0]!.ok) {
      expect(rejected[0]!.error.code).toBe('OVER_RECEIVE_REJECTED');
    }

    const [poi] = await db
      .select()
      .from(schema.purchaseOrderItems)
      .where(eq(schema.purchaseOrderItems.id, poItemId));
    expect(Number(poi!.receivedQuantity)).toBe(60);
  });
});
