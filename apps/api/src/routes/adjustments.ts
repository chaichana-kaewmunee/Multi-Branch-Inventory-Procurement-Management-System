import { Elysia, t } from 'elysia';
import { authorize, resolveEntityBranch, resolveWarehouseBranch } from '../auth/rbac.js';
import { requireSession } from '../routes/auth.js';
import { AdjustmentService } from '../inventory/adjustment.js';
import { InsufficientStockError } from '../inventory/stock.js';
import { idempotencyContextFromRequest, IdempotencyError } from '../idempotency.js';

export const adjustmentRoutes = new Elysia({ prefix: '/inventory/adjustments' })
  .derive(async ({ request, set }) => {
    const auth = await requireSession(request, request.method);
    if ('status' in auth) {
      set.status = auth.status;
      return { session: null };
    }
    return { 
      session: { 
        ...auth.ctx, 
        activeOrganizationId: request.headers.get('x-active-organization') ?? auth.ctx.activeOrganizationId 
      } 
    };
  })
  .post('/', async ({ session, body, set }) => {
    if (!session) {
      return;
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
      warehouseId: t.String(),
      reason: t.String(),
      items: t.Array(t.Object({
        productId: t.String(),
        quantityChange: t.Numeric(),
        reason: t.String(),
      })),
    }),
  })
  .post('/:id/post', async ({ params, request, session, set }) => {
    if (!session) {
      return;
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

    const idempotency = idempotencyContextFromRequest(request);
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
  });
