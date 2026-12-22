import { getDb, schema } from '@stockflow/database';
import { eq, and, inArray } from 'drizzle-orm';
import { CounterService } from './counter.js';
import {
  InactiveWarehouseError,
  postStockMovements,
  type StockPosting,
} from './stock.js';
import { AuditService } from './audit.js';
import { parseMilliUnits } from './quantity.js';
import {
  getIdempotencyReplay,
  IdempotencyRaceError,
  parseCachedRow,
  resolveIdempotencyRace,
  saveIdempotencyResponse,
  type IdempotencyContext,
} from '../idempotency.js';

export class TransferError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export class TransferService {
  private static audit = new AuditService();

  static async create(organizationId: string, userId: string, data: {
    sourceWarehouseId: string;
    destinationWarehouseId: string;
    items: Array<{ productId: string; quantity: string; unitId: string }>;
  }) {
    if (data.sourceWarehouseId === data.destinationWarehouseId) {
      throw new TransferError(400, 'SAME_WAREHOUSE_NOT_ALLOWED', 'Source and destination warehouses must be different');
    }
    if (data.items.length === 0) {
      throw new TransferError(400, 'VALIDATION_ERROR', 'Transfer must include at least one item');
    }
    for (const item of data.items) {
      let milli: bigint;
      try {
        milli = parseMilliUnits(item.quantity);
      } catch {
        throw new TransferError(400, 'VALIDATION_ERROR', 'Transfer quantity must fit NUMERIC(18,3) and have up to 3 decimal places');
      }
      if (milli <= 0n) {
        throw new TransferError(400, 'VALIDATION_ERROR', 'Transfer item quantity must be positive');
      }
    }

    const db = getDb();
    return await db.transaction(async (tx) => {
      const [srcWh] = await tx
        .select({ id: schema.warehouses.id, isActive: schema.warehouses.isActive })
        .from(schema.warehouses)
        .where(and(eq(schema.warehouses.id, data.sourceWarehouseId), eq(schema.warehouses.organizationId, organizationId)))
        .limit(1);
      if (!srcWh) throw new TransferError(404, 'NOT_FOUND', 'Source warehouse not found');
      if (!srcWh.isActive) throw new TransferError(409, 'CONFLICT', 'Source warehouse is inactive');

      const [dstWh] = await tx
        .select({ id: schema.warehouses.id, isActive: schema.warehouses.isActive })
        .from(schema.warehouses)
        .where(and(eq(schema.warehouses.id, data.destinationWarehouseId), eq(schema.warehouses.organizationId, organizationId)))
        .limit(1);
      if (!dstWh) throw new TransferError(404, 'NOT_FOUND', 'Destination warehouse not found');
      if (!dstWh.isActive) throw new TransferError(409, 'CONFLICT', 'Destination warehouse is inactive');

      const productIds = [...new Set(data.items.map((i) => i.productId))];
      const foundProducts = await tx
        .select({ id: schema.products.id, status: schema.products.status, unitId: schema.products.unitId })
        .from(schema.products)
        .where(and(eq(schema.products.organizationId, organizationId), inArray(schema.products.id, productIds)));
      if (foundProducts.length !== productIds.length) {
        throw new TransferError(404, 'NOT_FOUND', 'Product not found');
      }
      if (foundProducts.some((p) => p.status !== 'active')) {
        throw new TransferError(409, 'CONFLICT', 'One or more products are inactive');
      }
      // Validate tenant ownership of every unitId (F22)
      const unitIds = [...new Set(data.items.map((i) => i.unitId))];
      const foundUnits = await tx
        .select({ id: schema.productUnits.id })
        .from(schema.productUnits)
        .where(and(eq(schema.productUnits.organizationId, organizationId), inArray(schema.productUnits.id, unitIds)));
      if (foundUnits.length !== unitIds.length) {
        throw new TransferError(404, 'NOT_FOUND', 'Unit not found');
      }

      const productById = new Map(foundProducts.map((product) => [product.id, product]));
      if (data.items.some((item) => productById.get(item.productId)?.unitId !== item.unitId)) {
        throw new TransferError(400, 'UNIT_MISMATCH', 'Transfer unit must match the product unit');
      }

      const [transfer] = await tx.insert(schema.stockTransfers).values({
        organizationId,
        sourceWarehouseId: data.sourceWarehouseId,
        destinationWarehouseId: data.destinationWarehouseId,
        createdBy: userId,
        documentNo: `DRAFT-${crypto.randomUUID()}`,
        status: 'draft',
      }).returning();

      if (!transfer) throw new Error('Failed to create transfer');

      for (const item of data.items) {
        await tx.insert(schema.stockTransferItems).values({
          organizationId,
          stockTransferId: transfer.id,
          productId: item.productId,
          quantity: item.quantity,
          unitId: item.unitId,
        });
      }

      await this.audit.log({
        organizationId,
        userId,
        action: 'TRANSFER_DRAFT_CREATED',
        entityType: 'stock_transfer',
        entityId: transfer.id,
        metadata: { documentNo: transfer.documentNo },
      }, tx);

      return transfer;
    });
  }

