/**
 * Purchase order create and lifecycle transitions (Gate 4).
 * Create: one transaction locks the supplier row FOR SHARE, checks organization scope and is_active
 * on the locked row, checks warehouse/products belong to the org, takes the next document number
 * (PO-YYYY-NNNNNN), inserts header and items, and writes the audit row.
 * Transitions (submit, approve, reject, cancel): each locks the purchase_orders row FOR UPDATE,
 * checks the current status on the locked row, updates it, and writes the audit row in the same
 * transaction. Transition timestamps and the rejection reason live in the audit log because the
 * purchase_orders table has no submitted_at / approved_at / rejected_at / cancelled_at /
 * rejection_reason columns yet (schema gap).
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { count } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import type { Tx } from '@stockflow/database';
import { AuditService } from '../inventory/audit.js';
import { CounterService } from '../inventory/counter.js';
import { fail, ok, type Result } from '../shared/result.js';
import {
  getIdempotencyReplay,
  IdempotencyError,
  IdempotencyRaceError,
  parseCachedRow,
  resolveIdempotencyRace,
  saveIdempotencyResponse,
  type IdempotencyContext,
} from '../idempotency.js';

const audit = new AuditService();

export type PurchaseOrderRow = typeof schema.purchaseOrders.$inferSelect;

export type PurchaseOrderItemRow = typeof schema.purchaseOrderItems.$inferSelect;

export type PurchaseOrderDetail = PurchaseOrderRow & { items: PurchaseOrderItemRow[] };

export type ListPurchaseOrdersInput = {
  status?: string;
  supplierId?: string;
  page?: number;
  limit?: number;
  allowedWarehouseIds?: ReadonlySet<string> | null;
};

export const PO_STATUSES = [
  'draft',
  'submitted',
  'approved',
  'partially_received',
  'fully_received',
  'closed',
  'cancelled',
  'rejected',
] as const;

export type PoStatus = (typeof PO_STATUSES)[number];

export type TransitionAction = 'submit' | 'approve' | 'reject' | 'cancel';

/** Legal transitions from docs/06-BUSINESS-RULES.md §6 (GRN-driven states are out of scope here). */
const TRANSITIONS: Record<string, Partial<Record<TransitionAction, PoStatus>>> = {
  draft: { submit: 'submitted', cancel: 'cancelled' },
  submitted: { approve: 'approved', reject: 'rejected' },
  approved: { cancel: 'cancelled' },
};

/** Test-only seam: runs after the PO row is locked FOR UPDATE, before the status is checked. */
export type AfterPoLockHook = () => Promise<void>;

export type CreatePurchaseOrderInput = {
  supplierId: string;
  warehouseId: string;
  expectedDate?: string;
  items: { productId: string; orderedQuantity: number; unitCost: number }[];
};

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

export const MAX_PURCHASE_ORDER_ITEMS = 100;
export const MAX_PO_QUANTITY = 9_000_000_000_000;
export const MAX_PO_UNIT_COST = 900_000_000_000;

