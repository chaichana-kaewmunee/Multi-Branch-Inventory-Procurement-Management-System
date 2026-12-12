/**
 * Stock posting (Phase 3). Every quantity change goes through postStockMovement:
 * - the balance row is created on first use (C-07: unique index resolves the race);
 * - the update only succeeds when the result stays >= 0 (ODR-05, R-02, C-01);
 * - the ledger row is appended in the same transaction (ODR-06, C-02 reconciliation).
 *
 * Pass the caller's transaction as `tx` to make the posting part of a larger
 * atomic unit (e.g. a transfer dispatch). Without `tx` it opens its own.
 */
import { and, eq, sql } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';

export class InsufficientStockError extends Error {
  constructor() {
    super('Insufficient stock');
    this.name = 'InsufficientStockError';
  }
}

/** Up to 3 decimal places, matching NUMERIC(18,3) (ODR-04). */
const DECIMAL = /^-?\d+(\.\d{1,3})?$/;

export type StockPosting = {
  organizationId: string;
  warehouseId: string;
  productId: string;
  /** Signed change as a decimal string, e.g. "5" or "-2.5". Zero is rejected. */
  delta: string;
  movementType: string;
  referenceType: string;
  referenceId: string;
  createdBy: string;
};

type Db = ReturnType<typeof getDb>;
export type StockTx = Parameters<Parameters<Db['transaction']>[0]>[0];

export async function postStockMovement(
  p: StockPosting,
  tx?: StockTx,
): Promise<{ quantity: string }> {
  if (!DECIMAL.test(p.delta) || Number(p.delta) === 0) {
    throw new Error('delta must be a non-zero decimal with up to 3 places');
  }
  if (tx) return applyPosting(tx, p);
  return getDb().transaction((own) => applyPosting(own, p));
}

/**
 * Locks the product row and refuses to post stock to a product that is inactive.
 * The FOR UPDATE lock makes a concurrent deactivation (which takes the same row lock)
 * wait for this posting, so a posting can never land after a deactivation committed.
 */
export async function lockActiveProduct(tx: StockTx, organizationId: string, productId: string): Promise<void> {
  const [product] = await tx
    .select({ status: schema.products.status })
    .from(schema.products)
    .where(and(eq(schema.products.id, productId), eq(schema.products.organizationId, organizationId)))
    .limit(1)
    .for('update');
  if (!product) throw new Error('Product not found');
  if (product.status !== 'active') throw new InactiveProductError();
}

export class InactiveProductError extends Error {
  constructor() {
    super('Product is inactive');
    this.name = 'InactiveProductError';
  }
}

export class InactiveWarehouseError extends Error {
  constructor() {
    super('Warehouse is inactive');
    this.name = 'InactiveWarehouseError';
  }
}

export async function lockActiveWarehouse(tx: StockTx, organizationId: string, warehouseId: string): Promise<void> {
  const [wh] = await tx
    .select({ isActive: schema.warehouses.isActive })
    .from(schema.warehouses)
    .where(and(eq(schema.warehouses.id, warehouseId), eq(schema.warehouses.organizationId, organizationId)))
    .limit(1)
    .for('update');
  if (!wh) throw new Error('Warehouse not found');
  if (!wh.isActive) throw new InactiveWarehouseError();
}

async function applyPosting(tx: StockTx, p: StockPosting): Promise<{ quantity: string }> {
  await lockActiveProduct(tx, p.organizationId, p.productId);
  await lockActiveWarehouse(tx, p.organizationId, p.warehouseId);

  await tx
    .insert(schema.stockBalances)
    .values({
      organizationId: p.organizationId,
      warehouseId: p.warehouseId,
      productId: p.productId,
    })
    .onConflictDoNothing({
      target: [schema.stockBalances.warehouseId, schema.stockBalances.productId],
    });

  const [updated] = await tx
    .update(schema.stockBalances)
    .set({
      quantity: sql`${schema.stockBalances.quantity} + ${p.delta}::numeric`,
      version: sql`${schema.stockBalances.version} + 1`,
    })
    .where(
      and(
        eq(schema.stockBalances.warehouseId, p.warehouseId),
        eq(schema.stockBalances.productId, p.productId),
        sql`${schema.stockBalances.quantity} + ${p.delta}::numeric >= 0`,
      ),
    )
    .returning({ quantity: schema.stockBalances.quantity });
  if (!updated) throw new InsufficientStockError();

  await tx.insert(schema.stockMovements).values({
    organizationId: p.organizationId,
    warehouseId: p.warehouseId,
    productId: p.productId,
    movementType: p.movementType,
    quantity: p.delta,
    referenceType: p.referenceType,
    referenceId: p.referenceId,
    createdBy: p.createdBy,
  });

  return { quantity: updated.quantity };
}