  static async dispatch(id: string, userId: string, organizationId: string, idempotency?: IdempotencyContext) {
    const db = getDb();
    try {
      return await db.transaction(async (tx) => {
      const [transfer] = await tx.select().from(schema.stockTransfers)
        .where(and(eq(schema.stockTransfers.id, id), eq(schema.stockTransfers.organizationId, organizationId)))
        .limit(1)
        .for('update');

      if (!transfer) throw new TransferError(404, 'NOT_FOUND', 'Transfer not found');
      const cached = await getIdempotencyReplay(
        tx,
        organizationId,
        idempotency,
        (body) => parseCachedRow<typeof schema.stockTransfers.$inferSelect>(body, organizationId, ['createdAt', 'updatedAt', 'dispatchedAt', 'receivedAt']),
      );
      if (cached) return cached;
      if (transfer.status !== 'draft' && transfer.status !== 'approved') {
        throw new TransferError(400, 'INVALID_STATE', 'Only draft or approved transfers can be dispatched');
      }

      // Check destination state here; postStockMovements locks both warehouses
      // after all product locks, preserving the stock lock order (F10).
      const [dstWh] = await tx
        .select({ id: schema.warehouses.id, isActive: schema.warehouses.isActive })
        .from(schema.warehouses)
        .where(
          and(
            eq(schema.warehouses.id, transfer.destinationWarehouseId),
            eq(schema.warehouses.organizationId, organizationId),
          ),
        )
        .limit(1);
      if (!dstWh || !dstWh.isActive) {
        throw new TransferError(409, 'CONFLICT', 'Destination warehouse is inactive');
      }

      const items = (await tx.select().from(schema.stockTransferItems).where(eq(schema.stockTransferItems.stockTransferId, id)))
        .sort((a, b) => a.productId.localeCompare(b.productId) || a.unitId.localeCompare(b.unitId));
      const docNo = await CounterService.increment(tx, organizationId, 'TRF', new Date().getFullYear());

      const postings: StockPosting[] = items.map((item) => ({
        organizationId,
        warehouseId: transfer.sourceWarehouseId,
        productId: item.productId,
        delta: `-${item.quantity}`,
        movementType: 'transfer_out',
        referenceType: 'stock_transfer',
        referenceId: transfer.id,
        createdBy: userId,
      }));
      try {
        await postStockMovements(postings, tx, {
          additionalWarehouseIds: [transfer.destinationWarehouseId],
        });
      } catch (error) {
        if (
          error instanceof InactiveWarehouseError
          && error.warehouseId === transfer.destinationWarehouseId
        ) {
          throw new TransferError(409, 'CONFLICT', 'Destination warehouse is inactive');
        }
        throw error;
      }

      const [updated] = await tx.update(schema.stockTransfers)
        .set({ 
          status: 'dispatched', 
          documentNo: docNo, 
          dispatchedAt: new Date() 
        })
        .where(eq(schema.stockTransfers.id, id))
        .returning();
      if (!updated) throw new TransferError(500, 'INTERNAL_ERROR', 'Failed to dispatch transfer');

      await tx.insert(schema.stockTransferEvents).values({
        organizationId,
        stockTransferId: transfer.id,
        eventType: 'dispatched',
        payload: { dispatchedBy: userId, docNo },
        createdBy: userId,
      });

      await this.audit.log({
        organizationId,
        userId,
        action: 'TRANSFER_DISPATCHED',
        entityType: 'stock_transfer',
        entityId: transfer.id,
        metadata: { documentNo: docNo },
      }, tx);

      await saveIdempotencyResponse(tx, organizationId, idempotency, updated);
      return updated;
      });
    } catch (error) {
      if (error instanceof IdempotencyRaceError && idempotency) {
        return resolveIdempotencyRace(
          organizationId,
          idempotency,
          (body) => parseCachedRow<typeof schema.stockTransfers.$inferSelect>(body, organizationId, ['createdAt', 'updatedAt', 'dispatchedAt', 'receivedAt']),
        );
      }
      throw error;
    }
  }

