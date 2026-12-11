/**
 * Purchase order create (Gate 4, phase 2). One transaction does all of the following:
 * 1. lock the supplier row FOR SHARE, then check organization scope and is_active on the locked row;
 * 2. check that the warehouse and every product belong to the active organization;
 * 3. take the next document number (PO-YYYY-NNNNNN) and insert the header and items;
 * 4. write the audit row in the same transaction.
 *
 * The supplier lock is held until commit. Deactivate takes the same row FOR UPDATE, so it either
 * waits for this PO (and then sees it as an open PO) or commits first (and this create returns
 * SUPPLIER_INACTIVE). Foreign-org ids return 404 (SEC-01).
 */
import { and, eq, inArray } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import { AuditService } from '../inventory/audit.js';
import { CounterService } from '../inventory/counter.js';
import type { Result } from '../catalog/service.js';

const audit = new AuditService();

export type PurchaseOrderRow = typeof schema.purchaseOrders.$inferSelect;

export type CreatePurchaseOrderInput = {
  supplierId: string;
  warehouseId: string;
  expectedDate?: string;
  items: { productId: string; orderedQuantity: number; unitCost: number }[];
};

function fail(status: number, code: string, message: string) {
  return { ok: false as const, error: { status, code, message } };
}

function ok<T>(value: T) {
  return { ok: true as const, value };
}

/** Matches NUMERIC(18,3) for quantities and NUMERIC(18,4) for unit cost. */
function withinScale(value: number, places: number): boolean {
  const factor = 10 ** places;
  return Math.abs(Math.round(value * factor) - value * factor) < 1e-9;
}

/**
 * Test-only seam: runs right after the supplier row is locked, while the lock is still held.
 * Production callers never pass it; the concurrency test uses it to order the two transactions.
 */
export type AfterSupplierLockHook = () => Promise<void>;

export async function createPurchaseOrder(
  orgId: string,
  userId: string,
  input: CreatePurchaseOrderInput,
  afterSupplierLock?: AfterSupplierLockHook,
): Promise<Result<PurchaseOrderRow>> {
  if (input.items.length === 0) {
    return fail(422, 'EMPTY_ITEMS', 'Purchase order needs at least one item');
  }
  for (const item of input.items) {
    if (!withinScale(item.orderedQuantity, 3)) {
      return fail(422, 'VALIDATION_ERROR', 'orderedQuantity allows at most 3 decimal places');
    }
    if (!withinScale(item.unitCost, 4)) {
      return fail(422, 'VALIDATION_ERROR', 'unitCost allows at most 4 decimal places');
    }
  }

  const year = new Date().getFullYear();
  const expectedDate = input.expectedDate ? new Date(input.expectedDate) : null;

  return getDb().transaction(async (tx) => {
    // Shared lock: many POs may be created at once, but not while deactivate holds FOR UPDATE.
    const [supplier] = await tx
      .select({ isActive: schema.suppliers.isActive })
      .from(schema.suppliers)
      .where(
        and(
          eq(schema.suppliers.organizationId, orgId),
          eq(schema.suppliers.id, input.supplierId),
        ),
      )
      .limit(1)
      .for('share');
    await afterSupplierLock?.();
    if (!supplier) return fail(404, 'NOT_FOUND', 'Supplier not found');
    if (!supplier.isActive) return fail(409, 'SUPPLIER_INACTIVE', 'Supplier is inactive');

    const [warehouse] = await tx
      .select({ id: schema.warehouses.id })
      .from(schema.warehouses)
      .where(
        and(
          eq(schema.warehouses.organizationId, orgId),
          eq(schema.warehouses.id, input.warehouseId),
        ),
      )
      .limit(1);
    if (!warehouse) return fail(404, 'NOT_FOUND', 'Warehouse not found');

    const productIds = [...new Set(input.items.map((i) => i.productId))];
    const products = await tx
      .select({ id: schema.products.id })
      .from(schema.products)
      .where(
        and(eq(schema.products.organizationId, orgId), inArray(schema.products.id, productIds)),
      );
    if (products.length !== productIds.length) {
      return fail(404, 'NOT_FOUND', 'Product not found');
    }

    const documentNo = await CounterService.increment(tx, orgId, 'PO', year, 6);
    const [po] = await tx
      .insert(schema.purchaseOrders)
      .values({
        organizationId: orgId,
        warehouseId: input.warehouseId,
        supplierId: input.supplierId,
        documentNo,
        status: 'draft',
        expectedDate,
        createdBy: userId,
      })
      .returning();

    await tx.insert(schema.purchaseOrderItems).values(
      input.items.map((i) => ({
        organizationId: orgId,
        purchaseOrderId: po!.id,
        productId: i.productId,
        quantity: String(i.orderedQuantity),
        unitCost: String(i.unitCost),
      })),
    );

    await audit.log(
      {
        organizationId: orgId,
        userId,
        action: 'PURCHASE_ORDER_CREATED',
        entityType: 'purchase_order',
        entityId: po!.id,
        metadata: { documentNo, supplierId: input.supplierId, itemCount: input.items.length },
      },
      tx,
    );

    return ok(po!);
  });
}
