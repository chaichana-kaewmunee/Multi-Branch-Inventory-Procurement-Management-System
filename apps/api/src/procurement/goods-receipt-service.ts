import { and, desc, eq, inArray, sql, count, type SQL } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import { CounterService } from '../inventory/counter.js';
import { auditService } from '../inventory/audit.js';
import {
  InactiveProductError,
  InactiveWarehouseError,
  postStockMovements,
  type StockPosting,
} from '../inventory/stock.js';
import { milliUnitsToDecimal, parseMilliUnits } from '../inventory/quantity.js';
import { fail, ok, type Result } from '../shared/result.js';
import {
  createIdempotencyContext,
  getIdempotencyReplay,
  IdempotencyError,
  IdempotencyRaceError,
  parseCachedRow,
  resolveIdempotencyRace,
  saveIdempotencyResponse,
  type IdempotencyContext,
} from '../idempotency.js';

export type GoodsReceiptRow = typeof schema.goodsReceipts.$inferSelect;
export type GoodsReceiptItemRow = typeof schema.goodsReceiptItems.$inferSelect;

function parsePostedGoodsReceipt(value: string): GoodsReceiptRow | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;

  const row = parsed as Record<string, unknown>;
  const { id, organizationId, purchaseOrderId, warehouseId, documentNo, status, receivedBy, receivedAt } = row;
  if (
    typeof id !== 'string' ||
    typeof organizationId !== 'string' ||
    typeof purchaseOrderId !== 'string' ||
    typeof warehouseId !== 'string' ||
    typeof documentNo !== 'string' ||
    status !== 'posted' ||
    typeof receivedBy !== 'string' ||
    typeof receivedAt !== 'string'
  ) {
    return null;
  }

  const receivedAtDate = new Date(receivedAt);
  if (Number.isNaN(receivedAtDate.getTime())) return null;

  return {
    id,
    organizationId,
    purchaseOrderId,
    warehouseId,
    documentNo,
    status,
    receivedBy,
    receivedAt: receivedAtDate,
  };
}

export interface CreateGoodsReceiptInput {
  poId: string;
  warehouseId: string;
  receivedDate: string;
  notes?: string;
  items: {
    poItemId: string;
    receivedQuantity: string;
    damagedQuantity: string;
  }[];
}

export interface PostGoodsReceiptInput {
  postedBy: string;
}

