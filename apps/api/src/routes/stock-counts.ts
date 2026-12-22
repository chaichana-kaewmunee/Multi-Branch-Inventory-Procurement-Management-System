import { Elysia, t } from 'elysia';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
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
import { idempotencyContextFromRequest, IdempotencyError } from '../idempotency.js';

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

export const stockCountRoutes = new Elysia({ prefix: '/api/v1/stock-counts' })
  .get('/schedules', async ({ request, set }) => {
    const g = await gate(request, 'count.read');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const allowedWh = await resolveAllowedWarehouseIds(g.orgId, g.branchIds, g.isOrgWide);
    const db = getDb();
    const where = [eq(schema.cycleCountSchedules.organizationId, g.orgId)];
    if (allowedWh !== null) {
      if (allowedWh.size === 0) where.push(sql`false`);
      else where.push(inArray(schema.cycleCountSchedules.warehouseId, Array.from(allowedWh)));
    }
    const items = await db
      .select({
        id: schema.cycleCountSchedules.id,
        warehouseId: schema.cycleCountSchedules.warehouseId,
        warehouseCode: schema.warehouses.code,
        name: schema.cycleCountSchedules.name,
        frequencyDays: schema.cycleCountSchedules.frequencyDays,
        nextDueDate: schema.cycleCountSchedules.nextDueDate,
        lastRunAt: schema.cycleCountSchedules.lastRunAt,
        isActive: schema.cycleCountSchedules.isActive,
      })
      .from(schema.cycleCountSchedules)
      .innerJoin(schema.warehouses, eq(schema.cycleCountSchedules.warehouseId, schema.warehouses.id))
      .where(and(...where))
      .orderBy(desc(schema.cycleCountSchedules.nextDueDate))
      .limit(50);
    return { success: true, data: { items } };
  })
  .post(
    '/schedules',
    async ({ body, request, set }) => {
      const g = await gate(request, 'count.create');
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
      const [created] = await db
        .insert(schema.cycleCountSchedules)
        .values({
          organizationId: g.orgId,
          warehouseId: body.warehouseId,
          name: body.name.trim(),
          frequencyDays: body.frequencyDays,
          nextDueDate: new Date(body.nextDueDate),
          createdBy: g.userId,
        })
        .returning();
      set.status = 201;
      return { success: true, data: created };
    },
    {
      body: t.Object({
        warehouseId: uuid,
        name: t.String({ minLength: 1, maxLength: 200 }),
        frequencyDays: t.Integer({ minimum: 1, maximum: 365 }),
        nextDueDate: t.String({ format: 'date' }),
      }),
    },
  )
  .post(
    '/schedules/:id/run',
    async ({ params, request, set }) => {
      const g = await gate(request, 'count.create');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const db = getDb();
      const [schedule] = await db
        .select()
        .from(schema.cycleCountSchedules)
        .where(and(eq(schema.cycleCountSchedules.id, params.id), eq(schema.cycleCountSchedules.organizationId, g.orgId)))
        .limit(1);
      if (!schedule) {
        set.status = 404;
        return errorBody('NOT_FOUND', 'Cycle count schedule not found');
      }
      const branchId = await resolveWarehouseBranch(g.orgId, schedule.warehouseId);
      if (!g.isOrgWide && branchId && !g.branchIds.has(branchId)) {
        set.status = 403;
        return errorBody('FORBIDDEN', 'Branch out of scope');
      }
      const now = new Date();
      const r = await createStockCount(g.orgId, g.userId, {
        warehouseId: schedule.warehouseId,
        referencePeriod: `${schedule.name.slice(0, 12)}-${now.toISOString().slice(0, 10)}`.slice(0, 20),
      });
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      const nextDue = new Date(now.getTime() + schedule.frequencyDays * 86_400_000);
      await db
        .update(schema.cycleCountSchedules)
        .set({ lastRunAt: now, nextDueDate: nextDue })
        .where(eq(schema.cycleCountSchedules.id, schedule.id));
      return { success: true, data: r.value };
    },
    { params: t.Object({ id: uuid }) },
  )
  .get(
    '/',
    async ({ query, request, set }) => {
      const g = await gate(request, 'count.read');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const allowedWh = await resolveAllowedWarehouseIds(g.orgId, g.branchIds, g.isOrgWide);
      const r = await listStockCounts(g.orgId, {
        warehouseId: query.warehouseId,
        status: query.status,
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
        warehouseId: t.Optional(uuid),
        status: t.Optional(t.String({ maxLength: 32 })),
        page: t.Optional(t.Numeric({ minimum: 1 })),
        limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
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
    if (!g.isOrgWide && branchId && !g.branchIds.has(branchId)) {
      set.status = 403;
      return errorBody('FORBIDDEN', 'Branch out of scope');
    }
    const r = await getStockCount(g.orgId, params.id);
    if (!r.ok) {
      set.status = r.error.status;
      return errorBody(r.error.code, r.error.message);
    }
    return { success: true, data: r.value };
  }, { params: t.Object({ id: uuid }) })
  .post(
    '/',
    async ({ body, request, set }) => {
      const g = await gate(request, 'count.create');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const branchId = await resolveWarehouseBranch(g.orgId, body.warehouseId);
      if (!g.isOrgWide && branchId && !g.branchIds.has(branchId)) {
        set.status = 403;
        return errorBody('FORBIDDEN', 'Branch out of scope');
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
        warehouseId: uuid,
        referencePeriod: t.String({ minLength: 1, maxLength: 100 }),
        productIds: t.Optional(t.Array(uuid, { maxItems: 500 })),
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
      if (!g.isOrgWide && branchId && !g.branchIds.has(branchId)) {
        set.status = 403;
        return errorBody('FORBIDDEN', 'Branch out of scope');
      }
      const r = await recordStockCountItems(g.orgId, g.userId, params.id, body.items);
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      return { success: true, data: r.value };
    },
    {
      params: t.Object({ id: uuid }),
      body: t.Object({
        items: t.Array(
          t.Object({
            productId: uuid,
            countedQuantity: t.String({ maxLength: 32 }),
          }),
          { minItems: 1, maxItems: 500 },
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
    if (!g.isOrgWide && branchId && !g.branchIds.has(branchId)) {
      set.status = 403;
      return errorBody('FORBIDDEN', 'Branch out of scope');
    }
    const idempotency = idempotencyContextFromRequest(request, null, g.userId);
    if ('error' in idempotency) {
      set.status = 422;
      return errorBody('VALIDATION_ERROR', 'Idempotency-Key must be at most 200 characters');
    }
    let r: Awaited<ReturnType<typeof submitStockCount>>;
    try {
      r = await submitStockCount(g.orgId, g.userId, params.id, idempotency.context);
    } catch (error) {
      if (!(error instanceof IdempotencyError)) throw error;
      set.status = error.status;
      return errorBody(error.code, error.message);
    }
    if (!r.ok) {
      set.status = r.error.status;
      return errorBody(r.error.code, r.error.message);
    }
    return { success: true, data: r.value };
  }, { params: t.Object({ id: uuid }) })
  .post('/:id/reconcile', async ({ params, request, set }) => {
    const g = await gate(request, 'count.reconcile');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const branchId = await resolveEntityBranch('stock_count', g.orgId, params.id);
    if (!g.isOrgWide && branchId && !g.branchIds.has(branchId)) {
      set.status = 403;
      return errorBody('FORBIDDEN', 'Branch out of scope');
    }
    const idempotency = idempotencyContextFromRequest(request, null, g.userId);
    if ('error' in idempotency) {
      set.status = 422;
      return errorBody('VALIDATION_ERROR', 'Idempotency-Key must be at most 200 characters');
    }
    let r: Awaited<ReturnType<typeof reconcileStockCount>>;
    try {
      r = await reconcileStockCount(g.orgId, g.userId, params.id, idempotency.context);
    } catch (error) {
      if (!(error instanceof IdempotencyError)) throw error;
      set.status = error.status;
      return errorBody(error.code, error.message);
    }
    if (!r.ok) {
      set.status = r.error.status;
      return errorBody(r.error.code, r.error.message);
    }
    return { success: true, data: r.value };
  }, { params: t.Object({ id: uuid }) })
  .post('/:id/cancel', async ({ params, request, set }) => {
    const g = await gate(request, 'count.create');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const branchId = await resolveEntityBranch('stock_count', g.orgId, params.id);
    if (!g.isOrgWide && branchId && !g.branchIds.has(branchId)) {
      set.status = 403;
      return errorBody('FORBIDDEN', 'Branch out of scope');
    }
    const idempotency = idempotencyContextFromRequest(request, null, g.userId);
    if ('error' in idempotency) {
      set.status = 422;
      return errorBody('VALIDATION_ERROR', 'Idempotency-Key must be at most 200 characters');
    }
    let r: Awaited<ReturnType<typeof cancelStockCount>>;
    try {
      r = await cancelStockCount(g.orgId, g.userId, params.id, idempotency.context);
    } catch (error) {
      if (!(error instanceof IdempotencyError)) throw error;
      set.status = error.status;
      return errorBody(error.code, error.message);
    }
    if (!r.ok) {
      set.status = r.error.status;
      return errorBody(r.error.code, r.error.message);
    }
    return { success: true, data: r.value };
  }, { params: t.Object({ id: uuid }) });
