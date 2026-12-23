import { Elysia, t } from 'elysia';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import { authorize, resolveAllowedWarehouseIds, resolveWarehouseBranch } from '../auth/rbac.js';
import { requireSession } from './auth.js';
import { CounterService } from '../inventory/counter.js';
import { AuditService } from '../inventory/audit.js';
import { createPurchaseOrder } from '../procurement/purchase-order-service.js';
import { notifyApprovers } from '../notifications/in-app.js';

const audit = new AuditService();

function errorBody(code: string, message: string) {
  return { success: false as const, error: { code, message } };
}

async function gate(request: Request, permission: string, branchId?: string) {
  const session = await requireSession(request, request.method);
  if ('status' in session) {
    return { ok: false as const, status: session.status, body: errorBody(session.code, session.message) };
  }
  const result = await authorize({
    userId: session.ctx.userId,
    organizationHeader: request.headers.get('x-active-organization'),
    permission,
    branchId,
  });
  if ('status' in result) {
    return { ok: false as const, status: result.status, body: errorBody(result.code, result.message) };
  }
  return {
    ok: true as const,
    orgId: result.access.organizationId,
    userId: session.ctx.userId,
    branchIds: result.access.branchIds,
    isOrgWide: result.access.isOrgWide,
  };
}

const uuid = t.String({ format: 'uuid' });

