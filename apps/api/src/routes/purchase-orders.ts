/**
 * Purchase order routes (Gate 4): create, list, get and lifecycle transitions.
 * Thin handler: session + CSRF, authorize() for org and permission, then the service.
 * The create body takes expectedDate only; order date is created_at (no order_date column yet).
 * PATCH (draft update) is not part of the current API.
 */
import { Elysia, t } from 'elysia';
import { authorize, resolveAllowedWarehouseIds, resolveEntityBranch, resolveWarehouseBranch } from '../auth/rbac.js';
import { requireSession } from './auth.js';
import {
  createPurchaseOrder,
  getPurchaseOrder,
  listPurchaseOrders,
  transitionPurchaseOrder,
} from '../procurement/purchase-order-service.js';
import { idempotencyContextFromRequest } from '../idempotency.js';

type ErrorBody = { success: false; error: { code: string; message: string } };

function errorBody(code: string, message: string): ErrorBody {
  return { success: false, error: { code, message } };
}

/** Session, CSRF (unsafe methods), active org membership and permission. */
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

const statusQuery = t.Optional(t.Union([t.Literal('draft'), t.Literal('submitted'), t.Literal('approved'), t.Literal('partially_received'), t.Literal('fully_received'), t.Literal('closed'), t.Literal('cancelled'), t.Literal('rejected')]));

export const purchaseOrderRoutes = new Elysia({ prefix: '/api/v1' })
  .post(
    '/purchase-orders',
    async ({ body, request, set }) => {
      const g = await gate(request, 'purchase.create');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const branchId = await resolveWarehouseBranch(g.orgId, body.warehouseId);
      if (branchId) {
        const bg = await gate(request, 'purchase.create', branchId);
        if (!bg.ok) {
          set.status = bg.status;
          return bg.body;
        }
      }
      const r = await createPurchaseOrder(g.orgId, g.userId, body);
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      set.status = 201;
      return { success: true, data: r.value };
    },
    {
      body: t.Object({
        supplierId: uuid,
        warehouseId: uuid,
        expectedDate: t.Optional(t.String({ format: 'date' })),
        items: t.Array(
          t.Object({
            productId: uuid,
            orderedQuantity: t.Number({ exclusiveMinimum: 0 }),
            unitCost: t.Number({ minimum: 0 }),
          }),
        ),
      }),
    },
  )
  .get(
    '/purchase-orders',
    async ({ query, request, set }) => {
      const g = await gate(request, 'purchase.read');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const allowedWh = await resolveAllowedWarehouseIds(g.orgId, g.branchIds, g.isOrgWide);
      const r = await listPurchaseOrders(g.orgId, {
        status: query.status,
        supplierId: query.supplierId,
        page: query.page,
        limit: query.limit,
        allowedWarehouseIds: allowedWh,
      });
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      return { success: true, data: r.value };
    },
    {
      query: t.Object({
        status: statusQuery,
        supplierId: t.Optional(uuid),
        page: t.Optional(t.Number({ minimum: 1 })),
        limit: t.Optional(t.Number({ minimum: 1, maximum: 100 })),
      }),
    },
  )
  .get(
    '/purchase-orders/:id',
    async ({ params, request, set }) => {
      const g = await gate(request, 'purchase.read');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const branchId = await resolveEntityBranch('purchase_order', g.orgId, params.id);
      if (branchId) {
        const bg = await gate(request, 'purchase.read', branchId);
        if (!bg.ok) {
          set.status = bg.status;
          return bg.body;
        }
      }
      const r = await getPurchaseOrder(g.orgId, params.id);
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      return { success: true, data: r.value };
    },
    { params: t.Object({ id: uuid }) },
  )
  .post(
    '/purchase-orders/:id/submit',
    async ({ params, request, set }) => {
      const g = await gate(request, 'purchase.create');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const branchId = await resolveEntityBranch('purchase_order', g.orgId, params.id);
      if (branchId) {
        const bg = await gate(request, 'purchase.create', branchId);
        if (!bg.ok) {
          set.status = bg.status;
          return bg.body;
        }
      }
      const idempotency = idempotencyContextFromRequest(request);
      if ('error' in idempotency) {
        set.status = 422;
        return errorBody('VALIDATION_ERROR', 'Idempotency-Key must be at most 200 characters');
      }
      const r = await transitionPurchaseOrder(g.orgId, g.userId, params.id, 'submit', { idempotency: idempotency.context });
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      return { success: true, data: r.value };
    },
    { params: t.Object({ id: uuid }) },
  )
  .post(
    '/purchase-orders/:id/approve',
    async ({ params, request, set }) => {
      const g = await gate(request, 'purchase.approve');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const branchId = await resolveEntityBranch('purchase_order', g.orgId, params.id);
      if (branchId) {
        const bg = await gate(request, 'purchase.approve', branchId);
        if (!bg.ok) {
          set.status = bg.status;
          return bg.body;
        }
      }
      const idempotency = idempotencyContextFromRequest(request);
      if ('error' in idempotency) {
        set.status = 422;
        return errorBody('VALIDATION_ERROR', 'Idempotency-Key must be at most 200 characters');
      }
      const r = await transitionPurchaseOrder(g.orgId, g.userId, params.id, 'approve', { idempotency: idempotency.context });
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      return { success: true, data: r.value };
    },
    { params: t.Object({ id: uuid }) },
  )
  .post(
    '/purchase-orders/:id/reject',
    async ({ body, params, request, set }) => {
      const g = await gate(request, 'purchase.approve');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const branchId = await resolveEntityBranch('purchase_order', g.orgId, params.id);
      if (branchId) {
        const bg = await gate(request, 'purchase.approve', branchId);
        if (!bg.ok) {
          set.status = bg.status;
          return bg.body;
        }
      }
      const idempotency = idempotencyContextFromRequest(request, { reason: body.reason });
      if ('error' in idempotency) {
        set.status = 422;
        return errorBody('VALIDATION_ERROR', 'Idempotency-Key must be at most 200 characters');
      }
      const r = await transitionPurchaseOrder(g.orgId, g.userId, params.id, 'reject', { reason: body.reason, idempotency: idempotency.context });
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      return { success: true, data: r.value };
    },
    {
      params: t.Object({ id: uuid }),
      body: t.Object({ reason: t.String({ minLength: 1, maxLength: 500 }) }),
    },
  )
  .post(
    '/purchase-orders/:id/cancel',
    async ({ params, request, set }) => {
      const g = await gate(request, 'purchase.update');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const branchId = await resolveEntityBranch('purchase_order', g.orgId, params.id);
      if (branchId) {
        const bg = await gate(request, 'purchase.update', branchId);
        if (!bg.ok) {
          set.status = bg.status;
          return bg.body;
        }
      }
      const idempotency = idempotencyContextFromRequest(request);
      if ('error' in idempotency) {
        set.status = 422;
        return errorBody('VALIDATION_ERROR', 'Idempotency-Key must be at most 200 characters');
      }
      const r = await transitionPurchaseOrder(g.orgId, g.userId, params.id, 'cancel', { idempotency: idempotency.context });
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      return { success: true, data: r.value };
    },
    { params: t.Object({ id: uuid }) },
  );
