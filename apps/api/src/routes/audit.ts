import { Elysia, t } from 'elysia';
import { and, count, desc, eq, gte, lte, type SQL } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import { requireSession } from './auth.js';
import { authorize, hasOrgWideBranchCoverage, resolveAllowedWarehouseIds } from '../auth/rbac.js';
import { StockReconciliationService } from '../inventory/reconciliation.js';

function errorBody(code: string, message: string) {
  return { success: false as const, error: { code, message } };
}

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
  return {
    ok: true as const,
    orgId: result.access.organizationId,
    userId: session.ctx.userId,
    branchIds: result.access.branchIds,
    isOrgWide: result.access.isOrgWide,
  };
}

export const auditRoutes = new Elysia({ prefix: '/api/v1' })
  .get(
    '/audit-logs',
    async ({ query, request, set }) => {
      const g = await gate(request, 'audit.read');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      // Audit logs contain org-wide administrative and cross-branch events; require full org branch coverage (F11)
      const canReadOrgAudit = await hasOrgWideBranchCoverage(g.orgId, g.branchIds, g.isOrgWide);
      if (!canReadOrgAudit) {
        set.status = 403;
        return errorBody(
          'FORBIDDEN',
          'Org-wide access (owner role or access to all organization branches) required to view organization audit logs',
        );
      }
      const db = getDb();
      const page = Math.max(1, query.page || 1);
      const limit = Math.min(200, Math.max(1, query.limit || 50));
      const offset = (page - 1) * limit;

      const where: SQL[] = [eq(schema.auditLogs.organizationId, g.orgId)];
      if (query.entityType) where.push(eq(schema.auditLogs.entityType, query.entityType));
      if (query.entityId) where.push(eq(schema.auditLogs.entityId, query.entityId));
      if (query.userId) where.push(eq(schema.auditLogs.userId, query.userId));
      if (query.from) {
        const fromDate = new Date(query.from);
        if (Number.isNaN(fromDate.getTime())) {
          set.status = 400;
          return errorBody('VALIDATION_ERROR', 'Invalid from date');
        }
        where.push(gte(schema.auditLogs.createdAt, fromDate));
      }
      if (query.to) {
        const toDate = new Date(query.to);
        if (Number.isNaN(toDate.getTime())) {
          set.status = 400;
          return errorBody('VALIDATION_ERROR', 'Invalid to date');
        }
        where.push(lte(schema.auditLogs.createdAt, toDate));
      }

      const [totalRow] = await db.select({ count: count() }).from(schema.auditLogs).where(and(...where));
      const items = await db
        .select()
        .from(schema.auditLogs)
        .where(and(...where))
        .orderBy(desc(schema.auditLogs.createdAt))
        .limit(limit)
        .offset(offset);

      return { success: true, data: { items, total: totalRow?.count ?? 0, page, limit } };
    },
    {
      query: t.Object({
        entityType: t.Optional(t.String({ maxLength: 64 })),
        entityId: t.Optional(t.String({ format: 'uuid' })),
        userId: t.Optional(t.String({ format: 'uuid' })),
        from: t.Optional(t.String({ maxLength: 64 })),
        to: t.Optional(t.String({ maxLength: 64 })),
        page: t.Optional(t.Numeric({ minimum: 1 })),
        limit: t.Optional(t.Numeric({ minimum: 1, maximum: 200 })),
      }),
    },
  )
  .get('/notifications', async ({ request, set }) => {
    const g = await gate(request, 'inventory.read');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const db = getDb();
    const items = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.organizationId, g.orgId), eq(schema.notifications.userId, g.userId)))
      .orderBy(desc(schema.notifications.createdAt))
      .limit(50);
    return { success: true, data: { items } };
  })
  .post('/notifications/:id/read', async ({ params, request, set }) => {
    const g = await gate(request, 'inventory.read');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const db = getDb();
    const [updated] = await db
      .update(schema.notifications)
      .set({ isRead: true })
      .where(
        and(
          eq(schema.notifications.id, params.id),
          eq(schema.notifications.organizationId, g.orgId),
          eq(schema.notifications.userId, g.userId),
        ),
      )
      .returning();
    if (!updated) {
      set.status = 404;
      return errorBody('NOT_FOUND', 'Notification not found');
    }
    return { success: true, data: updated };
  }, { params: t.Object({ id: t.String({ format: 'uuid' }) }) })
  .post('/audit/reconcile', async ({ request, set }) => {
    const g = await gate(request, 'audit.read');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const allowedWh = await resolveAllowedWarehouseIds(g.orgId, g.branchIds, g.isOrgWide);
    const result = await new StockReconciliationService().verifyAll(g.orgId, allowedWh);
    return { success: true, data: result };
  });