export async function createGoodsReceipt(
  orgId: string,
  userId: string,
  input: CreateGoodsReceiptInput,
): Promise<Result<{ grn: GoodsReceiptRow; items: GoodsReceiptItemRow[] }>> {
  const receivedAt = new Date(input.receivedDate);
  if (Number.isNaN(receivedAt.getTime())) {
    return fail(400, 'VALIDATION_ERROR', 'Invalid receivedDate');
  }

  const db = getDb();
  return db.transaction(async (tx) => {
    const po = await tx.query.purchaseOrders.findFirst({
      where: and(eq(schema.purchaseOrders.id, input.poId), eq(schema.purchaseOrders.organizationId, orgId)),
    });
    if (!po) return fail(404, 'NOT_FOUND', 'Purchase order not found');

    const wh = await tx.query.warehouses.findFirst({
      where: and(eq(schema.warehouses.id, input.warehouseId), eq(schema.warehouses.organizationId, orgId)),
    });
    if (!wh) return fail(404, 'NOT_FOUND', 'Warehouse not found');
    if (!wh.isActive) return fail(409, 'CONFLICT', 'Warehouse is inactive');
    if (po.warehouseId !== input.warehouseId) {
      return fail(400, 'VALIDATION_ERROR', 'GRN warehouse must match the purchase order warehouse');
    }

    if (!['approved', 'partially_received'].includes(po.status)) {
      return fail(409, 'INVALID_STATE_TRANSITION', 'PO must be approved or partially received to receive goods');
    }

    const poItems = await tx.query.purchaseOrderItems.findMany({
      where: and(eq(schema.purchaseOrderItems.organizationId, orgId), eq(schema.purchaseOrderItems.purchaseOrderId, po.id)),
    });

    if (poItems.length === 0) return fail(400, 'VALIDATION_ERROR', 'PO has no items');
    const poItemsById = new Map(poItems.map((item) => [item.id, item]));

    const seenPoItems = new Set<string>();
    if (input.items.length === 0) {
      return fail(400, 'VALIDATION_ERROR', 'At least one item is required');
    }
    const NON_NEG_DECIMAL = /^\d+(\.\d{1,3})?$/;
    const grItemsData = [];
    for (const item of input.items) {
      if (seenPoItems.has(item.poItemId)) {
        return fail(400, 'VALIDATION_ERROR', `Duplicate poItemId ${item.poItemId} in items`);
      }
      seenPoItems.add(item.poItemId);
      const poi = poItemsById.get(item.poItemId);
      if (!poi) return fail(404, 'NOT_FOUND', `PO item ${item.poItemId} not found or belongs to another org`);
      if (!NON_NEG_DECIMAL.test(item.receivedQuantity) || !NON_NEG_DECIMAL.test(item.damagedQuantity)) {
        return fail(400, 'VALIDATION_ERROR', 'Quantities must be non-negative decimals with up to 3 decimal places');
      }
      let recvMilli: bigint;
      let dmgMilli: bigint;
      try {
        recvMilli = parseMilliUnits(item.receivedQuantity);
        dmgMilli = parseMilliUnits(item.damagedQuantity);
      } catch {
        return fail(400, 'VALIDATION_ERROR', 'Quantities must fit NUMERIC(18,3) and have up to 3 decimal places');
      }
      if (recvMilli + dmgMilli <= 0) {
        return fail(400, 'VALIDATION_ERROR', 'Quantities must be non-negative and total received must be positive');
      }
      grItemsData.push({
        organizationId: orgId,
        purchaseOrderItemId: poi.id,
        productId: poi.productId,
        totalQuantity: milliUnitsToDecimal(recvMilli + dmgMilli),
        damagedQuantity: milliUnitsToDecimal(dmgMilli),
      });
    }

    const docNo = await CounterService.increment(tx, orgId, 'GRN', new Date().getFullYear(), 6);

    const [grn] = await tx.insert(schema.goodsReceipts).values({
      organizationId: orgId,
      purchaseOrderId: po.id,
      warehouseId: wh.id,
      documentNo: docNo,
      status: 'recorded',
      receivedBy: userId,
      receivedAt: new Date(input.receivedDate),
    }).returning();
    if (!grn) return fail(500, 'INTERNAL_ERROR', 'Failed to create GRN');

    const finalGrItems = grItemsData.map(i => ({
      goodsReceiptId: grn.id,
      organizationId: i.organizationId,
      purchaseOrderItemId: i.purchaseOrderItemId,
      productId: i.productId,
      quantity: i.totalQuantity,
      damagedQuantity: i.damagedQuantity,
    }));
    const grItems = await tx.insert(schema.goodsReceiptItems).values(finalGrItems).returning();

    await auditService.log({
      organizationId: orgId,
      userId,
      action: 'GOODS_RECEIPT_CREATED',
      entityType: 'goods_receipt',
      entityId: grn.id,
      metadata: { docNo, poId: po.id },
    }, tx);

    return ok({ grn, items: grItems });
  });
}

