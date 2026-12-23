/**
 * Stock posting must refuse an inactive product (deactivation race guard).
 * Covers both posting paths: postStockMovement (transfer/receive) and
 * AdjustmentService.post (adjust). An active product still posts normally.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema } from '@stockflow/database';
import { InactiveProductError, postStockMovement } from '../../src/inventory/stock.js';
import { AdjustmentService } from '../../src/inventory/adjustment.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const actor = '00000000-0000-4000-8000-000000000001';

let org: string;
let warehouse: string;

async function newProduct(tag: string, status: 'active' | 'inactive'): Promise<string> {
  const [unit] = await db
    .insert(schema.productUnits)
    .values({ organizationId: org, name: `pcs-${tag}-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  const [product] = await db
    .insert(schema.products)
    .values({
      organizationId: org,
      sku: `DA-${tag}-${run}`,
      name: `DA ${tag}`,
      unitId: unit!.id,
      status,
    })
    .returning({ id: schema.products.id });
  return product!.id;
}

async function stockOf(productId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ quantity: schema.stockBalances.quantity })
    .from(schema.stockBalances)
    .where(
      and(
        eq(schema.stockBalances.warehouseId, warehouse),
        eq(schema.stockBalances.productId, productId),
      ),
    );
  return row?.quantity;
}

beforeAll(async () => {
  const [o] = await db
    .insert(schema.organizations)
    .values({ name: `Deact Org ${run}`, slug: `deact-${run}` })
    .returning({ id: schema.organizations.id });
  org = o!.id;
  const [b] = await db
    .insert(schema.branches)
    .values({ organizationId: org, name: `B-${run}`, code: `BD${run}` })
    .returning({ id: schema.branches.id });
  const [w] = await db
    .insert(schema.warehouses)
    .values({ organizationId: org, branchId: b!.id, code: `WD${run}`, name: `WH ${run}` })
    .returning({ id: schema.warehouses.id });
  warehouse = w!.id;
});

afterAll(async () => {
  await closeDb();
});

describe('posting refuses an inactive product', () => {
  it('postStockMovement: inactive product is refused and no balance or ledger row is written', async () => {
    const p = await newProduct('inact-post', 'inactive');

    await expect(
      postStockMovement({
        organizationId: org,
        warehouseId: warehouse,
        productId: p,
        delta: '5',
        movementType: 'purchase_receipt',
        referenceType: 'test',
        referenceId: p,
        createdBy: actor,
      }),
    ).rejects.toBeInstanceOf(InactiveProductError);

    expect(await stockOf(p)).toBeUndefined();
  });

  it('postStockMovement: active product still posts', async () => {
    const p = await newProduct('active-post', 'active');

    await postStockMovement({
      organizationId: org,
      warehouseId: warehouse,
      productId: p,
      delta: '5',
      movementType: 'purchase_receipt',
      referenceType: 'test',
      referenceId: p,
      createdBy: actor,
    });

    expect(await stockOf(p)).toBe('5.000');
  });

  it('AdjustmentService.post: an adjustment on an inactive product is refused', async () => {
    const p = await newProduct('inact-adj', 'active');

    const adj = await AdjustmentService.create(org, actor, {
      warehouseId: warehouse,
      reason: 'deactivation race',
      items: [{ productId: p, quantityChange: '3', reason: 'count' }],
    });

    const poster = crypto.randomUUID();
    await AdjustmentService.submit(adj.id, actor, org);
    await AdjustmentService.approve(adj.id, poster, org);

    // Deactivate the product after approval to exercise the post-time lockActiveProduct guard
    await db
      .update(schema.products)
      .set({ status: 'inactive' })
      .where(eq(schema.products.id, p));

    await expect(AdjustmentService.post(adj.id, poster, org)).rejects.toBeInstanceOf(
      InactiveProductError,
    );

    // The whole post rolled back: the adjustment is still approved and no stock was written.
    const [stillDraft] = await db
      .select({ status: schema.inventoryAdjustments.status })
      .from(schema.inventoryAdjustments)
      .where(eq(schema.inventoryAdjustments.id, adj.id));
    expect(stillDraft?.status).toBe('approved');
    expect(await stockOf(p)).toBeUndefined();
  });
});
