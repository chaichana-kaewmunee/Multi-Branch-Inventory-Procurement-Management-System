import { Elysia, t } from 'elysia';
import { requireSession } from './auth.js';
import { authorize, resolveAllowedWarehouseIds, resolveEntityBranch, resolveWarehouseBranch } from '../auth/rbac.js';
import {
  createGoodsReceipt,
  postGoodsReceipt,
  listGoodsReceipts,
  getGoodsReceipt,
  cancelGoodsReceipt,
} from '../procurement/goods-receipt-service.js';
import { idempotencyContextFromRequest } from '../idempotency.js';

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
const nonNegDecimal = t.String({ maxLength: 19, pattern: '^\\d+(\\.\\d{1,3})?$' });

export const goodsReceiptRoutes = new Elysia({ prefix: '/api/v1/goods-receipts' })
  .get(
    '/',
    async ({ query, request, set }) => {
      const g = await gate(request, 'receiving.read');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const allowedWh = await resolveAllowedWarehouseIds(g.orgId, g.branchIds, g.isOrgWide);
      const r = await listGoodsReceipts(g.orgId, {
        poId: query.poId,
        warehouseId: query.warehouseId,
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
        poId: t.Optional(uuid),
        warehouseId: t.Optional(uuid),
        page: t.Optional(t.Numeric({ minimum: 1 })),
        limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
      }),
    },
  )
  .get('/:id', async ({ params, request, set }) => {
    const g = await gate(request, 'receiving.read');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const branchId = await resolveEntityBranch('goods_receipt', g.orgId, params.id);
    if (!g.isOrgWide && branchId && !g.branchIds.has(branchId)) {
      set.status = 403;
      return errorBody('FORBIDDEN', 'Branch out of scope');
    }
    const r = await getGoodsReceipt(g.orgId, params.id);
    if (!r.ok) {
      set.status = r.error.status;
      return errorBody(r.error.code, r.error.message);
    }
    return { success: true, data: r.value };
  }, { params: t.Object({ id: uuid }) })
  .post(
    '/',
    async ({ body, request, set }) => {
      const g = await gate(request, 'receiving.create');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const branchId = await resolveWarehouseBranch(g.orgId, body.warehouseId);
      if (!g.isOrgWide && branchId && !g.branchIds.has(branchId)) {
        set.status = 403;
        return errorBody('FORBIDDEN', 'Branch out of scope');
      }
      const r = await createGoodsReceipt(g.orgId, g.userId, body);
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      return { success: true, data: r.value };
    },
    {
      body: t.Object({
        poId: uuid,
        warehouseId: uuid,
        receivedDate: t.String({ minLength: 1, maxLength: 64 }),
        notes: t.Optional(t.String({ maxLength: 1000 })),
        items: t.Array(
          t.Object({
            poItemId: uuid,
            receivedQuantity: nonNegDecimal,
            damagedQuantity: nonNegDecimal,
          }),
          { minItems: 1, maxItems: 100 },
        ),
      }),
    },
  )
  .post('/:id/post', async ({ params, request, set }) => {
    const g = await gate(request, 'receiving.post');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const branchId = await resolveEntityBranch('goods_receipt', g.orgId, params.id);
    if (!g.isOrgWide && branchId && !g.branchIds.has(branchId)) {
      set.status = 403;
      return errorBody('FORBIDDEN', 'Branch out of scope');
    }
    const idempotency = idempotencyContextFromRequest(request, null, g.userId);
    if ('error' in idempotency) {
      set.status = 422;
      return errorBody('VALIDATION_ERROR', 'Idempotency-Key must be at most 200 characters');
    }
    const r = await postGoodsReceipt(g.orgId, g.userId, params.id, idempotency.context);
    if (!r.ok) {
      set.status = r.error.status;
      return errorBody(r.error.code, r.error.message);
    }
    return { success: true, data: r.value };
  }, { params: t.Object({ id: uuid }) })
  .post('/:id/cancel', async ({ params, request, set }) => {
    const g = await gate(request, 'receiving.create');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const branchId = await resolveEntityBranch('goods_receipt', g.orgId, params.id);
    if (!g.isOrgWide && branchId && !g.branchIds.has(branchId)) {
      set.status = 403;
      return errorBody('FORBIDDEN', 'Branch out of scope');
    }
    const idempotency = idempotencyContextFromRequest(request, null, g.userId);
    if ('error' in idempotency) {
      set.status = 422;
      return errorBody('VALIDATION_ERROR', 'Idempotency-Key must be at most 200 characters');
    }
    const r = await cancelGoodsReceipt(g.orgId, g.userId, params.id, idempotency.context);
    if (!r.ok) {
      set.status = r.error.status;
      return errorBody(r.error.code, r.error.message);
    }
    return { success: true, data: r.value };
  }, { params: t.Object({ id: uuid }) });
