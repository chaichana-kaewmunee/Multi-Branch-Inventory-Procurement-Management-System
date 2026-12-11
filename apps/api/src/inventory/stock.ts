/**
 * Stock posting (Phase 3). Every quantity change goes through postStockMovement:
 * - the balance row is created on first use (C-07: unique index resolves the race);
 * - the update only succeeds when the result stays >= 0 (ODR-05, R-02, C-01);
 * - the ledger row is appended in the same transaction (ODR-06, C-02 reconciliation).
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

export async function postStockMovement(p: StockPosting): Promise<{ quantity: string }> {
  if (!DECIMAL.test(p.delta) || Number(p.delta) === 0) {
    throw new Error('delta must be a non-zero decimal with up to 3 places');
  }
  const db = getDb();

  return db.transaction(async (tx) => {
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
  });
}