export const purchaseRequisitionRoutes = new Elysia({ prefix: '/api/v1/purchase-requisitions' })
  .get('/', async ({ request, set }) => {
    const g = await gate(request, 'purchase.read');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const allowedWh = await resolveAllowedWarehouseIds(g.orgId, g.branchIds, g.isOrgWide);
    const db = getDb();
    const where = [eq(schema.purchaseRequisitions.organizationId, g.orgId)];
    if (allowedWh !== null) {
      if (allowedWh.size === 0) where.push(sql`false`);
      else where.push(inArray(schema.purchaseRequisitions.warehouseId, Array.from(allowedWh)));
    }
    const items = await db
      .select()
      .from(schema.purchaseRequisitions)
      .where(and(...where))
      .orderBy(desc(schema.purchaseRequisitions.createdAt))
      .limit(50);
    return { success: true, data: { items } };
  })
  .get(
    '/:id',
    async ({ params, request, set }) => {
      const g = await gate(request, 'purchase.read');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const db = getDb();
      const [pr] = await db
        .select()
        .from(schema.purchaseRequisitions)
        .where(and(eq(schema.purchaseRequisitions.id, params.id), eq(schema.purchaseRequisitions.organizationId, g.orgId)))
        .limit(1);
      if (!pr) {
        set.status = 404;
        return errorBody('NOT_FOUND', 'Purchase requisition not found');
      }
      const branchId = await resolveWarehouseBranch(g.orgId, pr.warehouseId);
      if (!g.isOrgWide && branchId && !g.branchIds.has(branchId)) {
        set.status = 403;
        return errorBody('FORBIDDEN', 'Branch out of scope');
      }
      const items = await db
        .select()
        .from(schema.purchaseRequisitionItems)
        .where(eq(schema.purchaseRequisitionItems.requisitionId, pr.id));
      return { success: true, data: { ...pr, items } };
    },
    { params: t.Object({ id: uuid }) },
  )
  .post(
    '/',
    async ({ body, request, set }) => {
      const g = await gate(request, 'purchase.create');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const branchId = await resolveWarehouseBranch(g.orgId, body.warehouseId);
      if (!g.isOrgWide && branchId && !g.branchIds.has(branchId)) {
        set.status = 403;
        return errorBody('FORBIDDEN', 'Branch out of scope');
      }
      const db = getDb();
      const created = await db.transaction(async (tx) => {
        const [wh] = await tx
          .select({ id: schema.warehouses.id, isActive: schema.warehouses.isActive })
          .from(schema.warehouses)
          .where(and(eq(schema.warehouses.id, body.warehouseId), eq(schema.warehouses.organizationId, g.orgId)))
          .limit(1);
        if (!wh || !wh.isActive) throw new Error('Warehouse not found or inactive');

        const productIds = [...new Set(body.items.map((i) => i.productId))];
        const found = await tx
          .select({ id: schema.products.id, status: schema.products.status })
          .from(schema.products)
          .where(and(eq(schema.products.organizationId, g.orgId), inArray(schema.products.id, productIds)));
        if (found.length !== productIds.length || found.some((p) => p.status !== 'active')) {
          throw new Error('One or more products not found or inactive');
        }

        const docNo = await CounterService.increment(tx, g.orgId, 'PR', new Date().getFullYear(), 5);
        const [pr] = await tx
          .insert(schema.purchaseRequisitions)
          .values({
            organizationId: g.orgId,
            warehouseId: body.warehouseId,
            documentNo: docNo,
            status: 'draft',
            reason: body.reason.trim(),
            neededByDate: body.neededByDate ? new Date(body.neededByDate) : null,
            createdBy: g.userId,
          })
          .returning();

        await tx.insert(schema.purchaseRequisitionItems).values(
          body.items.map((i) => ({
            organizationId: g.orgId,
            requisitionId: pr!.id,
            productId: i.productId,
            quantity: String(i.quantity),
            estimatedUnitCost: String(i.estimatedUnitCost ?? 0),
          })),
        );

        await audit.log(
          {
            organizationId: g.orgId,
            userId: g.userId,
            action: 'PR_CREATED',
            entityType: 'purchase_requisition',
            entityId: pr!.id,
            metadata: { documentNo: docNo },
          },
          tx,
        );
        return pr!;
      });
      set.status = 201;
      return { success: true, data: created };
    },
    {
      body: t.Object({
        warehouseId: uuid,
        reason: t.String({ minLength: 1, maxLength: 500 }),
        neededByDate: t.Optional(t.String({ format: 'date' })),
        items: t.Array(
          t.Object({
            productId: uuid,
            quantity: t.Number({ exclusiveMinimum: 0, maximum: 9_000_000_000_000 }),
            estimatedUnitCost: t.Optional(t.Number({ minimum: 0, maximum: 900_000_000_000 })),
          }),
          { minItems: 1, maxItems: 100 },
        ),
      }),
    },
  )
  .post(
    '/:id/submit',
    async ({ params, request, set }) => {
      const g = await gate(request, 'purchase.create');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const db = getDb();
      const result = await db.transaction(async (tx) => {
        const [pr] = await tx
          .select()
          .from(schema.purchaseRequisitions)
          .where(and(eq(schema.purchaseRequisitions.id, params.id), eq(schema.purchaseRequisitions.organizationId, g.orgId)))
          .limit(1)
          .for('update');
        if (!pr) {
          return { ok: false as const, status: 404, body: errorBody('NOT_FOUND', 'Purchase requisition not found') };
        }
        const prBranchId = await resolveWarehouseBranch(g.orgId, pr.warehouseId);
        if (!g.isOrgWide && (!prBranchId || !g.branchIds.has(prBranchId))) {
          return { ok: false as const, status: 403, body: errorBody('FORBIDDEN', 'Branch out of scope') };
        }
        if (pr.status !== 'draft') {
          return { ok: false as const, status: 409, body: errorBody('INVALID_STATE_TRANSITION', 'Only draft PRs can be submitted') };
        }
        if (pr.createdBy !== g.userId) {
          return { ok: false as const, status: 403, body: errorBody('FORBIDDEN', 'Only the creator can submit this PR') };
        }
        const [updated] = await tx
          .update(schema.purchaseRequisitions)
          .set({ status: 'submitted' })
          .where(and(eq(schema.purchaseRequisitions.id, pr.id), eq(schema.purchaseRequisitions.status, 'draft')))
          .returning();
        if (!updated) {
          return { ok: false as const, status: 409, body: errorBody('INVALID_STATE_TRANSITION', 'Only draft PRs can be submitted') };
        }
        return { ok: true as const, data: updated, prBranchId };
      });
      if (!result.ok) {
        set.status = result.status;
        return result.body;
      }
      await notifyApprovers({
        organizationId: g.orgId,
        permission: 'purchase.approve',
        excludeUserId: g.userId,
        branchId: result.prBranchId,
        title: `PR ${result.data.documentNo} awaiting approval`,
        body: `Purchase Requisition ${result.data.documentNo} has been submitted for approval.`,
      });
      return { success: true, data: result.data };
    },
    { params: t.Object({ id: uuid }) },
  )
  .post(
    '/:id/approve',
    async ({ params, request, set }) => {
      const g = await gate(request, 'purchase.approve');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const db = getDb();
      const result = await db.transaction(async (tx) => {
        const [pr] = await tx
          .select()
          .from(schema.purchaseRequisitions)
          .where(and(eq(schema.purchaseRequisitions.id, params.id), eq(schema.purchaseRequisitions.organizationId, g.orgId)))
          .limit(1)
          .for('update');
        if (!pr) {
          return { ok: false as const, status: 404, body: errorBody('NOT_FOUND', 'Purchase requisition not found') };
        }
        const prBranchId = await resolveWarehouseBranch(g.orgId, pr.warehouseId);
        if (!g.isOrgWide && (!prBranchId || !g.branchIds.has(prBranchId))) {
          return { ok: false as const, status: 403, body: errorBody('FORBIDDEN', 'Branch out of scope') };
        }
        if (pr.status !== 'submitted') {
          return { ok: false as const, status: 409, body: errorBody('INVALID_STATE_TRANSITION', 'Only submitted PRs can be approved') };
        }
        if (pr.createdBy === g.userId) {
          return { ok: false as const, status: 409, body: errorBody('SELF_APPROVAL_BLOCKED', 'Creator cannot approve their own PR') };
        }
        const [updated] = await tx
          .update(schema.purchaseRequisitions)
          .set({ status: 'approved', approvedBy: g.userId })
          .where(and(eq(schema.purchaseRequisitions.id, pr.id), eq(schema.purchaseRequisitions.status, 'submitted')))
          .returning();
        if (!updated) {
          return { ok: false as const, status: 409, body: errorBody('INVALID_STATE_TRANSITION', 'Only submitted PRs can be approved') };
        }
        return { ok: true as const, data: updated };
      });
      if (!result.ok) {
        set.status = result.status;
        return result.body;
      }
      return { success: true, data: result.data };
    },
    { params: t.Object({ id: uuid }) },
  )
  .post(
    '/:id/reject',
    async ({ params, request, set }) => {
      const g = await gate(request, 'purchase.approve');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const db = getDb();
      const result = await db.transaction(async (tx) => {
        const [pr] = await tx
          .select()
          .from(schema.purchaseRequisitions)
          .where(and(eq(schema.purchaseRequisitions.id, params.id), eq(schema.purchaseRequisitions.organizationId, g.orgId)))
          .limit(1)
          .for('update');
        if (!pr) {
          return { ok: false as const, status: 404, body: errorBody('NOT_FOUND', 'Purchase requisition not found') };
        }
        const prBranchId = await resolveWarehouseBranch(g.orgId, pr.warehouseId);
        if (!g.isOrgWide && (!prBranchId || !g.branchIds.has(prBranchId))) {
          return { ok: false as const, status: 403, body: errorBody('FORBIDDEN', 'Branch out of scope') };
        }
        if (pr.status !== 'submitted') {
          return { ok: false as const, status: 409, body: errorBody('INVALID_STATE_TRANSITION', 'Only submitted PRs can be rejected') };
        }
        const [updated] = await tx
          .update(schema.purchaseRequisitions)
          .set({ status: 'rejected' })
          .where(and(eq(schema.purchaseRequisitions.id, pr.id), eq(schema.purchaseRequisitions.status, 'submitted')))
          .returning();
        if (!updated) {
          return { ok: false as const, status: 409, body: errorBody('INVALID_STATE_TRANSITION', 'Only submitted PRs can be rejected') };
        }
        return { ok: true as const, data: updated };
      });
      if (!result.ok) {
        set.status = result.status;
        return result.body;
      }
      return { success: true, data: result.data };
    },
    { params: t.Object({ id: uuid }) },
  )
  .post(
    '/:id/convert-to-po',
    async ({ params, body, request, set }) => {
      const g = await gate(request, 'purchase.create');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const db = getDb();
      const result = await db.transaction(async (tx) => {
        const [pr] = await tx
          .select()
          .from(schema.purchaseRequisitions)
          .where(and(eq(schema.purchaseRequisitions.id, params.id), eq(schema.purchaseRequisitions.organizationId, g.orgId)))
          .limit(1)
          .for('update');
        if (!pr) {
          return { ok: false as const, status: 404, body: errorBody('NOT_FOUND', 'Purchase requisition not found') };
        }
        const prBranchId = await resolveWarehouseBranch(g.orgId, pr.warehouseId);
        if (!g.isOrgWide && (!prBranchId || !g.branchIds.has(prBranchId))) {
          return { ok: false as const, status: 403, body: errorBody('FORBIDDEN', 'Branch out of scope') };
        }
        if (pr.status !== 'approved') {
          return { ok: false as const, status: 409, body: errorBody('INVALID_STATE_TRANSITION', 'Only approved PRs can be converted to PO') };
        }
        const items = await tx
          .select()
          .from(schema.purchaseRequisitionItems)
          .where(eq(schema.purchaseRequisitionItems.requisitionId, pr.id));

        const poRes = await createPurchaseOrder(
          g.orgId,
          g.userId,
          {
            supplierId: body.supplierId,
            warehouseId: pr.warehouseId,
            expectedDate: pr.neededByDate ? pr.neededByDate.toISOString().slice(0, 10) : undefined,
            items: items.map((i) => ({
              productId: i.productId,
              orderedQuantity: Number(i.quantity),
              unitCost: Number(i.estimatedUnitCost),
            })),
          },
          undefined,
          tx,
        );
        if (!poRes.ok) {
          return { ok: false as const, status: poRes.error.status, body: errorBody(poRes.error.code, poRes.error.message) };
        }

        const [updated] = await tx
          .update(schema.purchaseRequisitions)
          .set({ status: 'converted_to_po', convertedPoId: poRes.value.id })
          .where(and(eq(schema.purchaseRequisitions.id, pr.id), eq(schema.purchaseRequisitions.status, 'approved')))
          .returning();
        if (!updated) {
          return { ok: false as const, status: 409, body: errorBody('INVALID_STATE_TRANSITION', 'Only approved PRs can be converted to PO') };
        }

        return { ok: true as const, data: { requisition: updated, purchaseOrder: poRes.value } };
      });
      if (!result.ok) {
        set.status = result.status;
        return result.body;
      }
      return { success: true, data: result.data };
    },
    {
      params: t.Object({ id: uuid }),
      body: t.Object({ supplierId: uuid }),
    },
  );
