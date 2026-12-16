/**
 * Stock concurrency tests (Phase 3, docs/09-TESTING.md):
 * - C-01: stock 10; concurrently issue 8 and 7 -> exactly one succeeds, never negative.
 * - C-02: stock 10; 20 concurrent receipts of 1 -> final 30, exactly 20 movements.
 * - C-07: first receipt of a product with no balance row -> exactly one row, both applied.
 * Also checks that the ledger is append-only (ODR-06).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { closeDb, getDb, schema } from '@stockflow/database';
import {
  InsufficientStockError,
  postStockMovement,
  postStockMovements,
  type StockPosting,
} from '../../src/inventory/stock.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

let org: string;
let warehouse: string;
const actor = '00000000-0000-4000-8000-000000000001';

async function newProduct(tag: string): Promise<string> {
  const [unit] = await db
    .insert(schema.productUnits)
    .values({ organizationId: org, name: `pcs-${tag}-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  const [product] = await db
    .insert(schema.products)
    .values({
      organizationId: org,
      sku: `SKU-${tag}-${run}`,
      name: `Product ${tag}`,
      unitId: unit!.id,
    })
    .returning({ id: schema.products.id });
  return product!.id;
}

/** Seeds an opening balance through the posting service so the ledger stays consistent. */
async function seed(productId: string, qty: string) {
  await postStockMovement({
    organizationId: org,
    warehouseId: warehouse,
    productId,
    delta: qty,
    movementType: 'adjustment_in',
    referenceType: 'test',
    referenceId: productId,
    createdBy: actor,
  });
}

async function balanceOf(productId: string): Promise<string> {
  const [row] = await db
    .select({ quantity: schema.stockBalances.quantity })
    .from(schema.stockBalances)
    .where(
      and(
        eq(schema.stockBalances.warehouseId, warehouse),
        eq(schema.stockBalances.productId, productId),
      ),
    );
  return row!.quantity;
}

async function movementCount(productId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.stockMovements)
    .where(
      and(
        eq(schema.stockMovements.warehouseId, warehouse),
        eq(schema.stockMovements.productId, productId),
      ),
    );
  return row!.n;
}

/** Drizzle wraps driver errors; the Postgres message is in the cause chain. */
function causeChainHas(err: unknown, pattern: RegExp): boolean {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    if (e instanceof Error && pattern.test(e.message)) return true;
  }
  return false;
}

beforeAll(async () => {
  const [o] = await db
    .insert(schema.organizations)
    .values({ name: `Stock Org ${run}`, slug: `stock-${run}` })
    .returning({ id: schema.organizations.id });
  org = o!.id;
  const [b] = await db
    .insert(schema.branches)
    .values({ organizationId: org, name: 'Main', code: `B${run}` })
    .returning({ id: schema.branches.id });
  const [w] = await db
    .insert(schema.warehouses)
    .values({ organizationId: org, branchId: b!.id, code: `W${run}`, name: 'Main WH' })
    .returning({ id: schema.warehouses.id });
  warehouse = w!.id;
});

afterAll(async () => {
  await closeDb();
});