export async function postGoodsReceipt(
  orgId: string,
  userId: string,
  grnId: string,
  idempotencyKey?: string | IdempotencyContext,
): Promise<Result<GoodsReceiptRow>> {
  const db = getDb();
  const endpoint = `POST /api/v1/goods-receipts/${grnId}/post`;
  const idempotency = typeof idempotencyKey === 'string'
    ? createIdempotencyContext(idempotencyKey, endpoint, null, userId)
    : idempotencyKey;

  try {
    return await db.transaction(async (tx) => {
      // 1. Lock GRN first so concurrent retries with the same Idempotency-Key serialize cleanly (C-03)
    const [grn] = await tx.select().from(schema.goodsReceipts)
      .where(and(eq(schema.goodsReceipts.id, grnId), eq(schema.goodsReceipts.organizationId, orgId)))
      .for('update');
    if (!grn) return fail(404, 'NOT_FOUND', 'GRN not found');

    const cachedReceipt = await getIdempotencyReplay(tx, orgId, idempotency, parsePostedGoodsReceipt);
    if (cachedReceipt) return ok(cachedReceipt);

    if (grn.status !== 'recorded') return fail(409, 'INVALID_STATE_TRANSITION', 'Only recorded GRNs can be posted');

    // 2. Lock PO (prevent concurrent cancel)
    const [po] = await tx.select().from(schema.purchaseOrders)
      .where(and(eq(schema.purchaseOrders.id, grn.purchaseOrderId), eq(schema.purchaseOrders.organizationId, orgId)))
      .for('update');
    if (!po) return fail(404, 'NOT_FOUND', 'PO not found');
    if (!['approved', 'partially_received'].includes(po.status)) {
      return fail(409, 'INVALID_STATE_TRANSITION', 'PO is not in a receivable state');
    }

    // 3. Lock PO Items (sorted by ID to prevent deadlock) and validate BR-042
    const grItems = await tx.select().from(schema.goodsReceiptItems)
      .where(eq(schema.goodsReceiptItems.goodsReceiptId, grn.id));
    const poItems = await tx.select().from(schema.purchaseOrderItems)
      .where(and(eq(schema.purchaseOrderItems.organizationId, orgId), eq(schema.purchaseOrderItems.purchaseOrderId, po.id)))
      .orderBy(schema.purchaseOrderItems.id)
      .for('update');
    const poItemsById = new Map(poItems.map((item) => [item.id, item]));

    const totalsByPoi = new Map<string, bigint>();
    for (const grItem of grItems) {
      const poi = poItemsById.get(grItem.purchaseOrderItemId);
      if (!poi) return fail(404, 'NOT_FOUND', 'PO item not found');
      totalsByPoi.set(poi.id, (totalsByPoi.get(poi.id) ?? 0n) + parseMilliUnits(grItem.quantity || '0'));
    }

    for (const [poiId, newTotal] of totalsByPoi.entries()) {
      const poi = poItemsById.get(poiId)!;
      const currentReceived = parseMilliUnits(poi.receivedQuantity || '0');
      const ordered = parseMilliUnits(poi.quantity);

      if (currentReceived + newTotal > ordered) {
        return fail(409, 'OVER_RECEIVE_REJECTED', `Over-receipt for product ${poi.productId}: ${milliUnitsToDecimal(currentReceived + newTotal)} > ${milliUnitsToDecimal(ordered)}`);
      }
    }

    // 4. Process stock (good/sellable quantity only; damaged goods are excluded from on-hand stock) and update PO items
    const stockPostings: StockPosting[] = [];
    for (const grItem of grItems) {
      const poi = poItemsById.get(grItem.purchaseOrderItemId)!;
      const totalMilli = parseMilliUnits(grItem.quantity || '0');
      const dmgMilli = parseMilliUnits(grItem.damagedQuantity || '0');
      const goodMilli = totalMilli - dmgMilli;

      if (goodMilli > 0n) {
        stockPostings.push({
          organizationId: orgId,
          warehouseId: grn.warehouseId,
          productId: poi.productId,
          delta: milliUnitsToDecimal(goodMilli),
          unitCost: poi.unitCost,
          movementType: 'receipt',
          referenceType: 'goods_receipt',
          referenceId: grn.id,
          createdBy: userId,
        });
      }
      if (dmgMilli > 0n) {
        await tx.insert(schema.quarantineRecords).values({
          organizationId: orgId,
          goodsReceiptId: grn.id,
          warehouseId: grn.warehouseId,
          productId: poi.productId,
          quantity: milliUnitsToDecimal(dmgMilli),
          status: 'open',
          notes: `Damaged on GRN ${grn.documentNo}`,
        });
      }
    }
    await postStockMovements(stockPostings, tx);

    for (const [poiId, sumTotal] of totalsByPoi.entries()) {
      if (sumTotal > 0n) {
        await tx.update(schema.purchaseOrderItems)
          .set({ receivedQuantity: sql`CAST(COALESCE(${schema.purchaseOrderItems.receivedQuantity}, '0') AS NUMERIC) + ${milliUnitsToDecimal(sumTotal)}::numeric` })
          .where(eq(schema.purchaseOrderItems.id, poiId));
      }
    }

    // 5. Update PO status (BR-050)
    const allPoi = await tx.query.purchaseOrderItems.findMany({
      where: and(eq(schema.purchaseOrderItems.purchaseOrderId, po.id), eq(schema.purchaseOrderItems.organizationId, orgId)),
    });
    const fullyReceived = allPoi.every(p => parseMilliUnits(p.receivedQuantity || '0') >= parseMilliUnits(p.quantity));
    const hasReceived = allPoi.some(p => parseMilliUnits(p.receivedQuantity || '0') > 0n);
    
    const newPoStatus = fullyReceived ? 'fully_received' : (hasReceived ? 'partially_received' : 'approved');
    await tx.update(schema.purchaseOrders)
      .set({ status: newPoStatus })
      .where(eq(schema.purchaseOrders.id, po.id));

    // 6. Update GRN status
    const [postedGrn] = await tx.update(schema.goodsReceipts)
      .set({ status: 'posted', receivedBy: userId, receivedAt: new Date() })
      .where(eq(schema.goodsReceipts.id, grn.id))
      .returning();

    await auditService.log({
      organizationId: orgId,
      userId,
      action: 'GOODS_RECEIPT_POSTED',
      entityType: 'goods_receipt',
      entityId: grn.id,
      metadata: { docNo: grn.documentNo, poId: po.id, status: newPoStatus },
    }, tx);

    if (!postedGrn) return fail(500, 'INTERNAL_ERROR', 'Failed to post GRN');

    await saveIdempotencyResponse(tx, orgId, idempotency, postedGrn);

    return ok(postedGrn);
  });
  } catch (err) {
    if (err instanceof IdempotencyRaceError && idempotency) {
      try {
        return ok(await resolveIdempotencyRace(orgId, idempotency, parsePostedGoodsReceipt));
      } catch (raceError) {
        if (raceError instanceof IdempotencyError) {
          return fail(raceError.status, raceError.code, raceError.message);
        }
        throw raceError;
      }
    }
    if (err instanceof IdempotencyError) return fail(err.status, err.code, err.message);
    if (err instanceof InactiveProductError || err instanceof InactiveWarehouseError) {
      return fail(409, 'CONFLICT', err.message);
    }
    throw err;
  }
}

