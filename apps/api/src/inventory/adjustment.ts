import { getDb, schema } from '@stockflow/database';
import { eq, and } from 'drizzle-orm';
import { CounterService } from './counter.js';
import { AuditService } from './audit.js';
import { lockActiveProduct } from './stock.js';

const audit = new AuditService();

export class AdjustmentService {
  static async create(organizationId: string, userId: string, data: {
    warehouseId: string;
    reason: string;
    items: Array<{ productId: string; quantityChange: string; reason: string }>;
  }) {
    const db = getDb();
    return await db.transaction(async (tx) => {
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

  static async post(id: string, userId: string, organizationId: string) {
    const db = getDb();
    return await db.transaction(async (tx) => {
      const [adj] = await tx.select().from(schema.inventoryAdjustments).where(eq(schema.inventoryAdjustments.id, id)).limit(1);
      if (!adj) throw new Error('Adjustment not found');
      if (adj.organizationId !== organizationId) throw new Error('Adjustment not found');
      if (adj.status !== 'draft') throw new Error('Adjustment is already posted or cancelled');

      const items = await tx.select().from(schema.inventoryAdjustmentItems).where(eq(schema.inventoryAdjustmentItems.adjustmentId, id));
      
      const docNo = await CounterService.increment(tx, organizationId, 'ADJ', new Date().getFullYear());

      for (const item of items) {
        await lockActiveProduct(tx, organizationId, item.productId);

        const balance = await tx.select().from(schema.stockBalances)
          .where(and(eq(schema.stockBalances.warehouseId, adj.warehouseId), eq(schema.stockBalances.productId, item.productId)))
          .limit(1);

        const currentQty = parseFloat(balance[0]?.quantity || '0');
        const change = parseFloat(item.quantityChange);
        const newQty = currentQty + change;

        if (newQty < 0) throw new Error(`Insufficient stock for product ${item.productId}`);

        if (balance.length === 0) {
          await tx.insert(schema.stockBalances).values({
            organizationId,
            warehouseId: adj.warehouseId,
            productId: item.productId,
            quantity: newQty.toFixed(3),
          });
        } else {
          await tx.update(schema.stockBalances)
            .set({ quantity: newQty.toFixed(3) })
            .where(and(eq(schema.stockBalances.warehouseId, adj.warehouseId), eq(schema.stockBalances.productId, item.productId)));
        }

        await tx.insert(schema.stockMovements).values({
          organizationId,
          warehouseId: adj.warehouseId,
          productId: item.productId,
          quantity: item.quantityChange,
          movementType: 'adjustment',
          referenceType: 'inventory_adjustment',
          referenceId: adj.id,
          createdBy: userId,
        });
      }

      const [updatedAdj] = await tx.update(schema.inventoryAdjustments)
        .set({ status: 'posted', documentNo: docNo, approvedBy: userId, postedAt: new Date() })
        .where(eq(schema.inventoryAdjustments.id, id))
        .returning();

      await audit.log({
        organizationId,
        userId,
        action: 'ADJUSTMENT_POSTED',
        entityType: 'inventory_adjustment',
        entityId: id,
        metadata: { documentNo: docNo },
      }, tx);

      return updatedAdj;
    });
  }
}
