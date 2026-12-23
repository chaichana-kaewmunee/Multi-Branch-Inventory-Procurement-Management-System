import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from '@stockflow/database';
import { postStockMovement } from '../../src/inventory/stock.js';
import { TransferService } from '../../src/inventory/transfer.js';
import { StockReconciliationService } from '../../src/inventory/reconciliation.js';
import { getIdempotencyReplay, pruneExpiredIdempotencyKeys } from '../../src/idempotency.js';
import {
  createPurchaseOrder,
  transitionPurchaseOrder,
} from '../../src/procurement/purchase-order-service.js';
import {
  createGoodsReceipt,
  postGoodsReceipt,
} from '../../src/procurement/goods-receipt-service.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function expectForeignKeyViolation(action: () => Promise<unknown>) {
  let error: unknown;
  try {
    await action();
  } catch (caught) {
    error = caught;
  }

  let current = error;
  while (current !== null && typeof current === 'object') {
    if ('code' in current && current.code === '23503') return;
    current = 'cause' in current ? current.cause : undefined;
  }
  throw new Error('Expected PostgreSQL foreign-key violation');
}

async function expectCheckViolation(action: () => Promise<unknown>) {
  let error: unknown;
  try {
    await action();
  } catch (caught) {
    error = caught;
  }

  let current = error;
  while (current !== null && typeof current === 'object') {
    if ('code' in current && current.code === '23514') return;
    current = 'cause' in current ? current.cause : undefined;
  }
  throw new Error('Expected PostgreSQL check-constraint violation');
}

let orgId: string;
let whSource: string;
let whDest: string;
let unitId: string;
let supplierId: string;
let creatorId: string;
let approverId: string;

