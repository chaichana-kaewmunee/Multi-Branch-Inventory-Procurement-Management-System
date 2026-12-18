import { and, count, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import { auditService } from './audit.js';
import { CounterService } from './counter.js';
import { fail, ok, type Result } from '../shared/result.js';
import { milliUnitsToDecimal, parseMilliUnits } from './quantity.js';
import {
  getIdempotencyReplay,
  IdempotencyRaceError,
  parseCachedObject,
  parseCachedRow,
  resolveIdempotencyRace,
  saveIdempotencyResponse,
  type IdempotencyContext,
} from '../idempotency.js';

export type StockCountRow = typeof schema.stockCounts.$inferSelect;
export type StockCountItemRow = typeof schema.stockCountItems.$inferSelect;

export interface CreateStockCountInput {
  warehouseId: string;
  referencePeriod: string;
  productIds?: string[];
}

export interface RecordCountItemInput {
  productId: string;
  countedQuantity: string;
}

export async function createStockCount(
  orgId: string,
  userId: string,
  input: CreateStockCountInput,
): Promise<Result<{ stockCount: StockCountRow; items: StockCountItemRow[] }>> {
  if (!input.referencePeriod.trim()) {
    return fail(400, 'VALIDATION_ERROR', 'referencePeriod is required');
  }

  const db = getDb();
  return db.transaction(async (tx) => {
    const [wh] = await tx
      .select({ id: schema.warehouses.id, isActive: schema.warehouses.isActive })
      .from(schema.warehouses)
      .where(and(eq(schema.warehouses.id, input.warehouseId), eq(schema.warehouses.organizationId, orgId)))
      .limit(1);
    if (!wh) return fail(404, 'NOT_FOUND', 'Warehouse not found');
    if (!wh.isActive) return fail(409, 'CONFLICT', 'Warehouse is inactive');

    let targetProductIds = input.productIds ? Array.from(new Set(input.productIds)) : undefined;
    if (!targetProductIds || targetProductIds.length === 0) {
      const balances = await tx
        .select({ productId: schema.stockBalances.productId })
        .from(schema.stockBalances)
        .where(and(eq(schema.stockBalances.organizationId, orgId), eq(schema.stockBalances.warehouseId, wh.id)));
      targetProductIds = balances.map((b) => b.productId);
    }

    // Validate all productIds BEFORE inserting stock_counts or items so no partial commit occurs (F9, F23)
    for (const productId of targetProductIds) {
      const [prod] = await tx
        .select({ id: schema.products.id, status: schema.products.status })
        .from(schema.products)
        .where(and(eq(schema.products.id, productId), eq(schema.products.organizationId, orgId)))
        .limit(1);
      if (!prod) return fail(404, 'NOT_FOUND', `Product ${productId} not found`);
      if (prod.status !== 'active') return fail(409, 'CONFLICT', `Product ${productId} is inactive`);
    }

    const [stockCount] = await tx
      .insert(schema.stockCounts)
      .values({
        organizationId: orgId,
        warehouseId: wh.id,
        status: 'draft',
        referencePeriod: input.referencePeriod.trim(),
        createdBy: userId,
      })
      .returning();
    if (!stockCount) return fail(500, 'INTERNAL_ERROR', 'Failed to create stock count');

    const items: StockCountItemRow[] = [];
    for (const productId of targetProductIds) {
      const [bal] = await tx
        .select({ quantity: schema.stockBalances.quantity })
        .from(schema.stockBalances)
        .where(and(
          eq(schema.stockBalances.organizationId, orgId),
          eq(schema.stockBalances.warehouseId, wh.id),
          eq(schema.stockBalances.productId, productId),
        ))
        .limit(1);

      const [item] = await tx
        .insert(schema.stockCountItems)
        .values({
          organizationId: orgId,
          stockCountId: stockCount.id,
          productId,
          countedQuantity: bal?.quantity ?? '0.000',
          variance: null,
        })
        .returning();
      if (item) items.push(item);
    }

    await auditService.log(
      {
        organizationId: orgId,
        userId,
        action: 'STOCK_COUNT_CREATED',
        entityType: 'stock_count',
        entityId: stockCount.id,
        metadata: { warehouseId: wh.id, referencePeriod: stockCount.referencePeriod, itemCount: items.length },
      },
      tx,
    );

    return ok({ stockCount, items });
  });
}

export async function recordStockCountItems(
  orgId: string,
  userId: string,
  countId: string,
  itemsInput: RecordCountItemInput[],
): Promise<Result<{ stockCount: StockCountRow; items: StockCountItemRow[] }>> {
  if (itemsInput.length === 0) {
    return fail(400, 'VALIDATION_ERROR', 'At least one counted item is required');
  }

  for (const item of itemsInput) {
    const qty = Number(item.countedQuantity);
    if (!Number.isFinite(qty) || qty < 0) {
      return fail(400, 'VALIDATION_ERROR', 'countedQuantity must be a non-negative number');
    }
  }

  const db = getDb();
  return db.transaction(async (tx) => {
    const [sc] = await tx
      .select()
      .from(schema.stockCounts)
      .where(and(eq(schema.stockCounts.id, countId), eq(schema.stockCounts.organizationId, orgId)))
      .for('update');
    if (!sc) return fail(404, 'NOT_FOUND', 'Stock count not found');
    if (!['draft', 'counting'].includes(sc.status)) {
      return fail(409, 'INVALID_STATE_TRANSITION', 'Items can only be recorded in draft or counting state');
    }

    // Validate ALL items (format + active product existence) BEFORE any DB mutation
    // so db.transaction never commits partial writes while skipping auditService.log (F9, F23)
    const validatedItems: Array<{ productId: string; formatted: string }> = [];
    for (const item of itemsInput) {
      const rawQty = String(item.countedQuantity).trim();
      let formatted: string;
      try {
        formatted = milliUnitsToDecimal(parseMilliUnits(rawQty));
      } catch {
        return fail(400, 'VALIDATION_ERROR', 'countedQuantity must fit NUMERIC(18,3) and have up to 3 decimal places');
      }
      const [prod] = await tx
        .select({ id: schema.products.id, status: schema.products.status })
        .from(schema.products)
        .where(and(eq(schema.products.id, item.productId), eq(schema.products.organizationId, orgId)))
        .limit(1);
      if (!prod) return fail(404, 'NOT_FOUND', `Product ${item.productId} not found`);
      if (prod.status !== 'active') return fail(409, 'CONFLICT', `Product ${item.productId} is inactive`);
      validatedItems.push({ productId: item.productId, formatted });
    }

    for (const { productId, formatted } of validatedItems) {
      const [existing] = await tx
        .select()
        .from(schema.stockCountItems)
        .where(and(
          eq(schema.stockCountItems.stockCountId, sc.id),
          eq(schema.stockCountItems.productId, productId),
        ))
        .limit(1);

      if (existing) {
        await tx
          .update(schema.stockCountItems)
          .set({ countedQuantity: formatted })
          .where(eq(schema.stockCountItems.id, existing.id));
      } else {
        await tx.insert(schema.stockCountItems).values({
          organizationId: orgId,
          stockCountId: sc.id,
          productId,
          countedQuantity: formatted,
          variance: null,
        });
      }
    }

    const [updated] = await tx
      .update(schema.stockCounts)
      .set({ status: 'counting' })
      .where(eq(schema.stockCounts.id, sc.id))
      .returning();
    if (!updated) throw new Error('Failed to submit stock count');

    const items = await tx
      .select()
      .from(schema.stockCountItems)
      .where(eq(schema.stockCountItems.stockCountId, sc.id));

    await auditService.log(
      {
        organizationId: orgId,
        userId,
        action: 'STOCK_COUNT_ITEMS_RECORDED',
        entityType: 'stock_count',
        entityId: sc.id,
        metadata: { recordedCount: itemsInput.length },
      },
      tx,
    );

    return ok({ stockCount: updated!, items });
  });
}

export async function submitStockCount(
  orgId: string,
  userId: string,
  countId: string,
  idempotency?: IdempotencyContext,
): Promise<Result<{ stockCount: StockCountRow; items: StockCountItemRow[] }>> {
  const db = getDb();
  try {
    return await db.transaction(async (tx) => {
    const [sc] = await tx
      .select()
      .from(schema.stockCounts)
      .where(and(eq(schema.stockCounts.id, countId), eq(schema.stockCounts.organizationId, orgId)))
      .for('update');
    if (!sc) return fail(404, 'NOT_FOUND', 'Stock count not found');
    const cached = await getIdempotencyReplay(
      tx,
      orgId,
      idempotency,
      (body) => parseCachedObject(body, (value): value is { stockCount: StockCountRow; items: StockCountItemRow[] } =>
        isStockCountBundle(value, orgId), ['createdAt']),
    );
    if (cached) return ok(cached);
    if (!['draft', 'counting'].includes(sc.status)) {
      return fail(409, 'INVALID_STATE_TRANSITION', 'Only draft or counting stock counts can be submitted');
    }

    const items = await tx
      .select()
      .from(schema.stockCountItems)
      .where(eq(schema.stockCountItems.stockCountId, sc.id));
    if (items.length === 0) {
      return fail(400, 'VALIDATION_ERROR', 'Cannot submit a stock count with no items');
    }

    // Read all item balances in a single SQL query so every item variance is
    // computed against one atomic MVCC snapshot under READ COMMITTED.
    const itemProductIds = [...new Set(items.map((item) => item.productId))];
    const balances = await tx
      .select({
        productId: schema.stockBalances.productId,
        quantity: schema.stockBalances.quantity,
      })
      .from(schema.stockBalances)
      .where(and(
        eq(schema.stockBalances.organizationId, orgId),
        eq(schema.stockBalances.warehouseId, sc.warehouseId),
        inArray(schema.stockBalances.productId, itemProductIds),
      ));
    const balanceByProduct = new Map(balances.map((b) => [b.productId, b.quantity]));

    for (const item of items) {
      const expected = parseMilliUnits(balanceByProduct.get(item.productId) ?? '0');
      const counted = parseMilliUnits(item.countedQuantity);
      const variance = milliUnitsToDecimal(counted - expected);

      await tx
        .update(schema.stockCountItems)
        .set({ variance })
        .where(eq(schema.stockCountItems.id, item.id));
    }

    const [updated] = await tx
      .update(schema.stockCounts)
      .set({ status: 'submitted' })
      .where(eq(schema.stockCounts.id, sc.id))
      .returning();
    if (!updated) throw new Error('Failed to reconcile stock count');

    const updatedItems = await tx
      .select()
      .from(schema.stockCountItems)
      .where(eq(schema.stockCountItems.stockCountId, sc.id));

    await auditService.log(
      {
        organizationId: orgId,
        userId,
        action: 'STOCK_COUNT_SUBMITTED',
        entityType: 'stock_count',
        entityId: sc.id,
        metadata: { itemCount: updatedItems.length },
      },
      tx,
    );

    const result = { stockCount: updated!, items: updatedItems };
    await saveIdempotencyResponse(tx, orgId, idempotency, result);
    return ok(result);
    });
  } catch (error) {
    if (error instanceof IdempotencyRaceError && idempotency) {
     return ok(await resolveIdempotencyRace(
       orgId,
       idempotency,
       (body) => parseCachedObject(body, (value): value is { stockCount: StockCountRow; items: StockCountItemRow[] } =>
         isStockCountBundle(value, orgId), ['createdAt']),
     ));
    }
    throw error;
  }
}

export async function reconcileStockCount(
  orgId: string,
  userId: string,
  countId: string,
  idempotency?: IdempotencyContext,
): Promise<Result<{ stockCount: StockCountRow; adjustmentId: string | null }>> {
  const db = getDb();
  try {
    return await db.transaction(async (tx) => {
    const [sc] = await tx
      .select()
      .from(schema.stockCounts)
      .where(and(eq(schema.stockCounts.id, countId), eq(schema.stockCounts.organizationId, orgId)))
      .for('update');
    if (!sc) return fail(404, 'NOT_FOUND', 'Stock count not found');
    const cached = await getIdempotencyReplay(
      tx,
      orgId,
      idempotency,
      (body) => parseCachedObject(body, (value): value is { stockCount: StockCountRow; adjustmentId: string | null } =>
        isReconcileResult(value, orgId), ['createdAt']),
    );
    if (cached) return ok(cached);
    if (sc.status !== 'submitted') {
      return fail(409, 'INVALID_STATE_TRANSITION', 'Only submitted stock counts can be reconciled');
    }

    const items = await tx
      .select()
      .from(schema.stockCountItems)
      .where(eq(schema.stockCountItems.stockCountId, sc.id));

    const varianceItems = items.filter((i) => {
      const variance = parseMilliUnits((i.variance ?? '0').replace(/^-/, ''));
      return i.variance !== null && i.variance !== undefined &&
        (variance !== 0n || i.variance.startsWith('-'));
    });
    let adjustmentId: string | null = null;

    if (varianceItems.length > 0) {
      const docNo = `DRAFT-${await CounterService.increment(tx, orgId, 'ADJ-CNT', new Date().getFullYear())}`;
      const [adj] = await tx
        .insert(schema.inventoryAdjustments)
        .values({
          organizationId: orgId,
          warehouseId: sc.warehouseId,
          reason: `Stock count reconciliation (${sc.referencePeriod})`,
          createdBy: userId,
          documentNo: docNo,
          status: 'draft',
        })
        .returning();
      if (!adj) return fail(500, 'INTERNAL_ERROR', 'Failed to create adjustment document');

      adjustmentId = adj.id;

      for (const vi of varianceItems) {
        await tx.insert(schema.inventoryAdjustmentItems).values({
          organizationId: orgId,
          adjustmentId: adj.id,
          productId: vi.productId,
          quantityChange: vi.variance!,
          reason: `Variance from stock count ${sc.id}`,
        });
      }

      await auditService.log(
        {
          organizationId: orgId,
          userId,
          action: 'ADJUSTMENT_DRAFT_CREATED',
          entityType: 'inventory_adjustment',
          entityId: adj.id,
          metadata: { sourceStockCountId: sc.id, documentNo: adj.documentNo },
        },
        tx,
      );
    }

    const [updated] = await tx
      .update(schema.stockCounts)
      .set({ status: 'reconciled' })
      .where(eq(schema.stockCounts.id, sc.id))
      .returning();
    if (!updated) throw new Error('Failed to cancel stock count');

    await auditService.log(
      {
        organizationId: orgId,
        userId,
        action: 'STOCK_COUNT_RECONCILED',
        entityType: 'stock_count',
        entityId: sc.id,
        metadata: { adjustmentId },
      },
      tx,
    );

    const result = { stockCount: updated!, adjustmentId };
    await saveIdempotencyResponse(tx, orgId, idempotency, result);
    return ok(result);
    });
  } catch (error) {
    if (error instanceof IdempotencyRaceError && idempotency) {
     return ok(await resolveIdempotencyRace(
       orgId,
       idempotency,
       (body) => parseCachedObject(body, (value): value is { stockCount: StockCountRow; adjustmentId: string | null } =>
         isReconcileResult(value, orgId), ['createdAt']),
     ));
    }
    throw error;
  }
}

export async function cancelStockCount(
  orgId: string,
  userId: string,
  countId: string,
  idempotency?: IdempotencyContext,
): Promise<Result<StockCountRow>> {
  const db = getDb();
  try {
    return await db.transaction(async (tx) => {
    const [sc] = await tx
      .select()
      .from(schema.stockCounts)
      .where(and(eq(schema.stockCounts.id, countId), eq(schema.stockCounts.organizationId, orgId)))
      .for('update');
    if (!sc) return fail(404, 'NOT_FOUND', 'Stock count not found');
    const cached = await getIdempotencyReplay(
      tx,
      orgId,
      idempotency,
      (body) => parseCachedRow<StockCountRow>(body, orgId, ['createdAt']),
    );
    if (cached) return ok(cached);
    if (!['draft', 'counting', 'submitted'].includes(sc.status)) {
      return fail(409, 'INVALID_STATE_TRANSITION', 'Reconciled or cancelled stock counts cannot be cancelled');
    }

    const [updated] = await tx
      .update(schema.stockCounts)
      .set({ status: 'cancelled' })
      .where(eq(schema.stockCounts.id, sc.id))
      .returning();

    await auditService.log(
      {
        organizationId: orgId,
        userId,
        action: 'STOCK_COUNT_CANCELLED',
        entityType: 'stock_count',
        entityId: sc.id,
        metadata: { previousStatus: sc.status },
      },
      tx,
    );

    await saveIdempotencyResponse(tx, orgId, idempotency, updated!);
    return ok(updated!);
    });
  } catch (error) {
    if (error instanceof IdempotencyRaceError && idempotency) {
     return ok(await resolveIdempotencyRace(
       orgId,
       idempotency,
       (body) => parseCachedRow<StockCountRow>(body, orgId, ['createdAt']),
     ));
    }
    throw error;
  }
}

function isStockCountRow(value: unknown, orgId: string): value is StockCountRow {
  return typeof value === 'object'
    && value !== null
    && 'id' in value
    && typeof value.id === 'string'
    && 'organizationId' in value
    && value.organizationId === orgId
    && 'status' in value
    && typeof value.status === 'string';
}

function isStockCountBundle(
  value: unknown,
  orgId: string,
): value is { stockCount: StockCountRow; items: StockCountItemRow[] } {
  if (typeof value !== 'object' || value === null || !('stockCount' in value) || !('items' in value)) return false;
  return isStockCountRow(value.stockCount, orgId)
    && Array.isArray(value.items)
    && value.items.every((item) =>
      typeof item === 'object'
      && item !== null
      && 'id' in item
      && typeof item.id === 'string'
      && 'organizationId' in item
      && item.organizationId === orgId
      && 'stockCountId' in item
      && typeof item.stockCountId === 'string'
      && 'productId' in item
      && typeof item.productId === 'string');
}

function isReconcileResult(
  value: unknown,
  orgId: string,
): value is { stockCount: StockCountRow; adjustmentId: string | null } {
  return typeof value === 'object'
    && value !== null
    && 'stockCount' in value
    && isStockCountRow(value.stockCount, orgId)
    && 'adjustmentId' in value
    && (value.adjustmentId === null || typeof value.adjustmentId === 'string');
}

export async function listStockCounts(
  orgId: string,
  query: { warehouseId?: string; status?: string; page?: number; limit?: number; allowedWarehouseIds?: ReadonlySet<string> | null },
): Promise<Result<{ items: StockCountRow[]; total: number }>> {
  const db = getDb();
  const page = Math.max(1, query.page || 1);
  const limit = Math.min(100, Math.max(1, query.limit || 20));
  const offset = (page - 1) * limit;

  const where: SQL[] = [eq(schema.stockCounts.organizationId, orgId)];
  if (query.warehouseId) where.push(eq(schema.stockCounts.warehouseId, query.warehouseId));
  if (query.status) where.push(eq(schema.stockCounts.status, query.status));
  if (query.allowedWarehouseIds !== undefined && query.allowedWarehouseIds !== null) {
    if (query.allowedWarehouseIds.size === 0) {
      where.push(sql`false`);
    } else {
      where.push(inArray(schema.stockCounts.warehouseId, Array.from(query.allowedWarehouseIds)));
    }
  }

  const [totalRow] = await db
    .select({ count: count() })
    .from(schema.stockCounts)
    .where(and(...where));
  const rows = await db
    .select()
    .from(schema.stockCounts)
    .where(and(...where))
    .orderBy(desc(schema.stockCounts.createdAt))
    .limit(limit)
    .offset(offset);

  return ok({ items: rows, total: totalRow?.count ?? 0 });
}

export async function getStockCount(
  orgId: string,
  countId: string,
): Promise<Result<{ stockCount: StockCountRow; items: StockCountItemRow[] }>> {
  const db = getDb();
  const [sc] = await db
    .select()
    .from(schema.stockCounts)
    .where(and(eq(schema.stockCounts.id, countId), eq(schema.stockCounts.organizationId, orgId)))
    .limit(1);
  if (!sc) return fail(404, 'NOT_FOUND', 'Stock count not found');

  const items = await db
    .select()
    .from(schema.stockCountItems)
    .where(and(eq(schema.stockCountItems.stockCountId, sc.id), eq(schema.stockCountItems.organizationId, orgId)));

  return ok({ stockCount: sc, items });
}