describe('stock concurrency', () => {
  it('C-01: stock 10, concurrent issue 8 and 7 -> exactly one succeeds, never negative', async () => {
    const p = await newProduct('c01');
    await seed(p, '10');

    const issue = (qty: string) =>
      postStockMovement({
        organizationId: org,
        warehouseId: warehouse,
        productId: p,
        delta: `-${qty}`,
        movementType: 'sales_issue',
        referenceType: 'test',
        referenceId: p,
        createdBy: actor,
      }).then(
        () => 'ok' as const,
        (err: unknown) => (err instanceof InsufficientStockError ? ('insufficient' as const) : Promise.reject(err)),
      );

    const results = await Promise.all([issue('8'), issue('7')]);

    expect(results.filter((r) => r === 'ok')).toHaveLength(1);
    expect(results.filter((r) => r === 'insufficient')).toHaveLength(1);
    const final = Number(await balanceOf(p));
    expect([2, 3]).toContain(final);
  });

  it('C-02: stock 10, 20 concurrent receipts of 1 -> final 30 and exactly 20 movements', async () => {
    const p = await newProduct('c02');
    await seed(p, '10');

    await Promise.all(
      Array.from({ length: 20 }, () =>
        postStockMovement({
          organizationId: org,
          warehouseId: warehouse,
          productId: p,
          delta: '1',
          movementType: 'purchase_receipt',
          referenceType: 'test',
          referenceId: p,
          createdBy: actor,
        }),
      ),
    );

    expect(Number(await balanceOf(p))).toBe(30);
    // 1 opening movement + 20 receipts
    expect(await movementCount(p)).toBe(21);
  });

  it('C-07: first receipt of a product with no balance row -> one balance row, both applied', async () => {
    const p = await newProduct('c07');

    await Promise.all([
      postStockMovement({
        organizationId: org,
        warehouseId: warehouse,
        productId: p,
        delta: '5',
        movementType: 'purchase_receipt',
        referenceType: 'test',
        referenceId: p,
        createdBy: actor,
      }),
      postStockMovement({
        organizationId: org,
        warehouseId: warehouse,
        productId: p,
        delta: '4',
        movementType: 'purchase_receipt',
        referenceType: 'test',
        referenceId: p,
        createdBy: actor,
      }),
    ]);

    const rows = await db
      .select({ id: schema.stockBalances.id })
      .from(schema.stockBalances)
      .where(
        and(
          eq(schema.stockBalances.warehouseId, warehouse),
          eq(schema.stockBalances.productId, p),
        ),
      );
    expect(rows).toHaveLength(1);
    expect(Number(await balanceOf(p))).toBe(9);
  });

  it('C-08: concurrent multi-item postings lock products before the shared warehouse', async () => {
    const products = [(await newProduct('c08a')), (await newProduct('c08b'))].sort();
    let releaseWarehouse!: () => void;
    let signalWarehouseLocked!: () => void;
    const warehouseCanRelease = new Promise<void>((resolve) => {
      releaseWarehouse = resolve;
    });
    const warehouseLocked = new Promise<void>((resolve) => {
      signalWarehouseLocked = resolve;
    });
    const blocker = db.transaction(async (tx) => {
      await tx
        .select({ id: schema.warehouses.id })
        .from(schema.warehouses)
        .where(eq(schema.warehouses.id, warehouse))
        .for('update');
      signalWarehouseLocked();
      await warehouseCanRelease;
    });
    await warehouseLocked;

    const posting = (productId: string, delta: string): StockPosting => ({
      organizationId: org,
      warehouseId: warehouse,
      productId,
      delta,
      movementType: 'receipt',
      referenceType: 'test',
      referenceId: productId,
      createdBy: actor,
    });
    const postBatch = (orderedProducts: string[], delta: string) =>
      db.transaction((tx) =>
        postStockMovements(orderedProducts.map((productId) => posting(productId, delta)), tx),
      );

    const batches = [
      postBatch(products, '1'),
      postBatch([...products].reverse(), '2'),
    ];

    let lockWaitersObserved = false;
    try {
      const deadline = Date.now() + 5_000;
      let waiting = 0;
      while (Date.now() < deadline && waiting < 2) {
        const [row] = await db.execute<{ waiting: number }>(sql`
          select count(*)::int as waiting
          from pg_stat_activity
          where application_name = current_setting('application_name')
            and wait_event_type = 'Lock'
        `);
        waiting = Number(row?.waiting ?? 0);
        if (waiting < 2) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      lockWaitersObserved = waiting >= 2;
    } finally {
      releaseWarehouse();
    }

    await Promise.all([blocker, ...batches]);
    expect(lockWaitersObserved).toBe(true);
    for (const productId of products) {
      expect(await balanceOf(productId)).toBe('3.000');
      expect(await movementCount(productId)).toBe(2);
    }
  });

  it('ODR-06: ledger rows cannot be updated or deleted', async () => {
    const p = await newProduct('odr06');
    await seed(p, '3');

    // The API role has no UPDATE/DELETE grant (SEC-15, migration 0005), so Postgres
    // rejects with 42501 before the append-only trigger runs. Either guard is fine.
    const blocked = /append-only|permission denied/;
    await expect(
      db
        .update(schema.stockMovements)
        .set({ quantity: '999' })
        .where(eq(schema.stockMovements.productId, p)),
    ).rejects.toSatisfy((err: unknown) => causeChainHas(err, blocked));
    await expect(
      db.delete(schema.stockMovements).where(eq(schema.stockMovements.productId, p)),
    ).rejects.toSatisfy((err: unknown) => causeChainHas(err, blocked));
  });
});
