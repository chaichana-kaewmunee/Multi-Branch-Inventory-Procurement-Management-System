import { Elysia, t } from 'elysia';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import { authorize, resolveAllowedWarehouseIds, resolveEntityBranch, resolveWarehouseBranch } from '../auth/rbac.js';
import { requireSession } from '../routes/auth.js';
import { AdjustmentService } from '../inventory/adjustment.js';
import { InsufficientStockError } from '../inventory/stock.js';
import { idempotencyContextFromRequest, IdempotencyError } from '../idempotency.js';
import { notifyApprovers } from '../notifications/in-app.js';

const uuid = t.String({ format: 'uuid' });

export function createAdjustmentRoutes(prefix: string) {
  return new Elysia({ prefix })
  .derive(async ({ request, set }) => {
    const auth = await requireSession(request, request.method);
    if ('status' in auth) {
      set.status = auth.status;
      return { session: null, authError: { status: auth.status, code: auth.code, message: auth.message } };
    }
    return {
      session: {
        ...auth.ctx,
        activeOrganizationId: request.headers.get('x-active-organization') ?? auth.ctx.activeOrganizationId,
      },
      authError: null,
    };
  })
  .post('/', async ({ session, authError, body, set }) => {
    if (!session) {
      set.status = authError?.status ?? 401;
      return { success: false, error: { code: authError?.code ?? 'UNAUTHORIZED', message: authError?.message ?? 'Authentication required' } };
    }
    const branchId = session.activeOrganizationId
      ? await resolveWarehouseBranch(session.activeOrganizationId, body.warehouseId)
      : undefined;
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'inventory.adjust.create',
      branchId,
    });

    if (!('access' in authResult)) {
      set.status = 403;
      return { success: false, error: { code: 'FORBIDDEN', message: 'Permission denied' } };
    }

    try {
      const adj = await AdjustmentService.create(session.activeOrganizationId!, session.userId, {
        ...body,
        items: body.items.map(i => ({ ...i, quantityChange: i.quantityChange.toString() })),
      });
      if (!adj) {
        set.status = 500;
        return { success: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to create adjustment' } };
      }
      return { success: true, data: adj };
    } catch (e: unknown) {
      console.error('Adjustment create error detail:', e);
      set.status = 400;
      return { success: false, error: { code: 'BAD_REQUEST', message: 'Invalid adjustment request' } };
    }
  }, {
    body: t.Object({
      warehouseId: uuid,
      reason: t.String({ maxLength: 500 }),
      items: t.Array(
        t.Object({
          productId: uuid,
          quantityChange: t.Numeric(),
          reason: t.String({ maxLength: 500 }),
        }),
        { maxItems: 100 },
      ),
    }),
  })
  .post('/:id/post', async ({ params, request, session, authError, set }) => {
    if (!session) {
      set.status = authError?.status ?? 401;
      return { success: false, error: { code: authError?.code ?? 'UNAUTHORIZED', message: authError?.message ?? 'Authentication required' } };
    }
    const branchId = session.activeOrganizationId
      ? await resolveEntityBranch('adjustment', session.activeOrganizationId, params.id)
      : undefined;
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'inventory.adjust.post',
      branchId,
    });

    if (!('access' in authResult)) {
      set.status = 403;
      return { success: false, error: { code: 'FORBIDDEN', message: 'Permission denied' } };
    }

    const idempotency = idempotencyContextFromRequest(request, null, session.userId);
    if ('error' in idempotency) {
      set.status = 422;
      return { success: false, error: { code: 'VALIDATION_ERROR', message: 'Idempotency-Key must be at most 200 characters' } };
    }

    try {
      const result = await AdjustmentService.post(params.id, session.userId, session.activeOrganizationId!, idempotency.context);
      return { success: true, data: result };
    } catch (e: unknown) {
      if (e instanceof IdempotencyError) {
        set.status = e.status;
        return { success: false, error: { code: e.code, message: e.message } };
      }
      if (e instanceof Error && e.message === 'Adjustment not found') {
        set.status = 404;
        return { success: false, error: { code: 'NOT_FOUND', message: e.message } };
      }
      if (e instanceof InsufficientStockError) {
        set.status = 400;
        return { success: false, error: { code: 'INSUFFICIENT_STOCK', message: e.message } };
      }
      set.status = 400;
      return { success: false, error: { code: 'BAD_REQUEST', message: 'Invalid adjustment request' } };
    }
  }, { params: t.Object({ id: uuid }) })
  .post('/:id/submit', async ({ params, session, authError, set }) => {
    if (!session) {
      set.status = authError?.status ?? 401;
      return { success: false, error: { code: authError?.code ?? 'UNAUTHORIZED', message: authError?.message ?? 'Authentication required' } };
    }
    const branchId = session.activeOrganizationId
      ? await resolveEntityBranch('adjustment', session.activeOrganizationId, params.id)
      : undefined;
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'inventory.adjust.create',
      branchId,
    });
    if (!('access' in authResult)) {
      set.status = 403;
      return { success: false, error: { code: 'FORBIDDEN', message: 'Permission denied' } };
    }
    try {
      const result = await AdjustmentService.submit(params.id, session.userId, session.activeOrganizationId!);
      await notifyApprovers({
        organizationId: session.activeOrganizationId!,
        permission: 'inventory.adjust.approve',
        excludeUserId: session.userId,
        branchId,
        title: `Adjustment ${result.documentNo} awaiting approval`,
        body: `Inventory adjustment ${result.documentNo} has been submitted for approval.`,
      });
      return { success: true, data: result };
    } catch (e: unknown) {
      set.status = e instanceof Error && e.message === 'Adjustment not found' ? 404 : 400;
      return { success: false, error: { code: 'BAD_REQUEST', message: e instanceof Error ? e.message : 'Invalid request' } };
    }
  }, { params: t.Object({ id: uuid }) })
  .post('/:id/approve', async ({ params, session, authError, set }) => {
    if (!session) {
      set.status = authError?.status ?? 401;
      return { success: false, error: { code: authError?.code ?? 'UNAUTHORIZED', message: authError?.message ?? 'Authentication required' } };
    }
    const branchId = session.activeOrganizationId
      ? await resolveEntityBranch('adjustment', session.activeOrganizationId, params.id)
      : undefined;
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'inventory.adjust.approve',
      branchId,
    });
    if (!('access' in authResult)) {
      set.status = 403;
      return { success: false, error: { code: 'FORBIDDEN', message: 'Permission denied' } };
    }
    try {
      const result = await AdjustmentService.approve(params.id, session.userId, session.activeOrganizationId!);
      return { success: true, data: result };
    } catch (e: unknown) {
      set.status = e instanceof Error && e.message === 'Adjustment not found' ? 404 : 400;
      return { success: false, error: { code: 'BAD_REQUEST', message: e instanceof Error ? e.message : 'Invalid request' } };
    }
  }, { params: t.Object({ id: uuid }) })
  .post('/:id/reject', async ({ params, body, session, authError, set }) => {
    if (!session) {
      set.status = authError?.status ?? 401;
      return { success: false, error: { code: authError?.code ?? 'UNAUTHORIZED', message: authError?.message ?? 'Authentication required' } };
    }
    const branchId = session.activeOrganizationId
      ? await resolveEntityBranch('adjustment', session.activeOrganizationId, params.id)
      : undefined;
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'inventory.adjust.approve',
      branchId,
    });
    if (!('access' in authResult)) {
      set.status = 403;
      return { success: false, error: { code: 'FORBIDDEN', message: 'Permission denied' } };
    }
    try {
      const result = await AdjustmentService.reject(params.id, session.userId, session.activeOrganizationId!, body.reason);
      return { success: true, data: result };
    } catch (e: unknown) {
      set.status = e instanceof Error && e.message === 'Adjustment not found' ? 404 : 400;
      return { success: false, error: { code: 'BAD_REQUEST', message: e instanceof Error ? e.message : 'Invalid request' } };
    }
  }, { params: t.Object({ id: uuid }), body: t.Object({ reason: t.String({ minLength: 1, maxLength: 500 }) }) })
  .post('/:id/cancel', async ({ params, session, authError, set }) => {
    if (!session) {
      set.status = authError?.status ?? 401;
      return { success: false, error: { code: authError?.code ?? 'UNAUTHORIZED', message: authError?.message ?? 'Authentication required' } };
    }
    const branchId = session.activeOrganizationId
      ? await resolveEntityBranch('adjustment', session.activeOrganizationId, params.id)
      : undefined;
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'inventory.adjust.create',
      branchId,
    });
    if (!('access' in authResult)) {
      set.status = 403;
      return { success: false, error: { code: 'FORBIDDEN', message: 'Permission denied' } };
    }
    try {
      const result = await AdjustmentService.cancel(params.id, session.userId, session.activeOrganizationId!);
      return { success: true, data: result };
    } catch (e: unknown) {
      set.status = e instanceof Error && e.message === 'Adjustment not found' ? 404 : 400;
      return { success: false, error: { code: 'BAD_REQUEST', message: e instanceof Error ? e.message : 'Invalid request' } };
    }
  }, { params: t.Object({ id: uuid }) })
  .get('/', async ({ session, authError, set }) => {
    if (!session) {
      set.status = authError?.status ?? 401;
      return { success: false, error: { code: authError?.code ?? 'UNAUTHORIZED', message: authError?.message ?? 'Authentication required' } };
    }
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'inventory.read',
    });
    if (!('access' in authResult)) {
      set.status = 403;
      return { success: false, error: { code: 'FORBIDDEN', message: 'Permission denied' } };
    }
    const allowedWh = await resolveAllowedWarehouseIds(
      authResult.access.organizationId,
      authResult.access.branchIds,
      authResult.access.isOrgWide,
    );
    if (allowedWh !== null && allowedWh.size === 0) {
      return { success: true, data: { items: [] } };
    }
    const db = getDb();
    const whereClause = allowedWh === null
      ? eq(schema.inventoryAdjustments.organizationId, authResult.access.organizationId)
      : and(
          eq(schema.inventoryAdjustments.organizationId, authResult.access.organizationId),
          inArray(schema.inventoryAdjustments.warehouseId, Array.from(allowedWh)),
        );
    const items = await db
      .select()
      .from(schema.inventoryAdjustments)
      .where(whereClause)
      .orderBy(desc(schema.inventoryAdjustments.createdAt))
      .limit(50);
    return { success: true, data: { items } };
  })
  .get('/:id', async ({ params, session, authError, set }) => {
    if (!session) {
      set.status = authError?.status ?? 401;
      return { success: false, error: { code: authError?.code ?? 'UNAUTHORIZED', message: authError?.message ?? 'Authentication required' } };
    }
    const branchId = session.activeOrganizationId
      ? await resolveEntityBranch('adjustment', session.activeOrganizationId, params.id)
      : undefined;
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'inventory.read',
      branchId,
    });
    if (!('access' in authResult)) {
      set.status = 403;
      return { success: false, error: { code: 'FORBIDDEN', message: 'Permission denied' } };
    }
    const db = getDb();
    const [adjustment] = await db
      .select()
      .from(schema.inventoryAdjustments)
      .where(
        and(
          eq(schema.inventoryAdjustments.id, params.id),
          eq(schema.inventoryAdjustments.organizationId, authResult.access.organizationId),
        ),
      )
      .limit(1);
    if (!adjustment) {
      set.status = 404;
      return { success: false, error: { code: 'NOT_FOUND', message: 'Adjustment not found' } };
    }
    const items = await db
      .select()
      .from(schema.inventoryAdjustmentItems)
      .where(
        and(
          eq(schema.inventoryAdjustmentItems.adjustmentId, adjustment.id),
          eq(schema.inventoryAdjustmentItems.organizationId, authResult.access.organizationId),
        ),
      );
    return { success: true, data: { ...adjustment, items } };
  }, { params: t.Object({ id: uuid }) });
}

export const adjustmentRoutes = createAdjustmentRoutes('/inventory/adjustments');
export const adjustmentV1Routes = createAdjustmentRoutes('/api/v1/adjustments');
