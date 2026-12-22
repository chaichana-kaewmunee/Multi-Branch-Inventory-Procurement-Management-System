/**
 * Catalog routes (Phase 3): products and warehouses under /api/v1.
 * Thin handlers: session + CSRF, then authorize() for org, permission and branch scope,
 * then the catalog service. Foreign-org ids return 404 (SEC-01/02).
 */
import { Elysia, t } from 'elysia';
import { and, eq } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import { authorize } from '../auth/rbac.js';
import { requireSession } from './auth.js';
import * as catalog from '../catalog/service.js';

type ErrorBody = { success: false; error: { code: string; message: string } };

function errorBody(code: string, message: string): ErrorBody {
  return { success: false, error: { code, message } };
}

/** Session, CSRF (unsafe methods), active org membership, permission and optional branch scope. */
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
    isOrgWide: result.access.isOrgWide,
    branchIds: result.access.branchIds,
  };
}

const uuid = t.String({ format: 'uuid' });
const idParams = t.Object({ id: uuid });
const unitDimension = t.Union([
  t.Literal('unit'),
  t.Literal('weight'),
  t.Literal('volume'),
  t.Literal('length'),
  t.Literal('time'),
]);
const listQuery = t.Object({
  page: t.Optional(t.Numeric({ minimum: 1 })),
  limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
  search: t.Optional(t.String({ maxLength: 100 })),
});

