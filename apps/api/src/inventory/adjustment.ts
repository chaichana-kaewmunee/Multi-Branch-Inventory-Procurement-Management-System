import { getDb, schema } from '@stockflow/database';
import { eq, and, inArray } from 'drizzle-orm';
import { CounterService } from './counter.js';
import { AuditService } from './audit.js';
import { postStockMovements } from './stock.js';
import { parseMilliUnits } from './quantity.js';
import {
  getIdempotencyReplay,
  IdempotencyRaceError,
  parseCachedRow,
  resolveIdempotencyRace,
  saveIdempotencyResponse,
  type IdempotencyContext,
} from '../idempotency.js';

const audit = new AuditService();

const SIGNED_DECIMAL = /^-?\d+(\.\d{1,3})?$/;

export class AdjustmentService {
  static async create(organizationId: string, userId: string, data: {
    warehouseId: string;
    reason: string;
    items: Array<{ productId: string; quantityChange: string; reason: string }>;
  }) {
    if (data.items.length === 0) {
      throw new Error('Adjustment must include at least one item');
    }
    for (const item of data.items) {
      const qty = String(item.quantityChange).trim();
      if (!SIGNED_DECIMAL.test(qty)) {
        throw new Error('quantityChange must be a non-zero decimal with up to 3 places');
      }
      const milli = parseMilliUnits(qty.replace(/^-/, ''));
      if (milli === 0n) {
        throw new Error('quantityChange must be a non-zero decimal with up to 3 places');
      }
    }
    const db = getDb();
    return await db.transaction(async (tx) => {
      const [wh] = await tx
        .select({ id: schema.warehouses.id, isActive: schema.warehouses.isActive })
        .from(schema.warehouses)
        .where(and(eq(schema.warehouses.id, data.warehouseId), eq(schema.warehouses.organizationId, organizationId)))
        .limit(1);
      if (!wh) throw new Error('Warehouse not found');
      if (!wh.isActive) throw new Error('Warehouse is inactive');

      const productIds = [...new Set(data.items.map((i) => i.productId))];
      if (productIds.length > 0) {
        const foundProducts = await tx
          .select({ id: schema.products.id, status: schema.products.status })
          .from(schema.products)
          .where(and(eq(schema.products.organizationId, organizationId), inArray(schema.products.id, productIds)));
        if (foundProducts.length !== productIds.length) {
          throw new Error('Product not found');
        }
        if (foundProducts.some((p) => p.status !== 'active')) {
          throw new Error('Product is inactive');
        }
      }

      const [adj] = await tx.insert(schema.inventoryAdjustments).values({
        organizationId,
        warehouseId: data.warehouseId,
        reason: data.reason,
        createdBy: userId,
        documentNo: `DRAFT-${crypto.randomUUID()}`,
        status: 'draft',
      }).returning();

      if (!adj) throw new Error('Failed to create adjustment');

      for (const item of data.items) {
        await tx.insert(schema.inventoryAdjustmentItems).values({
          organizationId,
          adjustmentId: adj.id,
          productId: item.productId,
          quantityChange: item.quantityChange,
          reason: item.reason,
        });
      }

      await audit.log({
        organizationId,
        userId,
        action: 'ADJUSTMENT_DRAFT_CREATED',
        entityType: 'inventory_adjustment',
        entityId: adj.id,
        metadata: { documentNo: adj.documentNo },
      }, tx);

      return adj;
    });
  }

  static async post(id: string, userId: string, organizationId: string, idempotency?: IdempotencyContext) {
    const db = getDb();
    try {
      return await db.transaction(async (tx) => {
      const [adj] = await tx
        .select()
        .from(schema.inventoryAdjustments)
        .where(and(eq(schema.inventoryAdjustments.id, id), eq(schema.inventoryAdjustments.organizationId, organizationId)))
        .limit(1)
        .for('update');
      if (!adj) throw new Error('Adjustment not found');
      const cached = await getIdempotencyReplay(
        tx,
        organizationId,
        idempotency,
        (body) => parseCachedRow<typeof schema.inventoryAdjustments.$inferSelect>(body, organizationId, ['createdAt', 'postedAt']),
      );
      if (cached) return cached;
      if (adj.status !== 'draft' && adj.status !== 'approved') {
        throw new Error('Adjustment is already posted or cancelled');
      }
      if (adj.createdBy === userId) throw new Error('Creator cannot post their own adjustment');

      const items = await tx
        .select()
        .from(schema.inventoryAdjustmentItems)
        .where(
          and(
            eq(schema.inventoryAdjustmentItems.adjustmentId, id),
            eq(schema.inventoryAdjustmentItems.organizationId, organizationId),
          ),
        );

      const docNo = await CounterService.increment(tx, organizationId, 'ADJ', new Date().getFullYear());

      await postStockMovements(
        items.map((item) => ({
          organizationId,
          warehouseId: adj.warehouseId,
          productId: item.productId,
          delta: item.quantityChange,
          movementType: 'adjustment',
          referenceType: 'inventory_adjustment',
          referenceId: adj.id,
          createdBy: userId,
        })),
        tx,
      );

      const [updatedAdj] = await tx.update(schema.inventoryAdjustments)
        .set({ status: 'posted', documentNo: docNo, approvedBy: userId, postedAt: new Date() })
        .where(eq(schema.inventoryAdjustments.id, id))
        .returning();
      if (!updatedAdj) throw new Error('Failed to post adjustment');

      await audit.log({
        organizationId,
        userId,
        action: 'ADJUSTMENT_POSTED',
        entityType: 'inventory_adjustment',
        entityId: id,
        metadata: { documentNo: docNo },
      }, tx);

      await saveIdempotencyResponse(tx, organizationId, idempotency, updatedAdj);
      return updatedAdj;
      });
    } catch (error) {
      if (error instanceof IdempotencyRaceError && idempotency) {
        return resolveIdempotencyRace(
          organizationId,
          idempotency,
          (body) => parseCachedRow<typeof schema.inventoryAdjustments.$inferSelect>(body, organizationId, ['createdAt', 'postedAt']),
        );
      }
      throw error;
    }
  }