beforeAll(async () => {
  await seedRbac(db);
  const [org] = await db
    .insert(schema.organizations)
    .values({ name: `Integrity ${run}`, slug: `integrity-${run}` })
    .returning({ id: schema.organizations.id });
  orgId = org!.id;

  const [br] = await db
    .insert(schema.branches)
    .values({ organizationId: orgId, name: 'Main', code: `IN${run}` })
    .returning({ id: schema.branches.id });

  const [ws] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgId, branchId: br!.id, code: `INS${run}`, name: 'Source' })
    .returning({ id: schema.warehouses.id });
  const [wd] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgId, branchId: br!.id, code: `IND${run}`, name: 'Dest' })
    .returning({ id: schema.warehouses.id });
  whSource = ws!.id;
  whDest = wd!.id;

  const [u] = await db
    .insert(schema.productUnits)
    .values({ organizationId: orgId, name: `pcs-in-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  unitId = u!.id;

  const [sup] = await db
    .insert(schema.suppliers)
    .values({ organizationId: orgId, name: `Sup In ${run}`, isActive: true })
    .returning({ id: schema.suppliers.id });
  supplierId = sup!.id;

  const [u1] = await db
    .insert(schema.users)
    .values({ email: `in-c1-${run}@test.local`, passwordHash: 'x', displayName: 'Creator' })
    .returning({ id: schema.users.id });
  creatorId = u1!.id;

  const [u2] = await db
    .insert(schema.users)
    .values({ email: `in-c2-${run}@test.local`, passwordHash: 'x', displayName: 'Approver' })
    .returning({ id: schema.users.id });
  approverId = u2!.id;
});

afterAll(async () => {
  await closeDb();
});

describe('Data Integrity & Concurrency Invariants', () => {
  it('database rejects cross-organization inventory references', async () => {
    const [orgB] = await db
      .insert(schema.organizations)
      .values({ name: `Integrity FK ${run}`, slug: `integrity-fk-${run}` })
      .returning({ id: schema.organizations.id });
    const [branchB] = await db
      .insert(schema.branches)
      .values({ organizationId: orgB!.id, name: 'Other', code: `FK${run}` })
      .returning({ id: schema.branches.id });
    const [unitB] = await db
      .insert(schema.productUnits)
      .values({ organizationId: orgB!.id, name: `unit-fk-${run}`, dimension: 'unit' })
      .returning({ id: schema.productUnits.id });
    await expectForeignKeyViolation(() =>
      db.insert(schema.products).values({
        organizationId: orgId,
        sku: `XFK-${run}`,
        name: 'Cross-organization unit',
        unitId: unitB!.id,
      }),
    );
    const [productB] = await db
      .insert(schema.products)
      .values({ organizationId: orgB!.id, sku: `FK-${run}`, name: 'Other product', unitId: unitB!.id })
      .returning({ id: schema.products.id });
    const [warehouseB] = await db
      .insert(schema.warehouses)
      .values({ organizationId: orgB!.id, branchId: branchB!.id, code: `FK${run}`, name: 'Other' })
      .returning({ id: schema.warehouses.id });

    await expectForeignKeyViolation(() =>
      db.insert(schema.warehouses).values({
        organizationId: orgId,
        branchId: branchB!.id,
        code: `XFK${run}`,
        name: 'Cross-organization branch',
      }),
    );
    const [categoryB] = await db
      .insert(schema.productCategories)
      .values({ organizationId: orgB!.id, name: `Category B ${run}` })
      .returning({ id: schema.productCategories.id });
    await expectForeignKeyViolation(() =>
      db.insert(schema.products).values({
        organizationId: orgId,
        sku: `XFK-CAT-${run}`,
        name: 'Cross-organization category',
        unitId,
        categoryId: categoryB!.id,
      }),
    );
    await expectForeignKeyViolation(() =>
      db.insert(schema.warehouseLocations).values({
        organizationId: orgId,
        warehouseId: warehouseB!.id,
        code: `XFK-LOC-${run}`,
      }),
    );

    const [transfer] = await db
      .insert(schema.stockTransfers)
      .values({
        organizationId: orgId,
        sourceWarehouseId: whSource,
        destinationWarehouseId: whDest,
        createdBy: creatorId,
        documentNo: `FK-${run}`,
      })
      .returning({ id: schema.stockTransfers.id });
    expect(transfer).toBeDefined();

    const [productA] = await db
      .insert(schema.products)
      .values({ organizationId: orgId, sku: `FK-A-${run}`, name: 'Tenant A product', unitId })
      .returning({ id: schema.products.id });
    const [unitA2] = await db
      .insert(schema.productUnits)
      .values({ organizationId: orgId, name: `other-unit-fk-${run}`, dimension: 'unit' })
      .returning({ id: schema.productUnits.id });

    await expectCheckViolation(() =>
      db.insert(schema.stockBalances).values({
        organizationId: orgId,
        warehouseId: whSource,
        productId: productA!.id,
        quantity: '1',
      }),
    );
    await expectCheckViolation(() =>
      db.insert(schema.stockMovements).values({
        organizationId: orgId,
        warehouseId: whSource,
        productId: productA!.id,
        movementType: 'receipt',
        quantity: '1',
        referenceType: 'test',
        referenceId: crypto.randomUUID(),
        createdBy: creatorId,
      }),
    );

    await expectForeignKeyViolation(() =>
      db.insert(schema.stockTransfers).values({
        organizationId: orgId,
        sourceWarehouseId: whSource,
        destinationWarehouseId: warehouseB!.id,
        createdBy: creatorId,
        documentNo: `XFK-${run}`,
      }),
    );
    await expectForeignKeyViolation(() =>
      db.insert(schema.stockTransferItems).values({
        organizationId: orgId,
        stockTransferId: transfer!.id,
        productId: productA!.id,
        quantity: '1',
        unitId: unitA2!.id,
      }),
    );
    await expectForeignKeyViolation(() =>
      db.insert(schema.stockTransferItems).values({
        organizationId: orgId,
        stockTransferId: transfer!.id,
        productId: productB!.id,
        quantity: '1',
        unitId: unitB!.id,
      }),
    );
    await expectForeignKeyViolation(() =>
      db.insert(schema.stockBalances).values({
        organizationId: orgId,
        warehouseId: warehouseB!.id,
        productId: productB!.id,
      }),
    );
    await expectForeignKeyViolation(() =>
      db.insert(schema.stockMovements).values({
        organizationId: orgId,
        warehouseId: warehouseB!.id,
        productId: productB!.id,
        movementType: 'receive',
        quantity: '1',
        unitCost: '0',
        referenceType: 'test',
        referenceId: crypto.randomUUID(),
        createdBy: creatorId,
      }),
    );
    await expectForeignKeyViolation(() =>
      db.insert(schema.stockTransferEvents).values({
        organizationId: orgB!.id,
        stockTransferId: transfer!.id,
        eventType: 'received',
        createdBy: creatorId,
      }),
    );

    const [supplierB] = await db
      .insert(schema.suppliers)
      .values({ organizationId: orgB!.id, name: `Supplier B ${run}` })
      .returning({ id: schema.suppliers.id });
    await expectForeignKeyViolation(() =>
      db.insert(schema.purchaseOrders).values({
        organizationId: orgId,
        warehouseId: whSource,
        supplierId: supplierB!.id,
        documentNo: `XFK-PO-SUP-${run}`,
        createdBy: creatorId,
      }),
    );
    await expectForeignKeyViolation(() =>
      db.insert(schema.purchaseOrders).values({
        organizationId: orgId,
        warehouseId: warehouseB!.id,
        supplierId,
        documentNo: `XFK-PO-WH-${run}`,
        createdBy: creatorId,
      }),
    );

    const [purchaseOrder] = await db
      .insert(schema.purchaseOrders)
      .values({
        organizationId: orgId,
        warehouseId: whSource,
        supplierId,
        documentNo: `FK-PO-${run}`,
        createdBy: creatorId,
      })
      .returning({ id: schema.purchaseOrders.id });
    await expectForeignKeyViolation(() =>
      db.insert(schema.purchaseOrderItems).values({
        organizationId: orgId,
        purchaseOrderId: purchaseOrder!.id,
        productId: productB!.id,
        quantity: '1',
        unitCost: '1',
      }),
    );
    const [purchaseOrderItem] = await db
      .insert(schema.purchaseOrderItems)
      .values({
        organizationId: orgId,
        purchaseOrderId: purchaseOrder!.id,
        productId: productA!.id,
        quantity: '1',
        unitCost: '1',
      })
      .returning({ id: schema.purchaseOrderItems.id });
    await expectForeignKeyViolation(() =>
      db.insert(schema.goodsReceipts).values({
        organizationId: orgId,
        purchaseOrderId: purchaseOrder!.id,
        warehouseId: whDest,
        documentNo: `XFK-GRN-${run}`,
        receivedBy: creatorId,
      }),
    );
    const [receipt] = await db
      .insert(schema.goodsReceipts)
      .values({
        organizationId: orgId,
        purchaseOrderId: purchaseOrder!.id,
        warehouseId: whSource,
        documentNo: `FK-GRN-${run}`,
        receivedBy: creatorId,
      })
      .returning({ id: schema.goodsReceipts.id });
    await expectForeignKeyViolation(() =>
      db.insert(schema.goodsReceiptItems).values({
        organizationId: orgId,
        goodsReceiptId: receipt!.id,
        purchaseOrderItemId: purchaseOrderItem!.id,
        productId: productB!.id,
        quantity: '1',
      }),
    );

    const [adjustment] = await db
      .insert(schema.inventoryAdjustments)
      .values({
        organizationId: orgId,
        warehouseId: whSource,
        documentNo: `FK-ADJ-${run}`,
        reason: 'tenant integrity test',
        createdBy: creatorId,
      })
      .returning({ id: schema.inventoryAdjustments.id });
    await expectForeignKeyViolation(() =>
      db.insert(schema.inventoryAdjustmentItems).values({
        organizationId: orgId,
        adjustmentId: adjustment!.id,
        productId: productB!.id,
        quantityChange: '1',
        reason: 'cross-tenant product',
      }),
    );

    const [stockCount] = await db
      .insert(schema.stockCounts)
      .values({
        organizationId: orgId,
        warehouseId: whSource,
        referencePeriod: `2026-${run}`,
        createdBy: creatorId,
      })
      .returning({ id: schema.stockCounts.id });
    await expectForeignKeyViolation(() =>
      db.insert(schema.stockCountItems).values({
        organizationId: orgId,
        stockCountId: stockCount!.id,
        productId: productB!.id,
        countedQuantity: '1',
      }),
    );
  });

  it('5x concurrent transfer dispatch + 5x concurrent receive conserve stock and reconcile with 0 mismatches', async () => {
    const [prod] = await db
      .insert(schema.products)
      .values({ organizationId: orgId, sku: `INV-TRF-${run}`, name: 'Prod Trf', unitId })
      .returning({ id: schema.products.id });
    const productId = prod!.id;

    await postStockMovement({
      organizationId: orgId,
      warehouseId: whSource,
      productId,
      delta: '10',
      movementType: 'receive',
      referenceType: 'test_seed',
      referenceId: crypto.randomUUID(),
      createdBy: creatorId,
    });

    const transfer = await TransferService.create(orgId, creatorId, {
      sourceWarehouseId: whSource,
      destinationWarehouseId: whDest,
      items: [{ productId, quantity: '4', unitId }],
    });
    await TransferService.submit(transfer.id, creatorId, orgId);
    await TransferService.approve(transfer.id, approverId, orgId);

    // 5 parallel dispatches -> exactly 1 succeeds
    const dispatchResults = await Promise.allSettled(
      Array.from({ length: 5 }, () => TransferService.dispatch(transfer.id, creatorId, orgId)),
    );
    expect(dispatchResults.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(dispatchResults.filter((r) => r.status === 'rejected')).toHaveLength(4);

    // 5 parallel receives -> exactly 1 succeeds
    const receiveResults = await Promise.allSettled(
      Array.from({ length: 5 }, () => TransferService.receive(transfer.id, approverId, orgId)),
    );
    expect(receiveResults.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(receiveResults.filter((r) => r.status === 'rejected')).toHaveLength(4);

    const [srcBal] = await db
      .select({ quantity: schema.stockBalances.quantity })
      .from(schema.stockBalances)
      .where(and(eq(schema.stockBalances.warehouseId, whSource), eq(schema.stockBalances.productId, productId)));
    const [dstBal] = await db
      .select({ quantity: schema.stockBalances.quantity })
      .from(schema.stockBalances)
      .where(and(eq(schema.stockBalances.warehouseId, whDest), eq(schema.stockBalances.productId, productId)));

    expect(Number(srcBal?.quantity)).toBe(6);
    expect(Number(dstBal?.quantity)).toBe(4);
    expect(Number(srcBal?.quantity) + Number(dstBal?.quantity)).toBe(10);

    const recon = new StockReconciliationService();
    const rows = await recon.reconcile(orgId);
    expect(rows.every((r) => r.isCorrect)).toBe(true);
  });

  it('5x concurrent GRN posts on the same recorded GRN credit stock exactly once and reconcile with 0 mismatches', async () => {
    const [prod] = await db
      .insert(schema.products)
      .values({ organizationId: orgId, sku: `INV-GRN-${run}`, name: 'Prod GRN', unitId })
      .returning({ id: schema.products.id });
    const productId = prod!.id;

    const po = await createPurchaseOrder(orgId, creatorId, {
      supplierId,
      warehouseId: whSource,
      expectedDate: '2030-01-20',
      items: [{ productId, orderedQuantity: 10, unitCost: 25 }],
    });
    expect(po.ok).toBe(true);
    if (!po.ok) return;

    const sub = await transitionPurchaseOrder(orgId, creatorId, po.value.id, 'submit');
    expect(sub.ok).toBe(true);
    const app = await transitionPurchaseOrder(orgId, approverId, po.value.id, 'approve');
    expect(app.ok).toBe(true);

    const [poi] = await db
      .select()
      .from(schema.purchaseOrderItems)
      .where(eq(schema.purchaseOrderItems.purchaseOrderId, po.value.id));
    expect(poi).toBeDefined();

    const grn = await createGoodsReceipt(orgId, creatorId, {
      poId: po.value.id,
      warehouseId: whSource,
      receivedDate: '2026-12-14',
      items: [{ poItemId: poi!.id, receivedQuantity: '5', damagedQuantity: '0' }],
    });
    expect(grn.ok).toBe(true);
    if (!grn.ok) return;

    // 5 parallel post calls on the same GRN (without idempotency key) -> exactly 1 succeeds
    const postResults = await Promise.all(
      Array.from({ length: 5 }, () => postGoodsReceipt(orgId, approverId, grn.value.grn.id)),
    );
    expect(postResults.filter((r) => r.ok)).toHaveLength(1);
    expect(postResults.filter((r) => !r.ok)).toHaveLength(4);

    const [bal] = await db
      .select({ quantity: schema.stockBalances.quantity })
      .from(schema.stockBalances)
      .where(and(eq(schema.stockBalances.warehouseId, whSource), eq(schema.stockBalances.productId, productId)));
    expect(Number(bal?.quantity)).toBe(5);

    const recon = new StockReconciliationService();
    const rows = await recon.reconcile(orgId);
    expect(rows.every((r) => r.isCorrect)).toBe(true);
  });

  it('concurrent GRNs for one PO cannot receive more than the ordered quantity', async () => {
    const [prod] = await db
      .insert(schema.products)
      .values({ organizationId: orgId, sku: `INV-GRN-RACE-${run}`, name: 'Prod GRN race', unitId })
      .returning({ id: schema.products.id });
    const productId = prod!.id;

    const po = await createPurchaseOrder(orgId, creatorId, {
      supplierId,
      warehouseId: whSource,
      expectedDate: '2030-01-20',
      items: [{ productId, orderedQuantity: 10, unitCost: 25 }],
    });
    expect(po.ok).toBe(true);
    if (!po.ok) return;

    expect((await transitionPurchaseOrder(orgId, creatorId, po.value.id, 'submit')).ok).toBe(true);
    expect((await transitionPurchaseOrder(orgId, approverId, po.value.id, 'approve')).ok).toBe(true);
    const [poi] = await db
      .select()
      .from(schema.purchaseOrderItems)
      .where(eq(schema.purchaseOrderItems.purchaseOrderId, po.value.id));
    expect(poi).toBeDefined();

    const receiptResults = await Promise.all(
      [
        { receivedQuantity: '7', damagedQuantity: '0' },
        { receivedQuantity: '5', damagedQuantity: '0' },
      ].map(({ receivedQuantity, damagedQuantity }) =>
        createGoodsReceipt(orgId, creatorId, {
          poId: po.value.id,
          warehouseId: whSource,
          receivedDate: '2026-12-14',
          items: [{ poItemId: poi!.id, receivedQuantity, damagedQuantity }],
        }),
      ),
    );
    expect(receiptResults.every((result) => result.ok)).toBe(true);
    const receiptIds = receiptResults.map((result) => {
      if (!result.ok) throw new Error(`GRN creation failed: ${result.error.code}`);
      return result.value.grn.id;
    });

    const postResults = await Promise.all(
      receiptIds.map((receiptId) => postGoodsReceipt(orgId, approverId, receiptId)),
    );
    expect(postResults.filter((result) => result.ok)).toHaveLength(1);
    expect(postResults.filter((result) => !result.ok).map((result) => result.error.code)).toEqual([
      'OVER_RECEIVE_REJECTED',
    ]);

    const [updatedPoi] = await db
      .select({ receivedQuantity: schema.purchaseOrderItems.receivedQuantity })
      .from(schema.purchaseOrderItems)
      .where(eq(schema.purchaseOrderItems.id, poi!.id));
    const [balance] = await db
      .select({ quantity: schema.stockBalances.quantity })
      .from(schema.stockBalances)
      .where(and(eq(schema.stockBalances.warehouseId, whSource), eq(schema.stockBalances.productId, productId)));
    const movements = await db
      .select({ quantity: schema.stockMovements.quantity })
      .from(schema.stockMovements)
      .where(and(eq(schema.stockMovements.warehouseId, whSource), eq(schema.stockMovements.productId, productId)));

    expect(['5.000', '7.000']).toContain(updatedPoi?.receivedQuantity);
    expect(balance?.quantity).toBe(updatedPoi?.receivedQuantity);
    expect(movements).toHaveLength(1);
    expect(movements[0]?.quantity).toBe(updatedPoi?.receivedQuantity);

    const recon = new StockReconciliationService();
    const rows = await recon.reconcile(orgId);
    expect(rows.every((row) => row.isCorrect)).toBe(true);
  });

  it('uses per-warehouse weighted average cost and excludes damaged goods from on-hand stock', async () => {
    const [product] = await db
      .insert(schema.products)
      .values({
        organizationId: orgId,
        sku: `INV-WAC-${run}`,
        name: 'WAC product',
        unitId,
        unitCost: '7',
      })
      .returning({ id: schema.products.id });
    const productId = product!.id;

    const [fallbackProduct] = await db
      .insert(schema.products)
      .values({
        organizationId: orgId,
        sku: `INV-WAC-FALLBACK-${run}`,
        name: 'WAC fallback product',
        unitId,
        unitCost: '7',
      })
      .returning({ id: schema.products.id });
    await postStockMovement({
      organizationId: orgId,
      warehouseId: whDest,
      productId: fallbackProduct!.id,
      delta: '2',
      movementType: 'adjustment',
      referenceType: 'test',
      referenceId: crypto.randomUUID(),
      createdBy: creatorId,
    });
    const [fallbackBalance] = await db
      .select()
      .from(schema.stockBalances)
      .where(and(
        eq(schema.stockBalances.warehouseId, whDest),
        eq(schema.stockBalances.productId, fallbackProduct!.id),
      ));
    expect(fallbackBalance?.unitCost).toBe('7.000000');

    const po = await createPurchaseOrder(orgId, creatorId, {
      supplierId,
      warehouseId: whSource,
      expectedDate: '2030-01-20',
      items: [{ productId, orderedQuantity: 10, unitCost: 12.34 }],
    });
    expect(po.ok).toBe(true);
    if (!po.ok) return;

    expect((await transitionPurchaseOrder(orgId, creatorId, po.value.id, 'submit')).ok).toBe(true);
    expect((await transitionPurchaseOrder(orgId, approverId, po.value.id, 'approve')).ok).toBe(true);
    const [poItem] = await db
      .select()
      .from(schema.purchaseOrderItems)
      .where(eq(schema.purchaseOrderItems.purchaseOrderId, po.value.id));
    const grn = await createGoodsReceipt(orgId, creatorId, {
      poId: po.value.id,
      warehouseId: whSource,
      receivedDate: '2026-12-14',
      items: [{ poItemId: poItem!.id, receivedQuantity: '4', damagedQuantity: '2' }],
    });
    expect(grn.ok).toBe(true);
    if (!grn.ok) return;
    expect((await postGoodsReceipt(orgId, approverId, grn.value.grn.id)).ok).toBe(true);
    const [receivedPoItem] = await db
      .select({ receivedQuantity: schema.purchaseOrderItems.receivedQuantity })
      .from(schema.purchaseOrderItems)
      .where(eq(schema.purchaseOrderItems.id, poItem!.id));
    expect(receivedPoItem?.receivedQuantity).toBe('6.000');

    let [balance] = await db
      .select()
      .from(schema.stockBalances)
      .where(and(eq(schema.stockBalances.warehouseId, whSource), eq(schema.stockBalances.productId, productId)));
    expect(balance?.quantity).toBe('4.000');
    expect(balance?.unitCost).toBe('12.340000');
    let movements = await db
      .select()
      .from(schema.stockMovements)
      .where(and(eq(schema.stockMovements.warehouseId, whSource), eq(schema.stockMovements.productId, productId)));
    expect(movements).toHaveLength(1);
    expect(movements[0]?.quantity).toBe('4.000');
    expect(movements[0]?.unitCost).toBe('12.340000');

    await postStockMovement({
      organizationId: orgId,
      warehouseId: whSource,
      productId,
      delta: '2',
      unitCost: '20',
      movementType: 'receipt',
      referenceType: 'test',
      referenceId: crypto.randomUUID(),
      createdBy: creatorId,
    });
    await postStockMovement({
      organizationId: orgId,
      warehouseId: whSource,
      productId,
      delta: '1',
      movementType: 'adjustment',
      referenceType: 'test',
      referenceId: crypto.randomUUID(),
      createdBy: creatorId,
    });
    const [updatedBalance] = await db
      .select()
      .from(schema.stockBalances)
      .where(and(eq(schema.stockBalances.warehouseId, whSource), eq(schema.stockBalances.productId, productId)));
    expect(updatedBalance?.quantity).toBe('7.000');
    expect(updatedBalance?.unitCost).toBe('14.893333');

    await postStockMovement({
      organizationId: orgId,
      warehouseId: whSource,
      productId,
      delta: '-1',
      movementType: 'issue',
      referenceType: 'test',
      referenceId: crypto.randomUUID(),
      createdBy: creatorId,
    });
    const transfer = await TransferService.create(orgId, creatorId, {
      sourceWarehouseId: whSource,
      destinationWarehouseId: whDest,
      items: [{ productId, quantity: '2', unitId }],
    });
    await TransferService.submit(transfer.id, creatorId, orgId);
    await TransferService.approve(transfer.id, approverId, orgId);
    await TransferService.dispatch(transfer.id, creatorId, orgId);
    await TransferService.receive(transfer.id, approverId, orgId);

    const balances = await db
      .select()
      .from(schema.stockBalances)
      .where(eq(schema.stockBalances.productId, productId));
    const sourceBalance = balances.find((row) => row.warehouseId === whSource);
    const destinationBalance = balances.find((row) => row.warehouseId === whDest);
    expect(sourceBalance?.quantity).toBe('4.000');
    expect(sourceBalance?.unitCost).toBe('14.893333');
    expect(destinationBalance?.quantity).toBe('2.000');
    expect(destinationBalance?.unitCost).toBe('14.893333');

    movements = await db
      .select()
      .from(schema.stockMovements)
      .where(and(eq(schema.stockMovements.warehouseId, whDest), eq(schema.stockMovements.productId, productId)));
    expect(movements).toHaveLength(1);
    expect(movements[0]?.unitCost).toBe('14.893333');
    [balance] = await db
      .select()
      .from(schema.stockBalances)
      .where(and(eq(schema.stockBalances.warehouseId, whSource), eq(schema.stockBalances.productId, productId)));
    expect(balance?.unitCost).toBe('14.893333');
  });

  it('expires idempotency records on replay and prunes expired keys in bounded batches', async () => {
    const expiredAt = new Date(Date.now() - 60_000);
    const olderThanRetention = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    const replayKey = `expired-replay-${run}`;
    const pruneKeys = [`expired-prune-a-${run}`, `expired-prune-b-${run}`, `expired-prune-c-${run}`];

    await db.insert(schema.idempotencyKeys).values([
      {
        organizationId: orgId,
        requestKey: replayKey,
        endpoint: 'POST /test',
        requestHash: 'hash',
        responseCode: 200,
        responseBody: '{}',
        createdAt: olderThanRetention,
        expiresAt: expiredAt,
      },
      ...pruneKeys.map((requestKey) => ({
        organizationId: orgId,
        requestKey,
        endpoint: 'POST /test',
        requestHash: 'hash',
        responseCode: 200,
        responseBody: '{}',
        createdAt: olderThanRetention,
        expiresAt: expiredAt,
      })),
    ]);

    const replay = await db.transaction((tx) =>
      getIdempotencyReplay(
        tx,
        orgId,
        { key: replayKey, endpoint: 'POST /test', requestHash: 'hash' },
        () => ({ cached: true }),
      ),
    );
    expect(replay).toBeUndefined();
    expect(await pruneExpiredIdempotencyKeys(2)).toBe(2);
    expect(await pruneExpiredIdempotencyKeys(2)).toBe(1);
    expect(await pruneExpiredIdempotencyKeys(2)).toBe(0);
  });
});
