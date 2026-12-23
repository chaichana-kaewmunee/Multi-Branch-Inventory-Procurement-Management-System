import { Elysia, t } from 'elysia';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import { authorize, resolveAllowedWarehouseIds, resolveWarehouseBranch } from '../auth/rbac.js';
import { requireSession } from './auth.js';
import { AuditService } from '../inventory/audit.js';

const audit = new AuditService();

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

const uuid = t.String({ format: 'uuid' });

export const quarantineRoutes = new Elysia({ prefix: '/api/v1/quarantine' })
  .get('/', async ({ request, set }) => {
    const g = await gate(request, 'receiving.read');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const allowedWh = await resolveAllowedWarehouseIds(g.orgId, g.branchIds, g.isOrgWide);
    const db = getDb();
    const where = [eq(schema.quarantineRecords.organizationId, g.orgId)];
    if (allowedWh !== null) {
      if (allowedWh.size === 0) where.push(sql`false`);
      else where.push(inArray(schema.quarantineRecords.warehouseId, Array.from(allowedWh)));
    }
    const items = await db
      .select({
        id: schema.quarantineRecords.id,
        goodsReceiptId: schema.quarantineRecords.goodsReceiptId,
        warehouseId: schema.quarantineRecords.warehouseId,
        warehouseCode: schema.warehouses.code,
        productId: schema.quarantineRecords.productId,
        sku: schema.products.sku,
        productName: schema.products.name,
        quantity: schema.quarantineRecords.quantity,
        status: schema.quarantineRecords.status,
        notes: schema.quarantineRecords.notes,
        resolvedAt: schema.quarantineRecords.resolvedAt,
        createdAt: schema.quarantineRecords.createdAt,
      })
      .from(schema.quarantineRecords)
      .innerJoin(schema.warehouses, eq(schema.quarantineRecords.warehouseId, schema.warehouses.id))
      .innerJoin(schema.products, eq(schema.quarantineRecords.productId, schema.products.id))
      .where(and(...where))
      .orderBy(desc(schema.quarantineRecords.createdAt))
      .limit(100);
    return { success: true, data: { items } };
  })
  .post(
    '/:id/resolve',
    async ({ params, body, request, set }) => {
      const g = await gate(request, 'receiving.post');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const db = getDb();
      const result = await db.transaction(async (tx) => {
        const [record] = await tx
          .select()
          .from(schema.quarantineRecords)
          .where(and(eq(schema.quarantineRecords.id, params.id), eq(schema.quarantineRecords.organizationId, g.orgId)))
          .limit(1)
          .for('update');
        if (!record) {
          return { ok: false as const, status: 404, body: errorBody('NOT_FOUND', 'Quarantine record not found') };
        }
        const branchId = await resolveWarehouseBranch(g.orgId, record.warehouseId);
        if (!g.isOrgWide && (!branchId || !g.branchIds.has(branchId))) {
          return { ok: false as const, status: 403, body: errorBody('FORBIDDEN', 'Branch out of scope') };
        }
        if (record.status !== 'open') {
          return { ok: false as const, status: 409, body: errorBody('INVALID_STATE_TRANSITION', 'Quarantine record is already resolved') };
        }

        const [row] = await tx
          .update(schema.quarantineRecords)
          .set({
            status: body.status,
            notes: body.notes?.trim() || record.notes,
            resolvedBy: g.userId,
            resolvedAt: new Date(),
          })
          .where(and(eq(schema.quarantineRecords.id, record.id), eq(schema.quarantineRecords.status, 'open')))
          .returning();
        if (!row) {
          return { ok: false as const, status: 409, body: errorBody('INVALID_STATE_TRANSITION', 'Quarantine record is already resolved') };
        }

        await audit.log(
          {
            organizationId: g.orgId,
            userId: g.userId,
            action: 'QUARANTINE_RESOLVED',
            entityType: 'quarantine_record',
            entityId: record.id,
            metadata: { status: body.status },
          },
          tx,
        );
        return { ok: true as const, data: row };
      });
      if (!result.ok) {
        set.status = result.status;
        return result.body;
      }
      return { success: true, data: result.data };
    },
    {
      params: t.Object({ id: uuid }),
      body: t.Object({
        status: t.Union([t.Literal('claimed'), t.Literal('returned'), t.Literal('written_off')]),
        notes: t.Optional(t.String({ maxLength: 500 })),
      }),
    },
  );
