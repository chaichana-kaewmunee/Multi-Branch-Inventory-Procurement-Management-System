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
        poId: t.Optional(t.String()),
        warehouseId: t.Optional(t.String()),
        page: t.Optional(t.Numeric()),
        limit: t.Optional(t.Numeric()),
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
    if (branchId) {
      const bg = await gate(request, 'receiving.read', branchId);
      if (!bg.ok) {
        set.status = bg.status;
        return bg.body;
      }
    }
    const r = await getGoodsReceipt(g.orgId, params.id);
    if (!r.ok) {
      set.status = r.error.status;
      return errorBody(r.error.code, r.error.message);
    }
    return { success: true, data: r.value };
  })
  .post(
    '/',
    async ({ body, request, set }) => {
      const g = await gate(request, 'receiving.create');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const branchId = await resolveWarehouseBranch(g.orgId, body.warehouseId);
      if (branchId) {
        const bg = await gate(request, 'receiving.create', branchId);
        if (!bg.ok) {
          set.status = bg.status;
          return bg.body;
        }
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
        poId: t.String(),
        warehouseId: t.String(),
        receivedDate: t.String(),
        notes: t.Optional(t.String()),
        items: t.Array(
          t.Object({
            poItemId: t.String(),
            receivedQuantity: t.String(),
            damagedQuantity: t.String(),
          }),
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
    if (branchId) {
      const bg = await gate(request, 'receiving.post', branchId);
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
    const r = await postGoodsReceipt(g.orgId, g.userId, params.id, idempotency.context);
    if (!r.ok) {
      set.status = r.error.status;
      return errorBody(r.error.code, r.error.message);
    }
    return { success: true, data: r.value };
  })
  .post('/:id/cancel', async ({ params, request, set }) => {
    const g = await gate(request, 'receiving.create');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const branchId = await resolveEntityBranch('goods_receipt', g.orgId, params.id);
    if (branchId) {
      const bg = await gate(request, 'receiving.create', branchId);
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
    const r = await cancelGoodsReceipt(g.orgId, g.userId, params.id, idempotency.context);
    if (!r.ok) {
      set.status = r.error.status;
      return errorBody(r.error.code, r.error.message);
    }
    return { success: true, data: r.value };
  });