export async function createPurchaseOrder(
  orgId: string,
  userId: string,
  input: CreatePurchaseOrderInput,
  afterSupplierLock?: AfterSupplierLockHook,
  externalTx?: Tx,
): Promise<Result<PurchaseOrderRow>> {
  if (!Array.isArray(input.items) || input.items.length === 0) {
    return fail(422, 'EMPTY_ITEMS', 'Purchase order needs at least one item');
  }
  if (input.items.length > MAX_PURCHASE_ORDER_ITEMS) {
    return fail(
      422,
      'VALIDATION_ERROR',
      `Purchase order allows at most ${MAX_PURCHASE_ORDER_ITEMS} items`,
    );
  }
  for (const item of input.items) {
    if (!Number.isFinite(item.orderedQuantity) || item.orderedQuantity <= 0 || item.orderedQuantity > MAX_PO_QUANTITY) {
      return fail(422, 'VALIDATION_ERROR', `orderedQuantity must be > 0 and <= ${MAX_PO_QUANTITY}`);
    }
    if (!withinScale(item.orderedQuantity, 3)) {
      return fail(422, 'VALIDATION_ERROR', 'orderedQuantity allows at most 3 decimal places');
    }
    if (!Number.isFinite(item.unitCost) || item.unitCost < 0 || item.unitCost > MAX_PO_UNIT_COST) {
      return fail(422, 'VALIDATION_ERROR', `unitCost must be >= 0 and <= ${MAX_PO_UNIT_COST}`);
    }
    if (!withinScale(item.unitCost, 4)) {
      return fail(422, 'VALIDATION_ERROR', 'unitCost allows at most 4 decimal places');
    }
  }

  const year = new Date().getFullYear();
  const expectedDate = input.expectedDate ? new Date(input.expectedDate) : null;

  const run = async (tx: Tx): Promise<Result<PurchaseOrderRow>> => {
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
      .select({ id: schema.warehouses.id, isActive: schema.warehouses.isActive })
      .from(schema.warehouses)
      .where(
        and(
          eq(schema.warehouses.organizationId, orgId),
          eq(schema.warehouses.id, input.warehouseId),
        ),
      )
      .limit(1);
    if (!warehouse) return fail(404, 'NOT_FOUND', 'Warehouse not found');
    if (!warehouse.isActive) return fail(409, 'CONFLICT', 'Warehouse is inactive');

    const productIds = [...new Set(input.items.map((i) => i.productId))];
    const products = await tx
      .select({ id: schema.products.id, status: schema.products.status })
      .from(schema.products)
      .where(
        and(eq(schema.products.organizationId, orgId), inArray(schema.products.id, productIds)),
      );
    if (products.length !== productIds.length) {
      return fail(404, 'NOT_FOUND', 'Product not found');
    }
    if (products.some((p) => p.status !== 'active')) {
      return fail(409, 'CONFLICT', 'One or more products are inactive');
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
  };
  return externalTx ? run(externalTx) : getDb().transaction(run);
}

export const AUDIT_ACTIONS = { submit: 'PURCHASE_ORDER_SUBMITTED', approve: 'PURCHASE_ORDER_APPROVED', reject: 'PURCHASE_ORDER_REJECTED', cancel: 'PURCHASE_ORDER_CANCELLED' } as const;

function findTransition(status: string, action: TransitionAction): PoStatus | null {
  return TRANSITIONS[status]?.[action] ?? null;
}

/**
 * Locks the PO row FOR UPDATE inside the caller's transaction and checks org scope.
 * Foreign-org ids return 404 (SEC-01 / BR-061).
 */
async function lockPo(tx: Tx, orgId: string, poId: string): Promise<PurchaseOrderRow | null> {
  const [po] = await tx
    .select()
    .from(schema.purchaseOrders)
    .where(and(eq(schema.purchaseOrders.organizationId, orgId), eq(schema.purchaseOrders.id, poId)))
    .limit(1)
    .for('update');
  return po ?? null;
}

export async function listPurchaseOrders(
  orgId: string,
  input: ListPurchaseOrdersInput = {},
): Promise<Result<{ items: PurchaseOrderRow[]; total: number }>> {
  const where = [eq(schema.purchaseOrders.organizationId, orgId)];
  if (input.status) where.push(eq(schema.purchaseOrders.status, input.status));
  if (input.supplierId) where.push(eq(schema.purchaseOrders.supplierId, input.supplierId));
  if (input.allowedWarehouseIds !== undefined && input.allowedWarehouseIds !== null) {
    if (input.allowedWarehouseIds.size === 0) {
      where.push(sql`false`);
    } else {
      where.push(inArray(schema.purchaseOrders.warehouseId, Array.from(input.allowedWarehouseIds)));
    }
  }
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
  const page = Math.max(input.page ?? 1, 1);
  const offset = (page - 1) * limit;
  const base = getDb().select().from(schema.purchaseOrders).where(and(...where));
  const [items, totalRows] = await Promise.all([
    base.orderBy(desc(schema.purchaseOrders.createdAt)).limit(limit).offset(offset),
    getDb()
      .select({ value: count() })
      .from(schema.purchaseOrders)
      .where(and(...where)),
  ]);
  return ok({ items, total: Number(totalRows[0]?.value ?? 0) });
}

export async function updatePurchaseOrder(
  orgId: string,
  userId: string,
  poId: string,
  input: CreatePurchaseOrderInput,
): Promise<Result<PurchaseOrderRow>> {
  if (!Array.isArray(input.items) || input.items.length === 0) {
    return fail(422, 'EMPTY_ITEMS', 'Purchase order needs at least one item');
  }
  if (input.items.length > MAX_PURCHASE_ORDER_ITEMS) {
    return fail(
      422,
      'VALIDATION_ERROR',
      `Purchase order allows at most ${MAX_PURCHASE_ORDER_ITEMS} items`,
    );
  }
  for (const item of input.items) {
    if (!Number.isFinite(item.orderedQuantity) || item.orderedQuantity <= 0 || item.orderedQuantity > MAX_PO_QUANTITY) {
      return fail(422, 'VALIDATION_ERROR', `orderedQuantity must be > 0 and <= ${MAX_PO_QUANTITY}`);
    }
    if (!withinScale(item.orderedQuantity, 3)) {
      return fail(422, 'VALIDATION_ERROR', 'orderedQuantity allows at most 3 decimal places');
    }
    if (!Number.isFinite(item.unitCost) || item.unitCost < 0 || item.unitCost > MAX_PO_UNIT_COST) {
      return fail(422, 'VALIDATION_ERROR', `unitCost must be >= 0 and <= ${MAX_PO_UNIT_COST}`);
    }
    if (!withinScale(item.unitCost, 4)) {
      return fail(422, 'VALIDATION_ERROR', 'unitCost allows at most 4 decimal places');
    }
  }

  const expectedDate = input.expectedDate ? new Date(input.expectedDate) : null;

  return getDb().transaction(async (tx) => {
    const po = await lockPo(tx, orgId, poId);
    if (!po) return fail(404, 'NOT_FOUND', 'Purchase order not found');
    if (po.status !== 'draft') {
      return fail(409, 'INVALID_STATE_TRANSITION', 'Only draft purchase orders can be edited');
    }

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
    if (!supplier) return fail(404, 'NOT_FOUND', 'Supplier not found');
    if (!supplier.isActive) return fail(409, 'SUPPLIER_INACTIVE', 'Supplier is inactive');

    const [warehouse] = await tx
      .select({ id: schema.warehouses.id, isActive: schema.warehouses.isActive })
      .from(schema.warehouses)
      .where(
        and(
          eq(schema.warehouses.organizationId, orgId),
          eq(schema.warehouses.id, input.warehouseId),
        ),
      )
      .limit(1);
    if (!warehouse) return fail(404, 'NOT_FOUND', 'Warehouse not found');
    if (!warehouse.isActive) return fail(409, 'CONFLICT', 'Warehouse is inactive');

    const productIds = [...new Set(input.items.map((i) => i.productId))];
    const products = await tx
      .select({ id: schema.products.id, status: schema.products.status })
      .from(schema.products)
      .where(
        and(eq(schema.products.organizationId, orgId), inArray(schema.products.id, productIds)),
      );
    if (products.length !== productIds.length) {
      return fail(404, 'NOT_FOUND', 'Product not found');
    }
    if (products.some((p) => p.status !== 'active')) {
      return fail(409, 'CONFLICT', 'One or more products are inactive');
    }

    const [updated] = await tx
      .update(schema.purchaseOrders)
      .set({
        supplierId: input.supplierId,
        warehouseId: input.warehouseId,
        expectedDate,
      })
      .where(eq(schema.purchaseOrders.id, po.id))
      .returning();

    await tx
      .delete(schema.purchaseOrderItems)
      .where(eq(schema.purchaseOrderItems.purchaseOrderId, po.id));

    await tx.insert(schema.purchaseOrderItems).values(
      input.items.map((i) => ({
        organizationId: orgId,
        purchaseOrderId: po.id,
        productId: i.productId,
        quantity: String(i.orderedQuantity),
        unitCost: String(i.unitCost),
      })),
    );

    await audit.log(
      {
        organizationId: orgId,
        userId,
        action: 'PURCHASE_ORDER_UPDATED',
        entityType: 'purchase_order',
        entityId: po.id,
        metadata: { documentNo: po.documentNo, itemCount: input.items.length },
      },
      tx,
    );

    return ok(updated!);
  });
}

export async function getPurchaseOrder(orgId: string, poId: string): Promise<Result<PurchaseOrderDetail>> {
  const [po] = await getDb()
    .select()
    .from(schema.purchaseOrders)
    .where(and(eq(schema.purchaseOrders.organizationId, orgId), eq(schema.purchaseOrders.id, poId)))
    .limit(1);
  if (!po) return fail(404, 'NOT_FOUND', 'Purchase order not found');
  const items = await getDb()
    .select()
    .from(schema.purchaseOrderItems)
    .where(eq(schema.purchaseOrderItems.purchaseOrderId, po.id));
  return ok({ ...po, items });
}

/**
 * Runs a lifecycle transition in one transaction: lock the PO row FOR UPDATE, check the current
 * status on the locked row (BR-020), apply the transition and write the audit row (BR-021, BR-026).
 * A wrong state returns 409 INVALID_STATE_TRANSITION.
 */
export async function transitionPurchaseOrder(
  orgId: string,
  userId: string,
  poId: string,
  action: TransitionAction,
  options: { reason?: string; afterPoLock?: AfterPoLockHook; idempotency?: IdempotencyContext } = {},
): Promise<Result<PurchaseOrderRow>> {
  try {
    return await getDb().transaction(async (tx) => {
    const po = await lockPo(tx, orgId, poId);
    await options.afterPoLock?.();
    if (!po) return fail(404, 'NOT_FOUND', 'Purchase order not found');
    const cached = await getIdempotencyReplay(
      tx,
      orgId,
      options.idempotency,
      (body) => parseCachedRow<PurchaseOrderRow>(body, orgId, ['createdAt', 'expectedDate']),
    );
    if (cached) return ok(cached);

    const next = findTransition(po.status, action);
    if (!next) {
      if (action === 'cancel' && (po.status === 'partially_received' || po.status === 'fully_received')) {
        return fail(409, 'PO_ALREADY_RECEIVED', 'Purchase order already has receipts and cannot be cancelled');
      }
      return fail(409, 'INVALID_STATE_TRANSITION', `Cannot ${action} a purchase order in status ${po.status}`);
    }

    if (action === 'submit') {
      if (po.createdBy !== userId) return fail(403, 'FORBIDDEN', 'Only the creator can submit this purchase order');
      const [item] = await tx
        .select({ id: schema.purchaseOrderItems.id })
        .from(schema.purchaseOrderItems)
        .where(eq(schema.purchaseOrderItems.purchaseOrderId, po.id))
        .limit(1);
      if (!item) return fail(422, 'EMPTY_ITEMS', 'Purchase order has no items');
    }
    if (action === 'approve' && po.createdBy === userId) {
      return fail(409, 'SELF_APPROVAL_BLOCKED', 'The creator of a purchase order cannot approve it');
    }
    if (action === 'reject' && !options.reason?.trim()) {
      return fail(422, 'VALIDATION_ERROR', 'A rejection reason is required');
    }

    const patch: Partial<typeof schema.purchaseOrders.$inferInsert> = { status: next };
    if (action === 'approve') patch.approvedBy = userId;

    const [updated] = await tx
      .update(schema.purchaseOrders)
      .set(patch)
      .where(eq(schema.purchaseOrders.id, po.id))
      .returning();
    if (!updated) throw new Error('Failed to update purchase order');

    const metadata: Record<string, unknown> = {
      documentNo: po.documentNo,
      from: po.status,
      to: next,
      at: new Date().toISOString(),
    };
    if (action === 'reject') metadata.reason = options.reason!.trim();
    if (action === 'approve') metadata.approvedBy = userId;

    await audit.log(
      {
        organizationId: orgId,
        userId,
        action: AUDIT_ACTIONS[action],
        entityType: 'purchase_order',
        entityId: po.id,
        metadata,
      },
      tx,
    );

    await saveIdempotencyResponse(tx, orgId, options.idempotency, updated!);
    return ok(updated!);
    });
  } catch (error) {
    if (error instanceof IdempotencyRaceError && options.idempotency) {
     try {
       return ok(await resolveIdempotencyRace(
         orgId,
         options.idempotency,
         (body) => parseCachedRow<PurchaseOrderRow>(body, orgId, ['createdAt', 'expectedDate']),
       ));
     } catch (raceError) {
       if (raceError instanceof IdempotencyError) {
         return fail(raceError.status, raceError.code, raceError.message);
       }
       throw raceError;
     }
    }
    if (error instanceof IdempotencyError) return fail(error.status, error.code, error.message);
    throw error;
  }
}
