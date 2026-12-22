import { Elysia, t } from 'elysia';
import { requireSession } from './auth.js';
import { authorize, resolveAllowedWarehouseIds } from '../auth/rbac.js';
import { getInventoryValuation, getStockMovementsReport } from '../reports/service.js';

function errorBody(code: string, message: string) {
  return { success: false as const, error: { code, message } };
}

async function gate(request: Request) {
  const session = await requireSession(request, request.method);
  if ('status' in session) {
    return { ok: false as const, status: session.status, body: errorBody(session.code, session.message) };
  }
  const result = await authorize({
    userId: session.ctx.userId,
    organizationHeader: request.headers.get('x-active-organization'),
    permission: 'inventory.read',
  });
  if ('status' in result) {
    return { ok: false as const, status: result.status, body: errorBody(result.code, result.message) };
  }
  return {
    ok: true as const,
    orgId: result.access.organizationId,
    scope: await resolveAllowedWarehouseIds(
      result.access.organizationId,
      result.access.branchIds,
      result.access.isOrgWide,
    ),
  };
}

const uuid = t.String({ format: 'uuid' });
const dateStr = t.String({ maxLength: 64 });

export const inventoryRoutes = new Elysia({ prefix: '/api/v1/inventory' })
  .get(
    '/balances',
    async ({ query, request, set }) => {
      const g = await gate(request);
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const data = await getInventoryValuation(g.orgId, g.scope, {
        warehouseId: query.warehouseId,
        branchId: query.branchId,
        page: query.page,
        limit: query.limit,
      });
      return { success: true, data };
    },
    {
      query: t.Object({
        warehouseId: t.Optional(uuid),
        branchId: t.Optional(uuid),
        page: t.Optional(t.Numeric({ minimum: 1 })),
        limit: t.Optional(t.Numeric({ minimum: 1, maximum: 200 })),
      }),
    },
  )
  .get(
    '/movements',
    async ({ query, request, set }) => {
      const g = await gate(request);
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const data = await getStockMovementsReport(g.orgId, g.scope, {
        warehouseId: query.warehouseId,
        productId: query.productId,
        from: query.from,
        to: query.to,
        page: query.page,
        limit: query.limit,
      });
      return { success: true, data };
    },
    {
      query: t.Object({
        warehouseId: t.Optional(uuid),
        productId: t.Optional(uuid),
        from: t.Optional(dateStr),
        to: t.Optional(dateStr),
        page: t.Optional(t.Numeric({ minimum: 1 })),
        limit: t.Optional(t.Numeric({ minimum: 1, maximum: 200 })),
      }),
    },
  );
