import { getDb, schema } from '@stockflow/database';
import { eq, and } from 'drizzle-orm';
import { CounterService } from './counter.js';
import { postStockMovement } from './stock.js';
import { AuditService } from './audit.js';

export class TransferService {
  private static audit = new AuditService();

  static async create(organizationId: string, userId: string, data: {
    sourceWarehouseId: string;
    destinationWarehouseId: string;
    items: Array<{ productId: string; quantity: string; unitId: string }>;
  }) {
    const db = getDb();
    return await db.transaction(async (tx) => {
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

  static async dispatch(id: string, userId: string, organizationId: string) {
    const db = getDb();
    return await db.transaction(async (tx) => {
      const [transfer] = await tx.select().from(schema.stockTransfers)
        .where(and(eq(schema.stockTransfers.id, id), eq(schema.stockTransfers.organizationId, organizationId)))
        .limit(1)
        .for('update');

      if (!transfer) throw new Error('Transfer not found');
      if (transfer.status !== 'draft') throw new Error('Only draft transfers can be dispatched');

      const items = await tx.select().from(schema.stockTransferItems).where(eq(schema.stockTransferItems.stockTransferId, id));
      const docNo = await CounterService.increment(tx, organizationId, 'TRF', new Date().getFullYear());

      // 1. Deduct from Source Warehouse
      for (const item of items) {
        // Use postStockMovement logic: deduct qty (negative delta)
        await postStockMovement({
          organizationId,
          warehouseId: transfer.sourceWarehouseId,
          productId: item.productId,
          delta: `-${item.quantity}`,
          movementType: 'transfer_out',
          referenceType: 'stock_transfer',
          referenceId: transfer.id,
          createdBy: userId,
        }, tx);
      }

      const [updated] = await tx.update(schema.stockTransfers)
        .set({ 
          status: 'dispatched', 
          documentNo: docNo, 
          dispatchedAt: new Date() 
        })
        .where(eq(schema.stockTransfers.id, id))
        .returning();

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

      return updated;
    });
  }

  static async receive(id: string, userId: string, organizationId: string) {
    const db = getDb();
    return await db.transaction(async (tx) => {
      const [transfer] = await tx.select().from(schema.stockTransfers)
        .where(and(eq(schema.stockTransfers.id, id), eq(schema.stockTransfers.organizationId, organizationId)))
        .limit(1)
        .for('update');

      if (!transfer) throw new Error('Transfer not found');
      if (transfer.status !== 'dispatched') throw new Error('Only dispatched transfers can be received');

      const items = await tx.select().from(schema.stockTransferItems).where(eq(schema.stockTransferItems.stockTransferId, id));

      // 2. Add to Destination Warehouse
      for (const item of items) {
        await postStockMovement({
          organizationId,
          warehouseId: transfer.destinationWarehouseId,
          productId: item.productId,
          delta: item.quantity,
          movementType: 'transfer_in',
          referenceType: 'stock_transfer',
          referenceId: transfer.id,
          createdBy: userId,
        }, tx);
      }

      const [updated] = await tx.update(schema.stockTransfers)
        .set({ 
          status: 'received', 
          receivedAt: new Date() 
        })
        .where(eq(schema.stockTransfers.id, id))
        .returning();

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

      return updated;
    });
  }
}