export async function listGoodsReceipts(
  orgId: string,
  query: { poId?: string; warehouseId?: string; page?: number; limit?: number; allowedWarehouseIds?: ReadonlySet<string> | null },
): Promise<Result<{ items: GoodsReceiptRow[]; total: number }>> {
  const db = getDb();
  const page = Math.max(1, query.page || 1);
  const limit = Math.min(100, Math.max(1, query.limit || 20));
  const offset = (page - 1) * limit;

  const where: SQL[] = [];
  if (query.poId) where.push(eq(schema.goodsReceipts.purchaseOrderId, query.poId));
  if (query.warehouseId) where.push(eq(schema.goodsReceipts.warehouseId, query.warehouseId));
  if (query.allowedWarehouseIds !== undefined && query.allowedWarehouseIds !== null) {
    if (query.allowedWarehouseIds.size === 0) {
      where.push(sql`false`);
    } else {
      where.push(inArray(schema.goodsReceipts.warehouseId, Array.from(query.allowedWarehouseIds)));
    }
  }
  where.push(eq(schema.goodsReceipts.organizationId, orgId));

  const result = await db.transaction(async (tx) => {
    const [totalRows] = await tx.select({ count: count() }).from(schema.goodsReceipts).where(and(...where));
    if (!totalRows) return fail(500, 'INTERNAL_ERROR', 'Failed to count GRNs');
    const rows = await tx.select().from(schema.goodsReceipts).where(and(...where)).limit(limit).offset(offset).orderBy(desc(schema.goodsReceipts.receivedAt));
    return ok({ rows, total: totalRows.count });
  });

  if (!result.ok) return result;
  return ok({ items: result.value.rows, total: result.value.total });
}

