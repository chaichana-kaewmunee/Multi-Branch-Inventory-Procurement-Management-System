import { Elysia, t } from 'elysia';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import { requireSession } from './auth.js';
import { authorize, resolveAllowedWarehouseIds, resolveWarehouseBranch } from '../auth/rbac.js';
import { getInventoryValuation, getStockMovementsReport } from '../reports/service.js';
import { milliUnitsToDecimal, parseMilliUnits } from '../inventory/quantity.js';
import { AuditService } from '../inventory/audit.js';

const audit = new AuditService();

function errorBody(code: string, message: string) {
  return { success: false as const, error: { code, message } };
}

async function gate(request: Request, permission = 'inventory.read') {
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
        productId: query.productId,
        page: query.page,
        limit: query.limit,
      });
      return { success: true, data };
    },
    {
      query: t.Object({
        warehouseId: t.Optional(uuid),
        branchId: t.Optional(uuid),
        productId: t.Optional(uuid),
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
  )
  .get('/reservations', async ({ request, set }) => {
    const g = await gate(request, 'inventory.read');
    if (!g.ok) {
      set.status = g.status;
      return g.body;
    }
    const db = getDb();
    const where = [eq(schema.stockReservations.organizationId, g.orgId)];
    if (g.scope !== null) {
      if (g.scope.size === 0) where.push(sql`false`);
      else where.push(inArray(schema.stockReservations.warehouseId, Array.from(g.scope)));
    }
    const items = await db
      .select({
        id: schema.stockReservations.id,
        warehouseId: schema.stockReservations.warehouseId,
        warehouseCode: schema.warehouses.code,
        productId: schema.stockReservations.productId,
        sku: schema.products.sku,
        productName: schema.products.name,
        quantity: schema.stockReservations.quantity,
        referenceType: schema.stockReservations.referenceType,
        notes: schema.stockReservations.notes,
        status: schema.stockReservations.status,
        createdAt: schema.stockReservations.createdAt,
        releasedAt: schema.stockReservations.releasedAt,
      })
      .from(schema.stockReservations)
      .innerJoin(schema.warehouses, eq(schema.stockReservations.warehouseId, schema.warehouses.id))
      .innerJoin(schema.products, eq(schema.stockReservations.productId, schema.products.id))
      .where(and(...where))
      .orderBy(desc(schema.stockReservations.createdAt))
      .limit(100);
    return { success: true, data: { items } };
  })
  .post(
    '/reservations',
    async ({ body, request, set }) => {
      const g = await gate(request, 'inventory.adjust.create');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const branchId = await resolveWarehouseBranch(g.orgId, body.warehouseId);
      if (!g.isOrgWide && branchId && !g.branchIds.has(branchId)) {
        set.status = 403;
        return errorBody('FORBIDDEN', 'Branch out of scope');
      }
      let milli: bigint;
      try {
        milli = parseMilliUnits(body.quantity);
      } catch {
        set.status = 422;
        return errorBody('VALIDATION_ERROR', 'Quantity must fit NUMERIC(18,3)');
      }
      if (milli <= 0n) {
        set.status = 422;
        return errorBody('VALIDATION_ERROR', 'Quantity must be positive');
      }
      const qtyStr = milliUnitsToDecimal(milli);

      const db = getDb();
      try {
        const created = await db.transaction(async (tx) => {
          const [bal] = await tx
            .select()
            .from(schema.stockBalances)
            .where(
              and(
                eq(schema.stockBalances.organizationId, g.orgId),
                eq(schema.stockBalances.warehouseId, body.warehouseId),
                eq(schema.stockBalances.productId, body.productId),
              ),
            )
            .for('update');
          if (!bal) throw new Error('INSUFFICIENT_STOCK');
          const available = parseMilliUnits(bal.quantity) - parseMilliUnits(bal.reservedQuantity);
          if (available < milli) throw new Error('INSUFFICIENT_STOCK');

          await tx
            .update(schema.stockBalances)
            .set({
              reservedQuantity: sql`${schema.stockBalances.reservedQuantity} + ${qtyStr}::numeric`,
            })
            .where(eq(schema.stockBalances.id, bal.id));

          const [res] = await tx
            .insert(schema.stockReservations)
            .values({
              organizationId: g.orgId,
              warehouseId: body.warehouseId,
              productId: body.productId,
              quantity: qtyStr,
              referenceType: body.referenceType ?? 'manual',
              notes: body.notes?.trim() || null,
              status: 'active',
              createdBy: g.userId,
            })
            .returning();

          await audit.log(
            {
              organizationId: g.orgId,
              userId: g.userId,
              action: 'STOCK_RESERVED',
              entityType: 'stock_reservation',
              entityId: res!.id,
              metadata: { warehouseId: body.warehouseId, productId: body.productId, quantity: qtyStr },
            },
            tx,
          );
          return res!;
        });
        set.status = 201;
        return { success: true, data: created };
      } catch (err) {
        if (err instanceof Error && err.message === 'INSUFFICIENT_STOCK') {
          set.status = 409;
          return errorBody('INSUFFICIENT_STOCK', 'Available unreserved stock is insufficient');
        }
        throw err;
      }
    },
    {
      body: t.Object({
        warehouseId: uuid,
        productId: uuid,
        quantity: t.String({ pattern: '^\\d+(\\.\\d{1,3})?$' }),
        referenceType: t.Optional(t.Union([t.Literal('manual'), t.Literal('transfer'), t.Literal('order')])),
        notes: t.Optional(t.String({ maxLength: 500 })),
      }),
    },
  )
  .post(
    '/reservations/:id/release',
    async ({ params, request, set }) => {
      const g = await gate(request, 'inventory.adjust.create');
      if (!g.ok) {
        set.status = g.status;
        return g.body;
      }
      const db = getDb();
      const result = await db.transaction(async (tx) => {
        const [res] = await tx
          .select()
          .from(schema.stockReservations)
          .where(and(eq(schema.stockReservations.id, params.id), eq(schema.stockReservations.organizationId, g.orgId)))
          .for('update');
        if (!res) return { status: 404 as const, code: 'NOT_FOUND', message: 'Reservation not found' };

        const branchId = await resolveWarehouseBranch(g.orgId, res.warehouseId);
        if (!g.isOrgWide && branchId && !g.branchIds.has(branchId)) {
          return { status: 403 as const, code: 'FORBIDDEN', message: 'Branch out of scope' };
        }
        if (res.status !== 'active') {
          return { status: 409 as const, code: 'INVALID_STATE_TRANSITION', message: 'Reservation is not active' };
        }

        await tx
          .update(schema.stockBalances)
          .set({
            reservedQuantity: sql`GREATEST(0, ${schema.stockBalances.reservedQuantity} - ${res.quantity}::numeric)`,
          })
          .where(
            and(
              eq(schema.stockBalances.organizationId, g.orgId),
              eq(schema.stockBalances.warehouseId, res.warehouseId),
              eq(schema.stockBalances.productId, res.productId),
            ),
          );

        const [updated] = await tx
          .update(schema.stockReservations)
          .set({ status: 'released', releasedAt: new Date() })
          .where(eq(schema.stockReservations.id, res.id))
          .returning();

        await audit.log(
          {
            organizationId: g.orgId,
            userId: g.userId,
            action: 'STOCK_RESERVATION_RELEASED',
            entityType: 'stock_reservation',
            entityId: res.id,
          },
          tx,
        );
        return { status: 200 as const, data: updated };
      });

      if (result.status !== 200) {
        set.status = result.status;
        return errorBody(result.code, result.message);
      }
      return { success: true, data: result.data };
    },
    { params: t.Object({ id: uuid }) },
  );