  static async receive(id: string, userId: string, organizationId: string, idempotency?: IdempotencyContext) {
    const db = getDb();
    try {
      return await db.transaction(async (tx) => {
      const [transfer] = await tx.select().from(schema.stockTransfers)
        .where(and(eq(schema.stockTransfers.id, id), eq(schema.stockTransfers.organizationId, organizationId)))
        .limit(1)
        .for('update');

      if (!transfer) throw new TransferError(404, 'NOT_FOUND', 'Transfer not found');
      const cached = await getIdempotencyReplay(
        tx,
        organizationId,
        idempotency,
        (body) => parseCachedRow<typeof schema.stockTransfers.$inferSelect>(body, organizationId, ['createdAt', 'updatedAt', 'dispatchedAt', 'receivedAt']),
      );
      if (cached) return cached;
      if (transfer.status !== 'dispatched') throw new TransferError(400, 'INVALID_STATE', 'Only dispatched transfers can be received');

      const items = (await tx.select().from(schema.stockTransferItems).where(eq(schema.stockTransferItems.stockTransferId, id)))
        .sort((a, b) => a.productId.localeCompare(b.productId) || a.unitId.localeCompare(b.unitId));

      const dispatchedMovements = await tx
        .select({
          productId: schema.stockMovements.productId,
          unitCost: schema.stockMovements.unitCost,
        })
        .from(schema.stockMovements)
        .where(and(
          eq(schema.stockMovements.organizationId, organizationId),
          eq(schema.stockMovements.referenceType, 'stock_transfer'),
          eq(schema.stockMovements.referenceId, transfer.id),
          eq(schema.stockMovements.movementType, 'transfer_out'),
        ));
      const dispatchedCosts = new Map(
        dispatchedMovements.map((movement) => [movement.productId, movement.unitCost]),
      );
      if (items.some((item) => !dispatchedCosts.has(item.productId))) {
        throw new TransferError(409, 'COST_BASIS_UNAVAILABLE', 'Transfer dispatch stock movements are missing');
      }
      const legacyProductIds = [...new Set(
        items
          .filter((item) => dispatchedCosts.get(item.productId) == null)
          .map((item) => item.productId),
      )];
      const legacyProducts = legacyProductIds.length > 0
        ? await tx
          .select({ id: schema.products.id, unitCost: schema.products.unitCost })
          .from(schema.products)
          .where(and(
            eq(schema.products.organizationId, organizationId),
            inArray(schema.products.id, legacyProductIds),
          ))
        : [];
      const legacyCosts = new Map(legacyProducts.map((product) => [product.id, product.unitCost]));

      const postings: StockPosting[] = items.map((item) => {
        const unitCost = dispatchedCosts.get(item.productId) ?? legacyCosts.get(item.productId);
        if (unitCost === undefined) {
          throw new TransferError(409, 'COST_BASIS_UNAVAILABLE', 'Transfer dispatch cost is unavailable');
        }
        return {
          organizationId,
          warehouseId: transfer.destinationWarehouseId,
          productId: item.productId,
          delta: item.quantity,
          unitCost,
          movementType: 'transfer_in',
          referenceType: 'stock_transfer',
          referenceId: transfer.id,
          createdBy: userId,
        };
      });
      await postStockMovements(postings, tx);

      const [updated] = await tx.update(schema.stockTransfers)
        .set({ 
          status: 'received', 
          receivedAt: new Date() 
        })
        .where(eq(schema.stockTransfers.id, id))
        .returning();
      if (!updated) throw new TransferError(500, 'INTERNAL_ERROR', 'Failed to receive transfer');

      await tx.insert(schema.stockTransferEvents).values({
        organizationId,
        stockTransferId: transfer.id,
        eventType: 'received',
        payload: { receivedBy: userId },
        createdBy: userId,
      });

      await this.audit.log({
        organizationId,
        userId,
        action: 'TRANSFER_RECEIVED',
        entityType: 'stock_transfer',
        entityId: transfer.id,
        metadata: { documentNo: transfer.documentNo },
      }, tx);

      await saveIdempotencyResponse(tx, organizationId, idempotency, updated);
      return updated;
      });
    } catch (error) {
      if (error instanceof IdempotencyRaceError && idempotency) {
        return resolveIdempotencyRace(
          organizationId,
          idempotency,
          (body) => parseCachedRow<typeof schema.stockTransfers.$inferSelect>(body, organizationId, ['createdAt', 'updatedAt', 'dispatchedAt', 'receivedAt']),
        );
      }
      throw error;
    }
  }