export async function getGoodsReceipt(orgId: string, id: string): Promise<Result<{ grn: GoodsReceiptRow; items: GoodsReceiptItemRow[] }>> {
  const db = getDb();
  const grn = await db.query.goodsReceipts.findFirst({
    where: and(eq(schema.goodsReceipts.id, id), eq(schema.goodsReceipts.organizationId, orgId)),
  });
  if (!grn) return fail(404, 'NOT_FOUND', 'GRN not found');

  const items = await db.query.goodsReceiptItems.findMany({
    where: and(eq(schema.goodsReceiptItems.goodsReceiptId, id), eq(schema.goodsReceiptItems.organizationId, orgId)),
  });

  return ok({ grn, items });
}

export async function cancelGoodsReceipt(
  orgId: string,
  userId: string,
  grnId: string,
  idempotency?: IdempotencyContext,
): Promise<Result<GoodsReceiptRow>> {
  const db = getDb();
  const context = idempotency ?? undefined;
  try {
    return await db.transaction(async (tx) => {
    const [grn] = await tx.select().from(schema.goodsReceipts)
      .where(and(eq(schema.goodsReceipts.id, grnId), eq(schema.goodsReceipts.organizationId, orgId)))
      .for('update');
    if (!grn) return fail(404, 'NOT_FOUND', 'GRN not found');
    const cached = await getIdempotencyReplay(
      tx,
      orgId,
      context,
      (body) => parseCachedRow<GoodsReceiptRow>(body, orgId, ['receivedAt']),
    );
    if (cached) return ok(cached);
    if (grn.status !== 'recorded') return fail(409, 'INVALID_STATE_TRANSITION', 'Only recorded GRNs can be cancelled');
    
    const [cancelledGrn] = await tx.update(schema.goodsReceipts)
      .set({ status: 'cancelled' })
      .where(eq(schema.goodsReceipts.id, grn.id))
      .returning();

    await auditService.log({
      organizationId: orgId,
      userId,
      action: 'GOODS_RECEIPT_CANCELLED',
      entityType: 'goods_receipt',
      entityId: grn.id,
      metadata: { docNo: grn.documentNo },
    }, tx);

    if (!cancelledGrn) return fail(500, 'INTERNAL_ERROR', 'Failed to cancel GRN');
    await saveIdempotencyResponse(tx, orgId, context, cancelledGrn);
    return ok(cancelledGrn);
  });
  } catch (err) {
    if (err instanceof IdempotencyRaceError && context) {
      try {
        return ok(await resolveIdempotencyRace(
          orgId,
          context,
          (body) => parseCachedRow<GoodsReceiptRow>(body, orgId, ['receivedAt']),
        ));
      } catch (raceError) {
        if (raceError instanceof IdempotencyError) {
          return fail(raceError.status, raceError.code, raceError.message);
        }
        throw raceError;
      }
    }
    if (err instanceof IdempotencyError) return fail(err.status, err.code, err.message);
    throw err;
  }
}