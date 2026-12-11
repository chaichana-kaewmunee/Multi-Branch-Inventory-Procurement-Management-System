/**
 * Stock reconciliation (FR-505, NFR-02): for every stock balance, the stored quantity
 * must equal the sum of its ledger movements.
 * - ok case: balances built only through postStockMovement reconcile with diff 0;
 * - mismatch case: a balance edited outside the ledger is reported as a mismatch;
 * - tenant case: a reconcile for one organization never reports another's rows.
 * The mismatch is created with the owner role (api_user cannot edit balances).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema } from '@stockflow/database';
import { postStockMovement } from '../../src/inventory/stock.js';
import { StockReconciliationService } from '../../src/inventory/reconciliation.js';

const db = getDb();
const recon = new StockReconciliationService();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const actor = '00000000-0000-4000-8000-000000000001';

let org: string;
let otherOrg: string;
let warehouse: string;
let otherWarehouse: string;

async function newProduct(orgId: string, tag: string): Promise<string> {
  const [unit] = await db
    .insert(schema.productUnits)
    .values({ organizationId: orgId, name: `pcs-${tag}-${run}`, dimension: 'unit' })
    .returning({ id: schema.productUnits.id });
  const [product] = await db
    .insert(schema.products)
    .values({ organizationId: orgId, sku: `RC-${tag}-${run}`, name: `RC ${tag}`, unitId: unit!.id })
    .returning({ id: schema.products.id });
  return product!.id;
}

async function newWarehouse(orgId: string, tag: string): Promise<string> {
  const [b] = await db
    .insert(schema.branches)
    .values({ organizationId: orgId, name: `B-${tag}`, code: `B${tag}${run}` })
    .returning({ id: schema.branches.id });
  const [w] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgId, branchId: b!.id, code: `W${tag}${run}`, name: `WH ${tag}` })
    .returning({ id: schema.warehouses.id });
  return w!.id;
}

async function post(orgId: string, wh: string, productId: string, delta: string) {
  await postStockMovement({
    organizationId: orgId,
    warehouseId: wh,
    productId,
    delta,
    movementType: delta.startsWith('-') ? 'sales_issue' : 'purchase_receipt',
    referenceType: 'test',
    referenceId: productId,
    createdBy: actor,
  });
}

beforeAll(async () => {
  const [o] = await db
    .insert(schema.organizations)
    .values({ name: `Recon Org ${run}`, slug: `recon-${run}` })
    .returning({ id: schema.organizations.id });
  org = o!.id;
  const [o2] = await db
    .insert(schema.organizations)
    .values({ name: `Recon Other ${run}`, slug: `recon-other-${run}` })
    .returning({ id: schema.organizations.id });
  otherOrg = o2!.id;
  warehouse = await newWarehouse(org, 'A');
  otherWarehouse = await newWarehouse(otherOrg, 'B');
});

afterAll(async () => {
  await closeDb();
});

describe('stock reconciliation', () => {
  it('ok: balances built through the posting service reconcile with diff 0', async () => {
    const p = await newProduct(org, 'ok');
    await post(org, warehouse, p, '10');
    await post(org, warehouse, p, '-3');
    await post(org, warehouse, p, '2.5');

    const rows = await recon.reconcile(org);
    const row = rows.find((r) => r.warehouseId === warehouse && r.productId === p);

    expect(row).toBeDefined();
    expect(row!.balance).toBe('9.5');
    expect(row!.sumMovements).toBe('9.5');
    expect(row!.diff).toBe('0');
    expect(row!.isCorrect).toBe(true);
  });

  it('mismatch: a balance changed outside the ledger is reported', async () => {
    const p = await newProduct(org, 'mismatch');
    await post(org, warehouse, p, '5');

    // Owner role edits the balance directly, bypassing the ledger.
    await db
      .update(schema.stockBalances)
      .set({ quantity: '8' })
      .where(
        and(
          eq(schema.stockBalances.warehouseId, warehouse),
          eq(schema.stockBalances.productId, p),
        ),
      );

    const result = await recon.verifyAll(org);
    const row = result.details.find((r) => r.warehouseId === warehouse && r.productId === p);

    expect(row).toBeDefined();
    expect(row!.isCorrect).toBe(false);
    expect(Number(row!.diff)).toBe(3);
    expect(result.mismatches).toBeGreaterThanOrEqual(1);
    expect(result.totalRows).toBe(result.details.length);
  });

  it('tenant: a reconcile for one org never returns another org rows', async () => {
    const pOther = await newProduct(otherOrg, 'tenant');
    await post(otherOrg, otherWarehouse, pOther, '4');

    const rows = await recon.reconcile(org);

    expect(rows.some((r) => r.warehouseId === otherWarehouse)).toBe(false);
    expect(rows.every((r) => r.warehouseId !== otherWarehouse)).toBe(true);
  });
});