  static async cancel(id: string, userId: string, organizationId: string, idempotency?: IdempotencyContext) {
    const db = getDb();
    try {
      return await db.transaction(async (tx) => {
      const [transfer] = await tx.select().from(schema.stockTransfers)
        .where(and(eq(schema.stockTransfers.id, id), eq(schema.stockTransfers.organizationId, organizationId)))
        .limit(1)
        .for('update');

      if (!transfer) throw new TransferError(404, 'NOT_FOUND', 'Transfer not found');
      const cached = await getIdempotencyReplay(
        tx,
        organizationId,
        idempotency,
        (body) => parseCachedRow<typeof schema.stockTransfers.$inferSelect>(body, organizationId, ['createdAt', 'updatedAt', 'dispatchedAt', 'receivedAt']),
      );
      if (cached) return cached;
      if (transfer.status !== 'draft' && transfer.status !== 'submitted' && transfer.status !== 'approved') {
        throw new TransferError(409, 'INVALID_STATE_TRANSITION', 'Only draft, submitted, or approved transfers can be cancelled');
      }

      const [updated] = await tx.update(schema.stockTransfers)
        .set({
          status: 'cancelled',
          updatedAt: new Date(),
        })
        .where(eq(schema.stockTransfers.id, id))
        .returning();
      if (!updated) throw new TransferError(500, 'INTERNAL_ERROR', 'Failed to cancel transfer');

      await tx.insert(schema.stockTransferEvents).values({
        organizationId,
        stockTransferId: transfer.id,
        eventType: 'cancelled',
        payload: { cancelledBy: userId },
        createdBy: userId,
      });

      await this.audit.log({
        organizationId,
        userId,
        action: 'TRANSFER_CANCELLED',
        entityType: 'stock_transfer',
        entityId: transfer.id,
        metadata: { documentNo: transfer.documentNo },
      }, tx);

      await saveIdempotencyResponse(tx, organizationId, idempotency, updated);
      return updated;
      });
    } catch (error) {
      if (error instanceof IdempotencyRaceError && idempotency) {
        return resolveIdempotencyRace(
          organizationId,
          idempotency,
          (body) => parseCachedRow<typeof schema.stockTransfers.$inferSelect>(body, organizationId, ['createdAt', 'updatedAt', 'dispatchedAt', 'receivedAt']),
        );
      }
      throw error;
    }
  }

