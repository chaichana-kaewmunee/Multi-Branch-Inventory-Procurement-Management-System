import path from 'node:path';
import dotenv from 'dotenv';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from './index.js';

// .env lives at the monorepo root; scripts may run with a different cwd
dotenv.config({ path: path.resolve(import.meta.dir, '../../.env') });

const DEMO_PASSWORD = 'Password!123';

const DEMO_USERS = [
  { role: 'owner', email: 'owner@stockflow.local', displayName: 'Demo Owner' },
  { role: 'admin', email: 'admin@stockflow.local', displayName: 'Demo Admin' },
  { role: 'manager', email: 'manager@stockflow.local', displayName: 'Demo Manager' },
  { role: 'staff', email: 'staff@stockflow.local', displayName: 'Demo Staff' },
  { role: 'auditor', email: 'auditor@stockflow.local', displayName: 'Demo Auditor' },
] as const;

async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error(
      'Refusing to seed default demo accounts in production (NODE_ENV=production). ' +
        'Set ALLOW_DEMO_SEED=true explicitly only on an isolated demo environment.',
    );
  }

  const db = getDb();
  await seedRbac(db);

  // 1. Demo organization
  let [org] = await db
    .select()
    .from(schema.organizations)
    .where(eq(schema.organizations.slug, 'stockflow-demo'))
    .limit(1);
  if (!org) {
    [org] = await db
      .insert(schema.organizations)
      .values({ name: 'STOCKFLOW Demo Corp', slug: 'stockflow-demo', status: 'active' })
      .returning();
  }
  const orgId = org!.id;

  // 2. Demo branch & warehouse
  let [branch] = await db
    .select()
    .from(schema.branches)
    .where(and(eq(schema.branches.organizationId, orgId), eq(schema.branches.code, 'BKK-01')))
    .limit(1);
  if (!branch) {
    [branch] = await db
      .insert(schema.branches)
      .values({ organizationId: orgId, name: 'Bangkok HQ', code: 'BKK-01' })
      .returning();
  }

  let [wh] = await db
    .select()
    .from(schema.warehouses)
    .where(and(eq(schema.warehouses.organizationId, orgId), eq(schema.warehouses.code, 'WH-BKK-01')))
    .limit(1);
  if (!wh) {
    [wh] = await db
      .insert(schema.warehouses)
      .values({ organizationId: orgId, branchId: branch!.id, code: 'WH-BKK-01', name: 'Main Warehouse' })
      .returning();
  }

  // 3. Demo users (one per role)
  const passwordHash = await Bun.password.hash(DEMO_PASSWORD, {
    algorithm: 'argon2id',
    memoryCost: 65536,
    timeCost: 3,
  });

  let ownerUserId = '';
  for (const u of DEMO_USERS) {
    let [user] = await db.select().from(schema.users).where(eq(schema.users.email, u.email)).limit(1);
    if (!user) {
      [user] = await db
        .insert(schema.users)
        .values({ email: u.email, passwordHash, displayName: u.displayName })
        .returning();
    }
    if (u.role === 'owner') ownerUserId = user!.id;

    let [membership] = await db
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.organizationId, orgId), eq(schema.memberships.userId, user!.id)))
      .limit(1);
    if (!membership) {
      [membership] = await db
        .insert(schema.memberships)
        .values({ organizationId: orgId, userId: user!.id, status: 'active' })
        .returning();
    }

    await db
      .insert(schema.userBranchAccess)
      .values({ membershipId: membership!.id, branchId: branch!.id })
      .onConflictDoNothing();

    const [roleRow] = await db.select({ id: schema.roles.id }).from(schema.roles).where(eq(schema.roles.name, u.role)).limit(1);
    if (roleRow) {
      await db
        .insert(schema.membershipRoles)
        .values({ membershipId: membership!.id, roleId: roleRow.id })
        .onConflictDoNothing();
    }
  }

  // 4. Sample catalog & stock
  let [unit] = await db
    .select()
    .from(schema.productUnits)
    .where(and(eq(schema.productUnits.organizationId, orgId), eq(schema.productUnits.name, 'pcs')))
    .limit(1);
  if (!unit) {
    [unit] = await db
      .insert(schema.productUnits)
      .values({ organizationId: orgId, name: 'pcs', dimension: 'unit' })
      .returning();
  }

  const sampleProducts: Array<{
    sku: string;
    name: string;
    qty: string;
    cost: string;
    binLocation: string;
    variantAttributes: Record<string, string>;
  }> = [
    {
      sku: 'DEMO-001',
      name: 'Wireless Barcode Scanner',
      qty: '25.000',
      cost: '1250.000',
      binLocation: 'A-01-01',
      variantAttributes: { color: 'Matte Black', connectivity: '2.4GHz + BT' },
    },
    {
      sku: 'DEMO-002',
      name: 'Thermal Label Printer',
      qty: '4.000',
      cost: '4800.000',
      binLocation: 'A-02-03',
      variantAttributes: { width: '4x6 in', interface: 'USB + LAN' },
    },
    {
      sku: 'DEMO-003',
      name: 'Shipping Box (Medium)',
      qty: '120.000',
      cost: '18.500',
      binLocation: 'B-04-02',
      variantAttributes: { size: '30x20x15 cm', ply: '3-layer' },
    },
  ];

  let [demoCategory] = await db
    .select()
    .from(schema.productCategories)
    .where(and(eq(schema.productCategories.organizationId, orgId), eq(schema.productCategories.name, 'Warehouse Hardware')))
    .limit(1);
  if (!demoCategory) {
    [demoCategory] = await db
      .insert(schema.productCategories)
      .values({ organizationId: orgId, name: 'Warehouse Hardware' })
      .returning();
  }

  for (const p of sampleProducts) {
    let [prod] = await db
      .select()
      .from(schema.products)
      .where(and(eq(schema.products.organizationId, orgId), eq(schema.products.sku, p.sku)))
      .limit(1);
    if (!prod) {
      [prod] = await db
        .insert(schema.products)
        .values({
          organizationId: orgId,
          sku: p.sku,
          name: p.name,
          categoryId: demoCategory!.id,
          unitId: unit!.id,
          unitCost: p.cost,
          binLocation: p.binLocation,
          variantAttributes: p.variantAttributes,
        })
        .returning();

      await db.insert(schema.stockBalances).values({
        organizationId: orgId,
        warehouseId: wh!.id,
        productId: prod!.id,
        quantity: p.qty,
        unitCost: p.cost,
      });

      await db.insert(schema.stockMovements).values({
        organizationId: orgId,
        warehouseId: wh!.id,
        productId: prod!.id,
        movementType: 'receive',
        quantity: p.qty,
        unitCost: p.cost,
        referenceType: 'demo_seed',
        referenceId: crypto.randomUUID(),
        createdBy: ownerUserId,
      });
    }
  }

  let [supplier] = await db
    .select()
    .from(schema.suppliers)
    .where(and(eq(schema.suppliers.organizationId, orgId), eq(schema.suppliers.name, 'Acme Supply Co.')))
    .limit(1);
  if (!supplier) {
    [supplier] = await db
      .insert(schema.suppliers)
      .values({ organizationId: orgId, name: 'Acme Supply Co.', email: 'sales@acme-demo.local', phone: '02-123-4567' })
      .returning();
  }

  // 5. Sample Purchase Orders (PO) & Goods Receipts (GRN)
  const [firstProd] = await db
    .select()
    .from(schema.products)
    .where(and(eq(schema.products.organizationId, orgId), eq(schema.products.sku, 'DEMO-001')))
    .limit(1);

  if (firstProd && supplier) {
    let [po1] = await db
      .select()
      .from(schema.purchaseOrders)
      .where(and(eq(schema.purchaseOrders.organizationId, orgId), eq(schema.purchaseOrders.documentNo, 'PO-2026-00001')))
      .limit(1);
    if (!po1) {
      [po1] = await db
        .insert(schema.purchaseOrders)
        .values({
          organizationId: orgId,
          warehouseId: wh!.id,
          supplierId: supplier.id,
          documentNo: 'PO-2026-00001',
          status: 'partially_received',
          expectedDate: new Date('2026-12-20'),
          createdBy: ownerUserId,
          approvedBy: ownerUserId,
        })
        .returning();

      const [poi1] = await db
        .insert(schema.purchaseOrderItems)
        .values({
          organizationId: orgId,
          purchaseOrderId: po1!.id,
          productId: firstProd.id,
          quantity: '20.000',
          receivedQuantity: '10.000',
          unitCost: '1500.00',
        })
        .returning();

      const [grn1] = await db
        .insert(schema.goodsReceipts)
        .values({
          organizationId: orgId,
          purchaseOrderId: po1!.id,
          warehouseId: wh!.id,
          documentNo: 'GRN-2026-000001',
          status: 'posted',
          receivedBy: ownerUserId,
        })
        .returning();

      await db.insert(schema.goodsReceiptItems).values({
        organizationId: orgId,
        goodsReceiptId: grn1!.id,
        purchaseOrderItemId: poi1!.id,
        productId: firstProd.id,
        quantity: '10.000',
        damagedQuantity: '0.000',
      });

      const [grn2] = await db
        .insert(schema.goodsReceipts)
        .values({
          organizationId: orgId,
          purchaseOrderId: po1!.id,
          warehouseId: wh!.id,
          documentNo: 'GRN-2026-000002',
          status: 'recorded',
          receivedBy: ownerUserId,
        })
        .returning();

      await db.insert(schema.goodsReceiptItems).values({
        organizationId: orgId,
        goodsReceiptId: grn2!.id,
        purchaseOrderItemId: poi1!.id,
        productId: firstProd.id,
        quantity: '5.000',
        damagedQuantity: '0.000',
      });
    }

    const [po2] = await db
      .select()
      .from(schema.purchaseOrders)
      .where(and(eq(schema.purchaseOrders.organizationId, orgId), eq(schema.purchaseOrders.documentNo, 'PO-2026-00002')))
      .limit(1);
    if (!po2) {
      const [createdPo2] = await db
        .insert(schema.purchaseOrders)
        .values({
          organizationId: orgId,
          warehouseId: wh!.id,
          supplierId: supplier.id,
          documentNo: 'PO-2026-00002',
          status: 'draft',
          expectedDate: new Date('2026-12-25'),
          createdBy: ownerUserId,
        })
        .returning();

      await db.insert(schema.purchaseOrderItems).values({
        organizationId: orgId,
        purchaseOrderId: createdPo2!.id,
        productId: firstProd.id,
        quantity: '15.000',
        receivedQuantity: '0.000',
        unitCost: '1450.00',
      });
    }

    // 6. V1.1 Sample Data: Purchase Requisition, Quarantine, Reservation, Cycle Count Schedule
    const [existingPr] = await db
      .select()
      .from(schema.purchaseRequisitions)
      .where(and(eq(schema.purchaseRequisitions.organizationId, orgId), eq(schema.purchaseRequisitions.documentNo, 'PR-2026-00001')))
      .limit(1);
    if (!existingPr) {
      const [pr] = await db
        .insert(schema.purchaseRequisitions)
        .values({
          organizationId: orgId,
          warehouseId: wh!.id,
          documentNo: 'PR-2026-00001',
          status: 'approved',
          reason: 'Restock barcode scanners for Q1',
          neededByDate: new Date('2026-12-30'),
          createdBy: ownerUserId,
          approvedBy: ownerUserId,
        })
        .returning();
      await db.insert(schema.purchaseRequisitionItems).values({
        organizationId: orgId,
        requisitionId: pr!.id,
        productId: firstProd.id,
        quantity: '10.000',
        estimatedUnitCost: '1250.0000',
      });
    }

    const [grnForQ] = await db
      .select()
      .from(schema.goodsReceipts)
      .where(and(eq(schema.goodsReceipts.organizationId, orgId), eq(schema.goodsReceipts.documentNo, 'GRN-2026-000001')))
      .limit(1);
    if (grnForQ) {
      const [existingQ] = await db
        .select()
        .from(schema.quarantineRecords)
        .where(and(eq(schema.quarantineRecords.organizationId, orgId), eq(schema.quarantineRecords.goodsReceiptId, grnForQ.id)))
        .limit(1);
      if (!existingQ) {
        await db.insert(schema.quarantineRecords).values({
          organizationId: orgId,
          goodsReceiptId: grnForQ.id,
          warehouseId: wh!.id,
          productId: firstProd.id,
          quantity: '2.000',
          status: 'open',
          notes: 'Damaged casing reported on receiving',
        });
      }
    }

    const [existingRes] = await db
      .select()
      .from(schema.stockReservations)
      .where(and(eq(schema.stockReservations.organizationId, orgId), eq(schema.stockReservations.productId, firstProd.id)))
      .limit(1);
    if (!existingRes) {
      await db.insert(schema.stockReservations).values({
        organizationId: orgId,
        warehouseId: wh!.id,
        productId: firstProd.id,
        quantity: '3.000',
        referenceType: 'order',
        notes: 'Reserved for Branch Transfer #1',
        status: 'active',
        createdBy: ownerUserId,
      });
      await db
        .update(schema.stockBalances)
        .set({ reservedQuantity: '3.000' })
        .where(
          and(
            eq(schema.stockBalances.organizationId, orgId),
            eq(schema.stockBalances.warehouseId, wh!.id),
            eq(schema.stockBalances.productId, firstProd.id),
          ),
        );
    }

    const [existingSched] = await db
      .select()
      .from(schema.cycleCountSchedules)
      .where(and(eq(schema.cycleCountSchedules.organizationId, orgId), eq(schema.cycleCountSchedules.name, 'Monthly Hardware Count')))
      .limit(1);
    if (!existingSched) {
      await db.insert(schema.cycleCountSchedules).values({
        organizationId: orgId,
        warehouseId: wh!.id,
        name: 'Monthly Hardware Count',
        frequencyDays: 30,
        nextDueDate: new Date(),
        createdBy: ownerUserId,
      });
    }
  }

  console.log('Demo seed complete for organization: STOCKFLOW Demo Corp');
  await closeDb();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
