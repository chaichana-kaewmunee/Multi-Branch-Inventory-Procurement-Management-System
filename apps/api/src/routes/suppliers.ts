/**
 * Supplier routes (Gate 4): /api/v1/suppliers. Thin handlers: session + CSRF, then
 * authorize() for org and permission, then the supplier service. Foreign-org ids return 404 (SEC-01).
 * Deactivation is PATCH with isActive=false (no DELETE, per the approved plan).
 */
import { Elysia, t } from 'elysia';
import { authorize } from '../auth/rbac.js';
import { requireSession } from './auth.js';
import * as suppliers from '../catalog/supplier-service.js';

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
const idParams = t.Object({ id: uuid });
const listQuery = t.Object({
  page: t.Optional(t.Numeric({ minimum: 1 })),
  limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
});

export const supplierRoutes = new Elysia({ prefix: '/api/v1' })
  .get(
    '/suppliers',
    async ({ query, request, set }) => {
      const g = await gate(request, 'supplier.read');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const data = await suppliers.listSuppliers(g.orgId, {
        page: query.page ?? 1,
        limit: query.limit ?? 20,
      });
      return { success: true, data };
    },
    { query: listQuery },
  )
  .get(
    '/suppliers/:id',
    async ({ params, request, set }) => {
      const g = await gate(request, 'supplier.read');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const row = await suppliers.getSupplier(g.orgId, params.id);
      if (!row) {
        set.status = 404;
        return errorBody('NOT_FOUND', 'Supplier not found');
      }
      return { success: true, data: row };
    },
    { params: idParams },
  )
  .post(
    '/suppliers',
    async ({ body, request, set }) => {
      const g = await gate(request, 'supplier.manage');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const r = await suppliers.createSupplier(g.orgId, g.userId, body);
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
        email: t.Optional(t.String({ maxLength: 255 })),
        phone: t.Optional(t.String({ maxLength: 50 })),
      }),
    },
  )
  .patch(
    '/suppliers/:id',
    async ({ params, body, request, set }) => {
      const g = await gate(request, 'supplier.manage');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const r = await suppliers.updateSupplier(g.orgId, g.userId, params.id, body);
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
        email: t.Optional(t.String({ maxLength: 255 })),
        phone: t.Optional(t.String({ maxLength: 50 })),
        isActive: t.Optional(t.Boolean()),
      }),
    },
  );
