/**
 * Purchase order routes (Gate 4): POST /api/v1/purchase-orders (create only, phase 2).
 * Thin handler: session + CSRF, authorize() for org and permission, then the service.
 * The body takes expectedDate only; order date is created_at (no order_date column yet).
 */
import { Elysia, t } from 'elysia';
import { authorize } from '../auth/rbac.js';
import { requireSession } from './auth.js';
import { createPurchaseOrder } from '../procurement/purchase-order-service.js';

type ErrorBody = { success: false; error: { code: string; message: string } };

function errorBody(code: string, message: string): ErrorBody {
  return { success: false, error: { code, message } };
}

/** Session, CSRF (unsafe methods), active org membership and permission. */
async function gate(request: Request, permission: string) {
  const session = await requireSession(request, request.method);
  if ('status' in session) {
    return { ok: false as const, status: session.status, body: errorBody(session.code, session.message) };
  }
  const result = await authorize({
    userId: session.ctx.userId,
    organizationHeader: request.headers.get('x-active-organization'),
    permission,
  });
  if ('status' in result) {
    return { ok: false as const, status: result.status, body: errorBody(result.code, result.message) };
  }
  return { ok: true as const, orgId: result.access.organizationId, userId: session.ctx.userId };
}

const uuid = t.String({ format: 'uuid' });

export const purchaseOrderRoutes = new Elysia({ prefix: '/api/v1' }).post(
  '/purchase-orders',
  async ({ body, request, set }) => {
    const g = await gate(request, 'purchase.create');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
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
);