  static async submit(id: string, userId: string, organizationId: string) {
    return getDb().transaction(async (tx) => {
      const [transfer] = await tx
        .select()
        .from(schema.stockTransfers)
        .where(and(eq(schema.stockTransfers.id, id), eq(schema.stockTransfers.organizationId, organizationId)))
        .limit(1)
        .for('update');
      if (!transfer) throw new TransferError(404, 'NOT_FOUND', 'Transfer not found');
      if (transfer.status !== 'draft') throw new TransferError(409, 'INVALID_STATE_TRANSITION', 'Only draft transfers can be submitted');
      if (transfer.createdBy !== userId) throw new TransferError(403, 'FORBIDDEN', 'Only the creator can submit this transfer');

      const [updated] = await tx
        .update(schema.stockTransfers)
        .set({ status: 'submitted', updatedAt: new Date() })
        .where(eq(schema.stockTransfers.id, id))
        .returning();

      await tx.insert(schema.stockTransferEvents).values({
        organizationId,
        stockTransferId: transfer.id,
        eventType: 'submitted',
        payload: { submittedBy: userId },
        createdBy: userId,
      });

      await this.audit.log({
        organizationId,
        userId,
        action: 'TRANSFER_SUBMITTED',
        entityType: 'stock_transfer',
        entityId: transfer.id,
        metadata: { documentNo: transfer.documentNo },
      }, tx);

      return updated!;
    });
  }

  static async approve(id: string, userId: string, organizationId: string) {
    return getDb().transaction(async (tx) => {
      const [transfer] = await tx
        .select()
        .from(schema.stockTransfers)
        .where(and(eq(schema.stockTransfers.id, id), eq(schema.stockTransfers.organizationId, organizationId)))
        .limit(1)
        .for('update');
      if (!transfer) throw new TransferError(404, 'NOT_FOUND', 'Transfer not found');
      if (transfer.status !== 'submitted') throw new TransferError(409, 'INVALID_STATE_TRANSITION', 'Only submitted transfers can be approved');
      if (transfer.createdBy === userId) throw new TransferError(409, 'SELF_APPROVAL_BLOCKED', 'Creator cannot approve their own transfer');

      const [updated] = await tx
        .update(schema.stockTransfers)
        .set({ status: 'approved', updatedAt: new Date() })
        .where(eq(schema.stockTransfers.id, id))
        .returning();

      await tx.insert(schema.stockTransferEvents).values({
        organizationId,
        stockTransferId: transfer.id,
        eventType: 'approved',
        payload: { approvedBy: userId },
        createdBy: userId,
      });

      await this.audit.log({
        organizationId,
        userId,
        action: 'TRANSFER_APPROVED',
        entityType: 'stock_transfer',
        entityId: transfer.id,
        metadata: { documentNo: transfer.documentNo },
      }, tx);

      return updated!;
    });
  }

  static async reject(id: string, userId: string, organizationId: string, reason: string) {
    if (!reason.trim()) throw new TransferError(422, 'VALIDATION_ERROR', 'Rejection reason is required');
    return getDb().transaction(async (tx) => {
      const [transfer] = await tx
        .select()
        .from(schema.stockTransfers)
        .where(and(eq(schema.stockTransfers.id, id), eq(schema.stockTransfers.organizationId, organizationId)))
        .limit(1)
        .for('update');
      if (!transfer) throw new TransferError(404, 'NOT_FOUND', 'Transfer not found');
      if (transfer.status !== 'submitted') throw new TransferError(409, 'INVALID_STATE_TRANSITION', 'Only submitted transfers can be rejected');

      const [updated] = await tx
        .update(schema.stockTransfers)
        .set({ status: 'rejected', updatedAt: new Date() })
        .where(eq(schema.stockTransfers.id, id))
        .returning();

      await tx.insert(schema.stockTransferEvents).values({
        organizationId,
        stockTransferId: transfer.id,
        eventType: 'rejected',
        payload: { rejectedBy: userId, reason: reason.trim() },
        createdBy: userId,
      });

      await this.audit.log({
        organizationId,
        userId,
        action: 'TRANSFER_REJECTED',
        entityType: 'stock_transfer',
        entityId: transfer.id,
        metadata: { documentNo: transfer.documentNo, reason: reason.trim() },
      }, tx);

      return updated!;
    });
  }
}
