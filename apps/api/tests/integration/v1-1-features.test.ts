/**
 * V1.1 Zero-Budget Enhancements integration tests:
 * - Branches / Categories / Units CRUD
 * - Product variants, imageUrl, binLocation
 * - Purchase Requisitions (PR -> submit -> approve -> convert-to-po)
 * - Quarantine & Supplier Claims (GRN damagedQuantity -> quarantine -> resolve)
 * - Stock Reservations (reserve -> release + over-reserve rejection)
 * - Cycle Count Schedules (create -> run)
 * - Organizations & Member Invite (create org -> invite -> accept)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Elysia } from 'elysia';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from '@stockflow/database';
import { createSession } from '../../src/auth/service.js';
import { postStockMovement } from '../../src/inventory/stock.js';
import { catalogRoutes } from '../../src/routes/catalog.js';
import { inventoryRoutes } from '../../src/routes/inventory.js';
import { organizationRoutes } from '../../src/routes/organizations.js';
import { purchaseOrderRoutes } from '../../src/routes/purchase-orders.js';
import { purchaseRequisitionRoutes } from '../../src/routes/purchase-requisitions.js';
import { goodsReceiptRoutes } from '../../src/routes/goods-receipts.js';
import { quarantineRoutes } from '../../src/routes/quarantine.js';
import { stockCountRoutes } from '../../src/routes/stock-counts.js';
import { userApprovalRoutes } from '../../src/routes/users.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const app = new Elysia()
  .use(catalogRoutes)
  .use(inventoryRoutes)
  .use(organizationRoutes)
  .use(purchaseOrderRoutes)
  .use(purchaseRequisitionRoutes)
  .use(goodsReceiptRoutes)
  .use(quarantineRoutes)
  .use(stockCountRoutes)
  .use(userApprovalRoutes);

let orgId: string;
let branchId: string;
let warehouseId: string;
let supplierId: string;
let ownerSession: { token: string; csrf: string; userId: string };
let staffSession: { token: string; csrf: string; userId: string };
let inviteeSession: { token: string; csrf: string; userId: string };

async function roleId(name: string): Promise<string> {
  const [row] = await db.select({ id: schema.roles.id }).from(schema.roles).where(eq(schema.roles.name, name));
  if (!row) throw new Error(`role ${name} not seeded`);
  return row.id;
}

function req(
  method: string,
  path: string,
  s: { token: string; csrf: string },
  org: string | null,
  body?: unknown,
) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    cookie: `sf_session=${s.token}`,
    'x-csrf-token': s.csrf,
  };
  if (org) headers['x-active-organization'] = org;
  return app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

const json = async <T = unknown>(res: Response) =>
  (await res.json()) as { success: boolean; data?: T; error?: { code: string; message: string } };

beforeAll(async () => {
  await seedRbac(db);
  const [org] = await db
    .insert(schema.organizations)
    .values({ name: `V1.1 Org ${run}`, slug: `v11-org-${run}` })
    .returning({ id: schema.organizations.id });
  orgId = org!.id;

  const [b] = await db
    .insert(schema.branches)
    .values({ organizationId: orgId, code: `B1-${run}`, name: 'Main Branch' })
    .returning({ id: schema.branches.id });
  branchId = b!.id;

  const [wh] = await db
    .insert(schema.warehouses)
    .values({ organizationId: orgId, branchId, code: `WH1-${run}`, name: 'Main WH' })
    .returning({ id: schema.warehouses.id });
  warehouseId = wh!.id;

  const [sup] = await db
    .insert(schema.suppliers)
    .values({ organizationId: orgId, name: `Supplier ${run}` })
    .returning({ id: schema.suppliers.id });
  supplierId = sup!.id;

  async function makeUser(tag: string, roleName: string, withMembership = true) {
    const [u] = await db
      .insert(schema.users)
      .values({ email: `v11-${tag}-${run}@test.local`, passwordHash: 'x', displayName: tag })
      .returning({ id: schema.users.id });
    if (withMembership) {
      const [m] = await db
        .insert(schema.memberships)
        .values({ organizationId: orgId, userId: u!.id })
        .returning({ id: schema.memberships.id });
      await db.insert(schema.userBranchAccess).values({ membershipId: m!.id, branchId });
      await db.insert(schema.membershipRoles).values({ membershipId: m!.id, roleId: await roleId(roleName) });
    }
    const issued = await createSession(u!.id);
    return { token: issued.token, csrf: issued.csrfToken, userId: u!.id };
  }

  ownerSession = await makeUser('owner', 'owner');
  staffSession = await makeUser('staff', 'staff');
  inviteeSession = await makeUser('invitee', 'staff', false);
});

afterAll(async () => {
  await closeDb();
});

describe('V1.1 Zero-Budget Enhancements integration', () => {
  let unitId: string;
  let categoryId: string;
  let productId: string;

  it('supports Branches, Categories, Units CRUD and Product variants/imageUrl/binLocation', async () => {
    const bRes = await req('POST', '/api/v1/branches', ownerSession, orgId, {
      code: `B2-${run}`,
      name: 'Branch Two',
    });
    expect(bRes.status).toBe(201);

    const uRes = await req('POST', '/api/v1/units', ownerSession, orgId, {
      name: `Box-${run}`,
      dimension: 'unit',
    });
    expect(uRes.status).toBe(201);
    unitId = (await json<{ id: string }>(uRes)).data!.id;

    const cRes = await req('POST', '/api/v1/categories', ownerSession, orgId, {
      name: `Cat-${run}`,
    });
    expect(cRes.status).toBe(201);
    categoryId = (await json<{ id: string }>(cRes)).data!.id;

    const pRes = await req('POST', '/api/v1/products', ownerSession, orgId, {
      sku: `SKU-V11-${run}`,
      name: 'V1.1 Widget',
      categoryId,
      unitId,
      unitCost: '15.5',
      imageUrl: 'https://example.com/widget.png',
      binLocation: 'A-01-02',
      variantAttributes: { color: 'Black', size: 'M' },
    });
    expect(pRes.status).toBe(201);
    const pBody = await json<{ id: string; binLocation: string; variantAttributes: Record<string, string> }>(pRes);
    productId = pBody.data!.id;
    expect(pBody.data!.binLocation).toBe('A-01-02');
    expect(pBody.data!.variantAttributes).toEqual({ color: 'Black', size: 'M' });
  });

  it('runs Purchase Requisition workflow and converts approved PR to Draft PO', async () => {
    const createPr = await req('POST', '/api/v1/purchase-requisitions', staffSession, orgId, {
      warehouseId,
      reason: 'Low stock restock',
      items: [{ productId, quantity: 10, estimatedUnitCost: 15.5 }],
    });
    expect(createPr.status).toBe(201);
    const prId = (await json<{ id: string }>(createPr)).data!.id;

    const submitPr = await req('POST', `/api/v1/purchase-requisitions/${prId}/submit`, staffSession, orgId, {});
    expect(submitPr.status).toBe(200);

    // SoD: creator cannot approve own PR
    const selfApprove = await req('POST', `/api/v1/purchase-requisitions/${prId}/approve`, staffSession, orgId, {});
    expect(selfApprove.status).toBe(403);

    const approvePr = await req('POST', `/api/v1/purchase-requisitions/${prId}/approve`, ownerSession, orgId, {});
    expect(approvePr.status).toBe(200);

    const convert = await req('POST', `/api/v1/purchase-requisitions/${prId}/convert-to-po`, ownerSession, orgId, {
      supplierId,
    });
    expect(convert.status).toBe(200);
    const convBody = await json<{ requisition: { status: string }; purchaseOrder: { id: string; status: string } }>(convert);
    expect(convBody.data!.requisition.status).toBe('converted_to_po');
    expect(convBody.data!.purchaseOrder.status).toBe('draft');
  });

  it('logs damaged goods from GRN into Quarantine and resolves claim', async () => {
    const poRes = await req('POST', '/api/v1/purchase-orders', staffSession, orgId, {
      supplierId,
      warehouseId,
      items: [{ productId, orderedQuantity: 10, unitCost: 15.5 }],
    });
    const poId = (await json<{ id: string }>(poRes)).data!.id;
    await req('POST', `/api/v1/purchase-orders/${poId}/submit`, staffSession, orgId, {});
    await req('POST', `/api/v1/purchase-orders/${poId}/approve`, ownerSession, orgId, {});

    const [poItem] = await db
      .select({ id: schema.purchaseOrderItems.id })
      .from(schema.purchaseOrderItems)
      .where(eq(schema.purchaseOrderItems.purchaseOrderId, poId));

    const grnRes = await req('POST', '/api/v1/goods-receipts', staffSession, orgId, {
      poId,
      warehouseId,
      receivedDate: '2026-12-22',
      items: [{ poItemId: poItem!.id, receivedQuantity: '8', damagedQuantity: '2' }],
    });
    expect(grnRes.status).toBe(200);
    const grnId = (await json<{ grn: { id: string } }>(grnRes)).data!.grn.id;

    const postRes = await req('POST', `/api/v1/goods-receipts/${grnId}/post`, ownerSession, orgId, {});
    expect(postRes.status).toBe(200);

    const qList = await req('GET', '/api/v1/quarantine', ownerSession, orgId);
    expect(qList.status).toBe(200);
    const qItems = (await json<{ items: Array<{ id: string; status: string; quantity: string }> }>(qList)).data!.items;
    expect(qItems.length).toBeGreaterThan(0);
    const qId = qItems[0]!.id;

    const resolveRes = await req('POST', `/api/v1/quarantine/${qId}/resolve`, ownerSession, orgId, {
      status: 'claimed',
      notes: 'RMA-1001',
    });
    expect(resolveRes.status).toBe(200);
    expect((await json<{ status: string }>(resolveRes)).data!.status).toBe('claimed');
  });

  it('reserves and releases available stock while blocking over-reservation', async () => {
    await postStockMovement({
      organizationId: orgId,
      warehouseId,
      productId,
      delta: '5',
      movementType: 'adjustment',
      referenceType: 'test',
      referenceId: productId,
      createdBy: ownerSession.userId,
    });

    const overRes = await req('POST', '/api/v1/inventory/reservations', ownerSession, orgId, {
      warehouseId,
      productId,
      quantity: '999',
    });
    expect(overRes.status).toBe(409);

    const okRes = await req('POST', '/api/v1/inventory/reservations', ownerSession, orgId, {
      warehouseId,
      productId,
      quantity: '3',
      referenceType: 'order',
      notes: 'SO-100',
    });
    expect(okRes.status).toBe(201);
    const resId = (await json<{ id: string }>(okRes)).data!.id;

    const relRes = await req('POST', `/api/v1/inventory/reservations/${resId}/release`, ownerSession, orgId, {});
    expect(relRes.status).toBe(200);
    expect((await json<{ status: string }>(relRes)).data!.status).toBe('released');
  });

  it('creates and runs Cycle Count Schedules', async () => {
    const createSched = await req('POST', '/api/v1/stock-counts/schedules', ownerSession, orgId, {
      warehouseId,
      name: 'Monthly Cycle',
      frequencyDays: 30,
      nextDueDate: '2026-12-22',
    });
    expect(createSched.status).toBe(201);
    const schedId = (await json<{ id: string }>(createSched)).data!.id;

    const runRes = await req('POST', `/api/v1/stock-counts/schedules/${schedId}/run`, ownerSession, orgId, {});
    expect(runRes.status).toBe(200);
  });

  it('creates an Organization and invites + accepts a member', async () => {
    const invRes = await req('POST', '/api/v1/users/invite', ownerSession, orgId, {
      email: `v11-invitee-${run}@test.local`,
      roleName: 'staff',
      branchIds: [branchId],
    });
    expect(invRes.status).toBe(201);

    const acceptRes = await req('POST', `/api/v1/organizations/${orgId}/accept`, inviteeSession, null, {});
    expect(acceptRes.status).toBe(200);

    const newOrgRes = await req('POST', '/api/v1/organizations', ownerSession, null, {
      name: `New Org ${run}`,
      slug: `new-org-${run}`,
    });
    expect(newOrgRes.status).toBe(201);
  });
});
