import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from '@stockflow/database';
import { postStockMovement } from '../../src/inventory/stock.js';
import { TransferService } from '../../src/inventory/transfer.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

let orgId: string;
let whSource: string;
let whDest: string;
let unitId: string;
let userId: string;

beforeAll(async () => {
  await seedRbac(db);
  const [org] = await db
    .insert(schema.organizations)
    .values({ name: `Trf Race ${run}`, slug: `trf-race-${run}` })
    .returning({ id: schema.organizations.id });
  orgId = org!.id;

  const [br] = await db
    .insert(schema.branches)
    .values({ organizationId: orgId, name: 'Main', code: `TR${run}` })
    .returning({ id: schema.branches.id });

  const [ws] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgId, branchId: br!.id, code: `TRS${run}`, name: 'Source' })
    .returning({ id: schema.warehouses.id });
  const [wd] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgId, branchId: br!.id, code: `TRD${run}`, name: 'Dest' })
    .returning({ id: schema.warehouses.id });
  whSource = ws!.id;
  whDest = wd!.id;

  const [u] = await db
    .insert(schema.productUnits)
    .values({ organizationId: orgId, name: `pcs-tr-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  unitId = u!.id;

  const [usr] = await db
    .insert(schema.users)
    .values({ email: `trf-race-${run}@test.local`, passwordHash: 'x', displayName: 'Race' })
    .returning({ id: schema.users.id });
  userId = usr!.id;
});

afterAll(async () => {
  await closeDb();
});

describe('Stock Transfer concurrency (C-04)', () => {
  it('C-04: concurrent dispatch and cancel on the same draft transfer allow one and reject the other with no lost stock', async () => {
    const [prod] = await db
      .insert(schema.products)
      .values({ organizationId: orgId, sku: `C04-${run}`, name: 'Prod C04', unitId })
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
      createdBy: userId,
    });

    const transfer = await TransferService.create(orgId, userId, {
      sourceWarehouseId: whSource,
      destinationWarehouseId: whDest,
      items: [{ productId, quantity: '4', unitId }],
    });

    const [dispatchOutcome, cancelOutcome] = await Promise.allSettled([
      TransferService.dispatch(transfer.id, userId, orgId),
      TransferService.cancel(transfer.id, userId, orgId),
    ]);

    const outcomes = [dispatchOutcome, cancelOutcome];
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((o) => o.status === 'rejected')).toHaveLength(1);

    const [row] = await db
      .select({ status: schema.stockTransfers.status })
      .from(schema.stockTransfers)
      .where(eq(schema.stockTransfers.id, transfer.id));

    const [bal] = await db
      .select({ quantity: schema.stockBalances.quantity })
      .from(schema.stockBalances)
      .where(and(eq(schema.stockBalances.warehouseId, whSource), eq(schema.stockBalances.productId, productId)));

    const movements = await db
      .select()
      .from(schema.stockMovements)
      .where(and(eq(schema.stockMovements.referenceType, 'stock_transfer'), eq(schema.stockMovements.referenceId, transfer.id)));

    if (dispatchOutcome.status === 'fulfilled') {
      expect(row?.status).toBe('dispatched');
      expect(bal?.quantity).toBe('6.000');
      expect(movements).toHaveLength(1);
    } else {
      expect(row?.status).toBe('cancelled');
      expect(bal?.quantity).toBe('10.000');
      expect(movements).toHaveLength(0);
    }
  });
});
