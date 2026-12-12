import { Elysia, t } from 'elysia';
import { requireSession } from './auth.js';
import { authorize, resolveAllowedWarehouseIds, resolveEntityBranch, resolveWarehouseBranch } from '../auth/rbac.js';
import {
  cancelStockCount,
  createStockCount,
  getStockCount,
  listStockCounts,
  reconcileStockCount,
  recordStockCountItems,
  submitStockCount,
} from '../inventory/stock-count-service.js';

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
  return { ok: true as const, orgId: result.access.organizationId, userId: session.ctx.userId, branchIds: result.access.branchIds };
}

export const stockCountRoutes = new Elysia({ prefix: '/api/v1/stock-counts' })
  .get(
    '/',
    async ({ query, request, set }) => {
      const g = await gate(request, 'count.read');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const r = await listStockCounts(g.orgId, {
        warehouseId: query.warehouseId,
        status: query.status,
        page: query.page,
        limit: query.limit,
      });
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      const allowedWh = await resolveAllowedWarehouseIds(g.orgId, g.branchIds);
      if (allowedWh !== null) {
        const filtered = r.value.items.filter((i) => allowedWh.has(i.warehouseId));
        return { success: true, data: { ...r.value, items: filtered, total: filtered.length } };
      }
      return { success: true, data: r.value };
    },
    {
      query: t.Object({
        warehouseId: t.Optional(t.String()),
        status: t.Optional(t.String()),
        page: t.Optional(t.Numeric()),
        limit: t.Optional(t.Numeric()),
      }),
    },
  )
  .get('/:id', async ({ params, request, set }) => {
    const g = await gate(request, 'count.read');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const branchId = await resolveEntityBranch('stock_count', g.orgId, params.id);
    if (branchId) {
      const bg = await gate(request, 'count.read', branchId);
      if (!bg.ok) {
        set.status = bg.status;
        return bg.body;
      }
    }
    const r = await getStockCount(g.orgId, params.id);
    if (!r.ok) {
      set.status = r.error.status;
      return errorBody(r.error.code, r.error.message);
    }
    return { success: true, data: r.value };
  })
  .post(
    '/',
    async ({ body, request, set }) => {
      const g = await gate(request, 'count.create');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const branchId = await resolveWarehouseBranch(g.orgId, body.warehouseId);
      if (branchId) {
        const bg = await gate(request, 'count.create', branchId);
        if (!bg.ok) {
          set.status = bg.status;
          return bg.body;
        }
      }
      const r = await createStockCount(g.orgId, g.userId, body);
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      return { success: true, data: r.value };
    },
    {
      body: t.Object({
        warehouseId: t.String(),
        referencePeriod: t.String(),
        productIds: t.Optional(t.Array(t.String())),
      }),
    },
  )
  .post(
    '/:id/items',
    async ({ params, body, request, set }) => {
      const g = await gate(request, 'count.update');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const branchId = await resolveEntityBranch('stock_count', g.orgId, params.id);
      if (branchId) {
        const bg = await gate(request, 'count.update', branchId);
        if (!bg.ok) {
          set.status = bg.status;
          return bg.body;
        }
      }
      const r = await recordStockCountItems(g.orgId, g.userId, params.id, body.items);
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      return { success: true, data: r.value };
    },
    {
      body: t.Object({
        items: t.Array(
          t.Object({
            productId: t.String(),
            countedQuantity: t.String(),
          }),
        ),
      }),
    },
  )
  .post('/:id/submit', async ({ params, request, set }) => {
    const g = await gate(request, 'count.create');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const branchId = await resolveEntityBranch('stock_count', g.orgId, params.id);
    if (branchId) {
      const bg = await gate(request, 'count.create', branchId);
      if (!bg.ok) {
        set.status = bg.status;
        return bg.body;
      }
    }
    const r = await submitStockCount(g.orgId, g.userId, params.id);
    if (!r.ok) {
      set.status = r.error.status;
      return errorBody(r.error.code, r.error.message);
    }
    return { success: true, data: r.value };
  })
  .post('/:id/reconcile', async ({ params, request, set }) => {
    const g = await gate(request, 'count.reconcile');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const branchId = await resolveEntityBranch('stock_count', g.orgId, params.id);
    if (branchId) {
      const bg = await gate(request, 'count.reconcile', branchId);
      if (!bg.ok) {
        set.status = bg.status;
        return bg.body;
      }
    }
    const r = await reconcileStockCount(g.orgId, g.userId, params.id);
    if (!r.ok) {
      set.status = r.error.status;
      return errorBody(r.error.code, r.error.message);
    }
    return { success: true, data: r.value };
  })
  .post('/:id/cancel', async ({ params, request, set }) => {
    const g = await gate(request, 'count.create');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const branchId = await resolveEntityBranch('stock_count', g.orgId, params.id);
    if (branchId) {
      const bg = await gate(request, 'count.create', branchId);
      if (!bg.ok) {
        set.status = bg.status;
        return bg.body;
      }
    }
    const r = await cancelStockCount(g.orgId, g.userId, params.id);
    if (!r.ok) {
      set.status = r.error.status;
      return errorBody(r.error.code, r.error.message);
    }
    return { success: true, data: r.value };
  });
