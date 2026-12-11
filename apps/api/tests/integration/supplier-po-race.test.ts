/**
 * Phase 3 concurrency tests for supplier deactivate vs PO create (real PostgreSQL, no mocks).
 * Ordering is forced with barriers (promises), not left to Promise.all timing:
 * - Case A: PO create holds FOR SHARE first. Deactivate must wait, then see the open PO and return 409.
 * - Case B: deactivate holds FOR UPDATE first. PO create must wait, then see is_active=false and
 *   return 409 SUPPLIER_INACTIVE.
 * Each case checks the database state after the run.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema } from '@stockflow/database';
import { createPurchaseOrder } from '../../src/procurement/purchase-order-service.js';
import { updateSupplier } from '../../src/catalog/supplier-service.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const actor = '00000000-0000-4000-8000-000000000001';

let org: string;
let warehouse: string;
let product: string;

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

async function newSupplier(tag: string): Promise<string> {
  const [row] = await db
    .insert(schema.suppliers)
    .values({ organizationId: org, name: `Race ${tag} ${run}` })
    .returning({ id: schema.suppliers.id });
  return row!.id;
}

async function supplierActive(id: string): Promise<boolean | undefined> {
  const [row] = await db
    .select({ isActive: schema.suppliers.isActive })
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.organizationId, org), eq(schema.suppliers.id, id)));
  return row?.isActive;
}

async function poCountFor(supplierId: string): Promise<number> {
  const rows = await db
    .select({ id: schema.purchaseOrders.id })
    .from(schema.purchaseOrders)
    .where(
      and(
        eq(schema.purchaseOrders.organizationId, org),
        eq(schema.purchaseOrders.supplierId, supplierId),
      ),
    );
  return rows.length;
}

beforeAll(async () => {
  const [o] = await db
    .insert(schema.organizations)
    .values({ name: `Race Org ${run}`, slug: `race-${run}` })
    .returning({ id: schema.organizations.id });
  org = o!.id;
  const [b] = await db
    .insert(schema.branches)
    .values({ organizationId: org, name: 'Main', code: `BR${run}` })
    .returning({ id: schema.branches.id });
  const [w] = await db
    .insert(schema.warehouses)
    .values({ organizationId: org, branchId: b!.id, code: `WR${run}`, name: 'Race WH' })
    .returning({ id: schema.warehouses.id });
  warehouse = w!.id;
  const [unit] = await db
    .insert(schema.productUnits)
    .values({ organizationId: org, name: `pcs-race-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  const [p] = await db
    .insert(schema.products)
    .values({ organizationId: org, sku: `RACE-${run}`, name: 'Race product', unitId: unit!.id })
    .returning({ id: schema.products.id });
  product = p!.id;
});

afterAll(async () => {
  await closeDb();
});

describe('supplier deactivate vs PO create race', () => {
  it('Case A: PO holds FOR SHARE first, deactivate waits, then is refused with open PO (409)', async () => {
    const supplier = await newSupplier('A');

    const poLocked = deferred(); // PO transaction has locked the supplier row
    const releasePo = deferred(); // test lets the PO commit
    const poRun = createPurchaseOrder(
      org,
      actor,
      {
        supplierId: supplier,
        warehouseId: warehouse,
        items: [{ productId: product, orderedQuantity: 2, unitCost: 10 }],
      },
      async () => {
        poLocked.resolve();
        await releasePo.promise;
      },
    );

    await poLocked.promise;

    // Deactivate starts only after the PO holds the shared lock; it must block on FOR UPDATE.
    let deactivateSettled = false;
    const deactivateRun = updateSupplier(org, actor, supplier, { isActive: false }).finally(() => {
      deactivateSettled = true;
    });

    // Give the deactivate a moment to reach the lock. It must still be waiting.
    await new Promise((r) => setTimeout(r, 300));
    expect(deactivateSettled).toBe(false);

    releasePo.resolve();
    const po = await poRun;
    const deact = await deactivateRun;

    expect(po.ok).toBe(true);
    expect(deact.ok).toBe(false);
    if (!deact.ok) {
      expect(deact.error.status).toBe(409);
      expect(deact.error.code).toBe('SUPPLIER_HAS_OPEN_PURCHASE_ORDERS');
    }

    // Database state: PO committed, supplier still active.
    expect(await poCountFor(supplier)).toBe(1);
    expect(await supplierActive(supplier)).toBe(true);
  });

  it('Case B: deactivate holds FOR UPDATE first, PO create waits, then is refused as inactive (409)', async () => {
    const supplier = await newSupplier('B');

    // Hold the supplier lock from a deactivate transaction. The deactivate only blocks here
    // until we release it; the PO create must queue behind it.
    const deactLocked = deferred();
    const releaseDeact = deferred();
    const deactRun = db.transaction(async (tx) => {
      await tx
        .select({ id: schema.suppliers.id })
        .from(schema.suppliers)
        .where(eq(schema.suppliers.id, supplier))
        .for('update');
      deactLocked.resolve();
      await releaseDeact.promise;
      await tx
        .update(schema.suppliers)
        .set({ isActive: false })
        .where(eq(schema.suppliers.id, supplier));
    });

    await deactLocked.promise;

    let poSettled = false;
    const poRun = createPurchaseOrder(org, actor, {
      supplierId: supplier,
      warehouseId: warehouse,
      items: [{ productId: product, orderedQuantity: 1, unitCost: 5 }],
    }).finally(() => {
      poSettled = true;
    });

    // The PO create must still be waiting for the FOR SHARE lock.
    await new Promise((r) => setTimeout(r, 300));
    expect(poSettled).toBe(false);

    releaseDeact.resolve();
    await deactRun;
    const po = await poRun;

    expect(po.ok).toBe(false);
    if (!po.ok) {
      expect(po.error.status).toBe(409);
      expect(po.error.code).toBe('SUPPLIER_INACTIVE');
    }

    // Database state: supplier is inactive and no PO was created for it.
    expect(await supplierActive(supplier)).toBe(false);
    expect(await poCountFor(supplier)).toBe(0);
  });
});