  static async submit(id: string, userId: string, organizationId: string) {
    return getDb().transaction(async (tx) => {
      const [adj] = await tx
        .select()
        .from(schema.inventoryAdjustments)
        .where(and(eq(schema.inventoryAdjustments.id, id), eq(schema.inventoryAdjustments.organizationId, organizationId)))
        .limit(1)
        .for('update');
      if (!adj) throw new Error('Adjustment not found');
      if (adj.status !== 'draft') throw new Error('Only draft adjustments can be submitted');
      if (adj.createdBy !== userId) throw new Error('Only the creator can submit this adjustment');

      const [updated] = await tx
        .update(schema.inventoryAdjustments)
        .set({ status: 'submitted' })
        .where(eq(schema.inventoryAdjustments.id, id))
        .returning();

      await audit.log({
        organizationId,
        userId,
        action: 'ADJUSTMENT_SUBMITTED',
        entityType: 'inventory_adjustment',
        entityId: id,
        metadata: { documentNo: adj.documentNo },
      }, tx);

      return updated!;
    });
  }

  static async approve(id: string, userId: string, organizationId: string) {
    return getDb().transaction(async (tx) => {
      const [adj] = await tx
        .select()
        .from(schema.inventoryAdjustments)
        .where(and(eq(schema.inventoryAdjustments.id, id), eq(schema.inventoryAdjustments.organizationId, organizationId)))
        .limit(1)
        .for('update');
      if (!adj) throw new Error('Adjustment not found');
      if (adj.status !== 'submitted') throw new Error('Only submitted adjustments can be approved');
      if (adj.createdBy === userId) throw new Error('Creator cannot approve their own adjustment');

      const [updated] = await tx
        .update(schema.inventoryAdjustments)
        .set({ status: 'approved', approvedBy: userId })
        .where(eq(schema.inventoryAdjustments.id, id))
        .returning();

      await audit.log({
        organizationId,
        userId,
        action: 'ADJUSTMENT_APPROVED',
        entityType: 'inventory_adjustment',
        entityId: id,
        metadata: { documentNo: adj.documentNo },
      }, tx);

      return updated!;
    });
  }

  static async reject(id: string, userId: string, organizationId: string, reason: string) {
    if (!reason.trim()) throw new Error('Rejection reason is required');
    return getDb().transaction(async (tx) => {
      const [adj] = await tx
        .select()
        .from(schema.inventoryAdjustments)
        .where(and(eq(schema.inventoryAdjustments.id, id), eq(schema.inventoryAdjustments.organizationId, organizationId)))
        .limit(1)
        .for('update');
      if (!adj) throw new Error('Adjustment not found');
      if (adj.status !== 'submitted') throw new Error('Only submitted adjustments can be rejected');

      const [updated] = await tx
        .update(schema.inventoryAdjustments)
        .set({ status: 'rejected' })
        .where(eq(schema.inventoryAdjustments.id, id))
        .returning();

      await audit.log({
        organizationId,
        userId,
        action: 'ADJUSTMENT_REJECTED',
        entityType: 'inventory_adjustment',
        entityId: id,
        metadata: { documentNo: adj.documentNo, reason: reason.trim() },
      }, tx);

      return updated!;
    });
  }

  static async cancel(id: string, userId: string, organizationId: string) {
    return getDb().transaction(async (tx) => {
      const [adj] = await tx
        .select()
        .from(schema.inventoryAdjustments)
        .where(and(eq(schema.inventoryAdjustments.id, id), eq(schema.inventoryAdjustments.organizationId, organizationId)))
        .limit(1)
        .for('update');
      if (!adj) throw new Error('Adjustment not found');
      if (adj.status !== 'draft' && adj.status !== 'submitted') {
        throw new Error('Only draft or submitted adjustments can be cancelled');
      }

      const [updated] = await tx
        .update(schema.inventoryAdjustments)
        .set({ status: 'cancelled' })
        .where(eq(schema.inventoryAdjustments.id, id))
        .returning();

      await audit.log({
        organizationId,
        userId,
        action: 'ADJUSTMENT_CANCELLED',
        entityType: 'inventory_adjustment',
        entityId: id,
        metadata: { documentNo: adj.documentNo },
      }, tx);

      return updated!;
    });
  }
}