export const catalogRoutes = new Elysia({ prefix: '/api/v1' })
  .get(
    '/products',
    async ({ query, request, set }) => {
      const g = await gate(request, 'product.read');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const data = await catalog.listProducts(g.orgId, {
        page: query.page ?? 1,
        limit: query.limit ?? 20,
        search: query.search,
      });
      return { success: true, data };
    },
    { query: listQuery },
  )
  .post(
    '/products',
    async ({ body, request, set }) => {
      const g = await gate(request, 'product.create');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const r = await catalog.createProduct(g.orgId, g.userId, body);
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      set.status = 201;
      return { success: true, data: r.value };
    },
    {
      body: t.Object({
        sku: t.String({ minLength: 1, maxLength: 100 }),
        name: t.String({ minLength: 1, maxLength: 255 }),
        categoryId: t.Optional(uuid),
        unitId: uuid,
        unitCost: t.Optional(t.String({ pattern: '^\\d{1,15}(\\.\\d{1,3})?$' })),
        imageUrl: t.Optional(t.String({ maxLength: 500 })),
        variantAttributes: t.Optional(t.Record(t.String({ maxLength: 50 }), t.String({ maxLength: 100 }))),
        binLocation: t.Optional(t.String({ maxLength: 100 })),
      }),
    },
  )
  .get(
    '/products/:id',
    async ({ params, request, set }) => {
      const g = await gate(request, 'product.read');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const row = await catalog.getProduct(g.orgId, params.id);
      if (!row) {
        set.status = 404;
        return errorBody('NOT_FOUND', 'Product not found');
      }
      return { success: true, data: row };
    },
    { params: idParams },
  )
  .patch(
    '/products/:id',
    async ({ params, body, request, set }) => {
      const g = await gate(request, 'product.update');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const r = await catalog.updateProduct(g.orgId, g.userId, params.id, body);
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      return { success: true, data: r.value };
    },
    {
      params: idParams,
      body: t.Object({
        name: t.Optional(t.String({ minLength: 1, maxLength: 255 })),
        categoryId: t.Optional(uuid),
        unitCost: t.Optional(t.String({ pattern: '^\\d{1,15}(\\.\\d{1,3})?$' })),
        imageUrl: t.Optional(t.Union([t.String({ maxLength: 500 }), t.Null()])),
        variantAttributes: t.Optional(t.Union([t.Record(t.String({ maxLength: 50 }), t.String({ maxLength: 100 })), t.Null()])),
        binLocation: t.Optional(t.Union([t.String({ maxLength: 100 }), t.Null()])),
      }),
    },
  )
  .delete(
    '/products/:id',
    async ({ params, request, set }) => {
      const g = await gate(request, 'product.delete');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const r = await catalog.deactivateProduct(g.orgId, g.userId, params.id);
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      return { success: true, data: r.value };
    },
    { params: idParams },
  )
  .get('/warehouses', async ({ request, set }) => {
    const g = await gate(request, 'warehouse.read');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    if (!g.isOrgWide && g.branchIds.size === 0) {
      return { success: true, data: [] };
    }
    const all = await catalog.listWarehouses(g.orgId);
    const data = g.isOrgWide ? all : all.filter((w) => g.branchIds.has(w.branchId));
    return { success: true, data };
  })
  .post(
    '/warehouses',
    async ({ body, request, set }) => {
      // Branch scope: the caller must have access to the branch the warehouse belongs to.
      const g = await gate(request, 'warehouse.manage', body.branchId);
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const r = await catalog.createWarehouse(g.orgId, g.userId, body);
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      set.status = 201;
      return { success: true, data: r.value };
    },
    {
      body: t.Object({
        branchId: uuid,
        code: t.String({ minLength: 1, maxLength: 20 }),
        name: t.String({ minLength: 1, maxLength: 200 }),
      }),
    },
  )
  .delete(
    '/warehouses/:id',
    async ({ params, request, set }) => {
      const first = await gate(request, 'warehouse.manage');
      if (!first.ok) {
        set.status = first.status;
        return first.body;
      }
      const warehouse = await catalog.getWarehouse(first.orgId, params.id);
      if (!warehouse) {
        set.status = 404;
        return errorBody('NOT_FOUND', 'Warehouse not found');
      }
      // Re-check with the warehouse's branch so branch-scoped users are limited to their branches.
      const scoped = await gate(request, 'warehouse.manage', warehouse.branchId);
      if (!scoped.ok) {
        set.status = scoped.status;
        return scoped.body;
      }
      const r = await catalog.deactivateWarehouse(scoped.orgId, scoped.userId, params.id);
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      return { success: true, data: r.value };
    },
    { params: idParams },
  )
  .get('/units', async ({ request, set }) => {
    const g = await gate(request, 'product.read');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const db = getDb();
    const items = await db
      .select()
      .from(schema.productUnits)
      .where(eq(schema.productUnits.organizationId, g.orgId));
    return { success: true, data: items };
  })
  .post(
    '/units',
    async ({ body, request, set }) => {
      const g = await gate(request, 'product.create');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const r = await catalog.createUnit(g.orgId, g.userId, body);
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      set.status = 201;
      return { success: true, data: r.value };
    },
    {
      body: t.Object({
        name: t.String({ minLength: 1, maxLength: 100 }),
        dimension: unitDimension,
      }),
    },
  )
  .patch(
    '/units/:id',
    async ({ params, body, request, set }) => {
      const g = await gate(request, 'product.update');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const r = await catalog.updateUnit(g.orgId, g.userId, params.id, body);
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      return { success: true, data: r.value };
    },
    {
      params: idParams,
      body: t.Object({
        name: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
        dimension: t.Optional(unitDimension),
      }),
    },
  )
  .get('/categories', async ({ request, set }) => {
    const g = await gate(request, 'product.read');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const items = await catalog.listCategories(g.orgId);
    return { success: true, data: items };
  })
  .post(
    '/categories',
    async ({ body, request, set }) => {
      const g = await gate(request, 'product.create');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const r = await catalog.createCategory(g.orgId, g.userId, body);
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      set.status = 201;
      return { success: true, data: r.value };
    },
    {
      body: t.Object({
        name: t.String({ minLength: 1, maxLength: 200 }),
        parentId: t.Optional(uuid),
      }),
    },
  )
  .patch(
    '/categories/:id',
    async ({ params, body, request, set }) => {
      const g = await gate(request, 'product.update');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const r = await catalog.updateCategory(g.orgId, g.userId, params.id, body);
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      return { success: true, data: r.value };
    },
    {
      params: idParams,
      body: t.Object({
        name: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
        parentId: t.Optional(t.Union([uuid, t.Null()])),
      }),
    },
  )
  .get('/branches', async ({ request, set }) => {
    const g = await gate(request, 'warehouse.read');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    if (!g.isOrgWide && g.branchIds.size === 0) {
      return { success: true, data: [] };
    }
    const db = getDb();
    const items = await db
      .select()
      .from(schema.branches)
      .where(eq(schema.branches.organizationId, g.orgId));
    const data = g.isOrgWide ? items : items.filter((b) => g.branchIds.has(b.id));
    return { success: true, data };
  })
  .post(
    '/branches',
    async ({ body, request, set }) => {
      const g = await gate(request, 'branch.manage');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const r = await catalog.createBranch(g.orgId, g.userId, body);
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      set.status = 201;
      return { success: true, data: r.value };
    },
    {
      body: t.Object({
        code: t.String({ minLength: 1, maxLength: 20 }),
        name: t.String({ minLength: 1, maxLength: 200 }),
      }),
    },
  )
  .patch(
    '/branches/:id',
    async ({ params, body, request, set }) => {
      const g = await gate(request, 'branch.manage');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      if (!g.isOrgWide && !g.branchIds.has(params.id)) {
        set.status = 403;
        return errorBody('FORBIDDEN', 'Branch out of scope');
      }
      const r = await catalog.updateBranch(g.orgId, g.userId, params.id, body);
      if (!r.ok) {
        set.status = r.error.status;
        return errorBody(r.error.code, r.error.message);
      }
      return { success: true, data: r.value };
    },
    {
      params: idParams,
      body: t.Object({
        code: t.Optional(t.String({ minLength: 1, maxLength: 20 })),
        name: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
      }),
    },
  )
  .get(
    '/warehouses/:id/locations',
    async ({ params, request, set }) => {
      const g = await gate(request, 'warehouse.read');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const warehouse = await catalog.getWarehouse(g.orgId, params.id);
      if (!warehouse) {
        set.status = 404;
        return errorBody('NOT_FOUND', 'Warehouse not found');
      }
      if (!g.isOrgWide && !g.branchIds.has(warehouse.branchId)) {
        set.status = 403;
        return errorBody('FORBIDDEN', 'Branch out of scope');
      }
      const db = getDb();
      const items = await db
        .select()
        .from(schema.warehouseLocations)
        .where(
          and(
            eq(schema.warehouseLocations.organizationId, g.orgId),
            eq(schema.warehouseLocations.warehouseId, params.id),
          ),
        )
        .orderBy(schema.warehouseLocations.code);
      return { success: true, data: items };
    },
    { params: idParams },
  )
  .post(
    '/warehouses/:id/locations',
    async ({ params, body, request, set }) => {
      const g = await gate(request, 'warehouse.manage');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const warehouse = await catalog.getWarehouse(g.orgId, params.id);
      if (!warehouse) {
        set.status = 404;
        return errorBody('NOT_FOUND', 'Warehouse not found');
      }
      if (!g.isOrgWide && !g.branchIds.has(warehouse.branchId)) {
        set.status = 403;
        return errorBody('FORBIDDEN', 'Branch out of scope');
      }
      const db = getDb();
      try {
        const [created] = await db
          .insert(schema.warehouseLocations)
          .values({
            organizationId: g.orgId,
            warehouseId: params.id,
            code: body.code.trim(),
            capacity: body.capacity ?? null,
          })
          .returning();
        set.status = 201;
        return { success: true, data: created };
      } catch (err) {
        const pgErr = err as { code?: string };
        if (pgErr.code === '23505') {
          set.status = 409;
          return errorBody('CONFLICT', 'Location code already exists in this warehouse');
        }
        throw err;
      }
    },
    {
      params: idParams,
      body: t.Object({
        code: t.String({ minLength: 1, maxLength: 50 }),
        capacity: t.Optional(t.String({ pattern: '^\\d{1,15}(\\.\\d{1,3})?$' })),
      }),
    },
  )
  .delete(
    '/warehouses/:id/locations/:locationId',
    async ({ params, request, set }) => {
      const g = await gate(request, 'warehouse.manage');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const warehouse = await catalog.getWarehouse(g.orgId, params.id);
      if (!warehouse) {
        set.status = 404;
        return errorBody('NOT_FOUND', 'Warehouse not found');
      }
      if (!g.isOrgWide && !g.branchIds.has(warehouse.branchId)) {
        set.status = 403;
        return errorBody('FORBIDDEN', 'Branch out of scope');
      }
      const db = getDb();
      const [deleted] = await db
        .delete(schema.warehouseLocations)
        .where(
          and(
            eq(schema.warehouseLocations.id, params.locationId),
            eq(schema.warehouseLocations.warehouseId, params.id),
            eq(schema.warehouseLocations.organizationId, g.orgId),
          ),
        )
        .returning();
      if (!deleted) {
        set.status = 404;
        return errorBody('NOT_FOUND', 'Location not found');
      }
      return { success: true, data: deleted };
    },
    { params: t.Object({ id: uuid, locationId: uuid }) },
  );
