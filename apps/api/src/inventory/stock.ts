/**
 * Stock posting (Phase 3). Every quantity change goes through the stock posting helpers:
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
const COST_DECIMAL = /^\d+(\.\d{1,6})?$/;

export type StockPosting = {
  organizationId: string;
  warehouseId: string;
  productId: string;
  /** Signed change as a decimal string, e.g. "5" or "-2.5". Zero is rejected. */
  delta: string;
  /** Receipt or transfer-in cost; other postings inherit the current WAC. */
  unitCost?: string;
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
  validateStockPosting(p);
  const [result] = tx
    ? await postStockMovements([p], tx)
    : await getDb().transaction((own) => postStockMovements([p], own));
  if (!result) throw new Error('Stock movement did not produce a result');
  return { quantity: result.quantity };
}

/** Acquires every product lock before warehouse locks, then posts the batch. */
export async function postStockMovements(
  postings: readonly StockPosting[],
  tx: StockTx,
  options: { additionalWarehouseIds?: readonly string[] } = {},
): Promise<Array<{ quantity: string; unitCost: string }>> {
  if (postings.length === 0) return [];

  const organizationId = postings[0]!.organizationId;
  for (const posting of postings) {
    if (posting.organizationId !== organizationId) {
      throw new Error('Stock movement batch must belong to one organization');
    }
    validateStockPosting(posting);
  }

  const productIds = [...new Set(postings.map((posting) => posting.productId))].sort();
  const productCosts = new Map<string, string>();
  for (const productId of productIds) {
    productCosts.set(productId, await lockActiveProduct(tx, organizationId, productId));
  }

  const warehouseIds = [...new Set([
    ...postings.map((posting) => posting.warehouseId),
    ...(options.additionalWarehouseIds ?? []),
  ])].sort();
  for (const warehouseId of warehouseIds) {
    await lockActiveWarehouse(tx, organizationId, warehouseId);
  }

  const results: Array<{ quantity: string; unitCost: string }> = [];
  for (const posting of postings) {
    const productCost = productCosts.get(posting.productId);
    if (productCost === undefined) throw new Error('Stock posting product cost was not locked');
    results.push(await applyPosting(tx, posting, productCost));
  }
  return results;
}

function validateStockPosting(posting: StockPosting): void {
  if (!DECIMAL.test(posting.delta) || Number(posting.delta) === 0) {
    throw new Error('delta must be a non-zero decimal with up to 3 places');
  }
  if (posting.unitCost !== undefined && !COST_DECIMAL.test(posting.unitCost)) {
    throw new Error('unitCost must be a non-negative decimal with up to 6 places');
  }
}

/**
 * Locks the product row and refuses to post stock to a product that is inactive.
 * The FOR UPDATE lock makes a concurrent deactivation (which takes the same row lock)
 * wait for this posting, so a posting can never land after a deactivation committed.
 */
export async function lockActiveProduct(tx: StockTx, organizationId: string, productId: string): Promise<string> {
  const [product] = await tx
    .select({ status: schema.products.status, unitCost: schema.products.unitCost })
    .from(schema.products)
    .where(and(eq(schema.products.id, productId), eq(schema.products.organizationId, organizationId)))
    .limit(1)
    .for('update');
  if (!product) throw new Error('Product not found');
  if (product.status !== 'active') throw new InactiveProductError();
  return product.unitCost;
}

export class InactiveProductError extends Error {
  constructor() {
    super('Product is inactive');
    this.name = 'InactiveProductError';
  }
}

export class InactiveWarehouseError extends Error {
  constructor(public readonly warehouseId: string) {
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
  if (!wh.isActive) throw new InactiveWarehouseError(warehouseId);
}

async function applyPosting(
  tx: StockTx,
  p: StockPosting,
  productUnitCost: string,
): Promise<{ quantity: string; unitCost: string }> {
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

  const [balance] = await tx
    .select({
      quantity: schema.stockBalances.quantity,
      unitCost: schema.stockBalances.unitCost,
    })
    .from(schema.stockBalances)
    .where(and(
      eq(schema.stockBalances.warehouseId, p.warehouseId),
      eq(schema.stockBalances.productId, p.productId),
    ))
    .for('update');
  if (!balance) throw new Error('Stock balance could not be loaded');

  const isReceipt = !p.delta.startsWith('-');
  const unitCost = isReceipt
    ? p.unitCost ?? balance.unitCost ?? productUnitCost
    : balance.unitCost ?? productUnitCost;
  const nextUnitCost = isReceipt
    ? sql`ROUND((
        ${balance.quantity}::numeric * COALESCE(${balance.unitCost}, ${productUnitCost}::numeric)
        + ${p.delta}::numeric * ${unitCost}::numeric
      ) / (${balance.quantity}::numeric + ${p.delta}::numeric), 6)`
    : sql`${unitCost}::numeric`;

  const [updated] = await tx
    .update(schema.stockBalances)
    .set({
      quantity: sql`${schema.stockBalances.quantity} + ${p.delta}::numeric`,
      unitCost: nextUnitCost,
      version: sql`${schema.stockBalances.version} + 1`,
    })
    .where(
      and(
        eq(schema.stockBalances.warehouseId, p.warehouseId),
        eq(schema.stockBalances.productId, p.productId),
        isReceipt
          ? sql`${schema.stockBalances.quantity} + ${p.delta}::numeric >= 0`
          : sql`${schema.stockBalances.quantity} + ${p.delta}::numeric >= ${schema.stockBalances.reservedQuantity}`,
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
    unitCost,
    referenceType: p.referenceType,
    referenceId: p.referenceId,
    createdBy: p.createdBy,
  });

  return { quantity: updated.quantity, unitCost };
}
