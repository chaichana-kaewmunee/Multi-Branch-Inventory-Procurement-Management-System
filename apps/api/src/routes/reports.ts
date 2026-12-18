import { Elysia, t } from 'elysia';
import { requireSession } from './auth.js';
import { authorize, resolveAllowedWarehouseIds } from '../auth/rbac.js';
import {
  getDashboardReport,
  getInventoryValuation,
  getLowStockReport,
  getPurchaseSummaryReport,
  getStockAgingReport,
  getStockMovementsReport,
  toCsv,
} from '../reports/service.js';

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
    permission: 'report.read',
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

function csvResponse(filename: string, csv: string) {
  return new Response(csv, {
    status: 200,
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${filename}"`,
    },
  });
}

const uuid = t.String({ format: 'uuid' });
const dateStr = t.String({ maxLength: 64 });

export const reportRoutes = new Elysia({ prefix: '/api/v1/reports' })
  .get(
    '/dashboard',
    async ({ query, request, set }) => {
      const g = await gate(request);
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const data = await getDashboardReport(g.orgId, g.scope);
      if (query.format === 'csv') {
        const csv = toCsv(
          ['activeProducts', 'activeWarehouses', 'totalStockUnits', 'openPurchaseOrders', 'pendingTransfers', 'lowStockItems', 'totalMovements'],
          [[data.activeProducts, data.activeWarehouses, data.totalStockUnits, data.openPurchaseOrders, data.pendingTransfers, data.lowStockItems, data.totalMovements]],
        );
        return csvResponse('dashboard.csv', csv);
      }
      return { success: true, data };
    },
    { query: t.Object({ format: t.Optional(t.String()) }) },
  )
  .get(
    '/inventory-valuation',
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
      if (query.format === 'csv') {
        const csv = toCsv(
          ['warehouseCode', 'warehouseName', 'sku', 'productName', 'quantity', 'unitCost', 'totalValue'],
          data.items.map((i) => [i.warehouseCode, i.warehouseName, i.sku, i.productName, i.quantity, i.unitCost, i.totalValue]),
        );
        return csvResponse('inventory-valuation.csv', csv);
      }
      return { success: true, data };
    },
    {
      query: t.Object({
        warehouseId: t.Optional(uuid),
        branchId: t.Optional(uuid),
        page: t.Optional(t.Numeric({ minimum: 1 })),
        limit: t.Optional(t.Numeric({ minimum: 1, maximum: 200 })),
        format: t.Optional(t.String({ maxLength: 16 })),
      }),
    },
  )
  .get(
    '/stock-movements',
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
      if (query.format === 'csv') {
        const csv = toCsv(
          ['createdAt', 'warehouseCode', 'sku', 'productName', 'movementType', 'quantity', 'referenceType', 'referenceId'],
          data.items.map((i) => [i.createdAt.toISOString(), i.warehouseCode, i.sku, i.productName, i.movementType, i.quantity, i.referenceType, i.referenceId]),
        );
        return csvResponse('stock-movements.csv', csv);
      }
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
        format: t.Optional(t.String({ maxLength: 16 })),
      }),
    },
  )
  .get(
    '/purchase-summary',
    async ({ query, request, set }) => {
      const g = await gate(request);
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const data = await getPurchaseSummaryReport(g.orgId, g.scope, {
        supplierId: query.supplierId,
        from: query.from,
        to: query.to,
        page: query.page,
        limit: query.limit,
      });
      if (query.format === 'csv') {
        const csv = toCsv(
          ['supplierId', 'supplierName', 'poCount', 'openPoCount', 'receivedPoCount', 'totalAmount'],
          data.items.map((i) => [i.supplierId, i.supplierName, i.poCount, i.openPoCount, i.receivedPoCount, i.totalAmount]),
        );
        return csvResponse('purchase-summary.csv', csv);
      }
      return { success: true, data };
    },
    {
      query: t.Object({
        supplierId: t.Optional(uuid),
        from: t.Optional(dateStr),
        to: t.Optional(dateStr),
        page: t.Optional(t.Numeric({ minimum: 1 })),
        limit: t.Optional(t.Numeric({ minimum: 1, maximum: 200 })),
        format: t.Optional(t.String({ maxLength: 16 })),
      }),
    },
  )
  .get(
    '/stock-aging',
    async ({ query, request, set }) => {
      const g = await gate(request);
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const data = await getStockAgingReport(g.orgId, g.scope, {
        warehouseId: query.warehouseId,
        asOf: query.asOf,
        page: query.page,
        limit: query.limit,
      });
      if (query.format === 'csv') {
        const csv = toCsv(
          ['warehouseCode', 'sku', 'productName', 'quantity', 'lastReceivedAt', 'ageDays', 'bucket'],
          data.items.map((i) => [i.warehouseCode, i.sku, i.productName, i.quantity, i.lastReceivedAt, i.ageDays, i.bucket]),
        );
        return csvResponse('stock-aging.csv', csv);
      }
      return { success: true, data };
    },
    {
      query: t.Object({
        warehouseId: t.Optional(uuid),
        asOf: t.Optional(dateStr),
        page: t.Optional(t.Numeric({ minimum: 1 })),
        limit: t.Optional(t.Numeric({ minimum: 1, maximum: 200 })),
        format: t.Optional(t.String({ maxLength: 16 })),
      }),
    },
  )
  .get(
    '/low-stock',
    async ({ query, request, set }) => {
      const g = await gate(request);
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const data = await getLowStockReport(g.orgId, g.scope, {
        warehouseId: query.warehouseId,
        threshold: query.threshold,
        page: query.page,
        limit: query.limit,
      });
      if (query.format === 'csv') {
        const csv = toCsv(
          ['warehouseCode', 'warehouseName', 'sku', 'productName', 'quantity'],
          data.items.map((i) => [i.warehouseCode, i.warehouseName, i.sku, i.productName, i.quantity]),
        );
        return csvResponse('low-stock.csv', csv);
      }
      return { success: true, data };
    },
    {
      query: t.Object({
        warehouseId: t.Optional(uuid),
        threshold: t.Optional(t.Numeric({ minimum: 0 })),
        page: t.Optional(t.Numeric({ minimum: 1 })),
        limit: t.Optional(t.Numeric({ minimum: 1, maximum: 200 })),
        format: t.Optional(t.String({ maxLength: 16 })),
      }),
    },
  );
