import { Elysia, t } from 'elysia';
import { TransferError, TransferService } from '../inventory/transfer.js';
import { authorize, resolveWarehouseBranch } from '../auth/rbac.js';
import { requireSession } from '../routes/auth.js';
import { eq, and } from 'drizzle-orm';

export const transferRoutes = new Elysia({ prefix: '/inventory/transfers' })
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
    if (!session) return;
    const branchId = session.activeOrganizationId
      ? await resolveWarehouseBranch(session.activeOrganizationId, body.sourceWarehouseId)
      : undefined;
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'transfer.create',
      branchId,
    });
    if (!('access' in authResult)) {
      set.status = 403;
      return { success: false, error: { code: 'FORBIDDEN', message: 'Permission denied' } };
    }
    try {
      const transfer = await TransferService.create(session.activeOrganizationId!, session.userId, body);
      return { success: true, data: transfer };
    } catch (e: unknown) {
      if (e instanceof TransferError) {
        set.status = e.status;
        return { success: false, error: { code: e.code, message: e.message } };
      }
      set.status = 400;
      return { success: false, error: { code: 'BAD_REQUEST', message: e instanceof Error ? e.message : 'Unknown error' } };
    }
  }, {
    body: t.Object({
      sourceWarehouseId: t.String(),
      destinationWarehouseId: t.String(),
      items: t.Array(t.Object({
        productId: t.String(),
        quantity: t.String(),
        unitId: t.String(),
      })),
    }),
  })
  .post('/:id/dispatch', async ({ params, session, set }) => {
    if (!session) return;
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'transfer.dispatch',
    });
    if (!('access' in authResult)) {
      set.status = 403;
      return { success: false, error: { code: 'FORBIDDEN', message: 'Permission denied' } };
    }
    try {
      const transfer = await TransferService.dispatch(params.id, session.userId, session.activeOrganizationId!);
      return { success: true, data: transfer };
    } catch (e: unknown) {
      if (e instanceof TransferError) {
        set.status = e.status;
        return { success: false, error: { code: e.code, message: e.message } };
      }
      set.status = 400;
      return { success: false, error: { code: 'BAD_REQUEST', message: e instanceof Error ? e.message : 'Unknown error' } };
    }
  })
  .post('/:id/receive', async ({ params, session, set }) => {
    if (!session) return;
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'transfer.receive',
    });
    if (!('access' in authResult)) {
      set.status = 403;
      return { success: false, error: { code: 'FORBIDDEN', message: 'Permission denied' } };
    }
    try {
      const transfer = await TransferService.receive(params.id, session.userId, session.activeOrganizationId!);
      return { success: true, data: transfer };
    } catch (e: unknown) {
      if (e instanceof TransferError) {
        set.status = e.status;
        return { success: false, error: { code: e.code, message: e.message } };
      }
      set.status = 400;
      return { success: false, error: { code: 'BAD_REQUEST', message: e instanceof Error ? e.message : 'Unknown error' } };
    }
  })
  .post('/:id/cancel', async ({ params, session, set }) => {
    if (!session) return;
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'transfer.create',
    });
    if (!('access' in authResult)) {
      set.status = 403;
      return { success: false, error: { code: 'FORBIDDEN', message: 'Permission denied' } };
    }
    try {
      const transfer = await TransferService.cancel(params.id, session.userId, session.activeOrganizationId!);
      return { success: true, data: transfer };
    } catch (e: unknown) {
      if (e instanceof TransferError) {
        set.status = e.status;
        return { success: false, error: { code: e.code, message: e.message } };
      }
      set.status = 400;
      return { success: false, error: { code: 'BAD_REQUEST', message: e instanceof Error ? e.message : 'Unknown error' } };
    }
  })
  .get('/', async ({ session, set }) => {
    if (!session) return;
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'transfer.read',
    });
    if (!('access' in authResult)) {
      set.status = 403;
      return { success: false, error: { code: 'FORBIDDEN', message: 'Permission denied' } };
    }
    const { getDb, schema } = await import('@stockflow/database');
    const { desc } = await import('drizzle-orm');
    const db = getDb();
    const items = await db
      .select()
      .from(schema.stockTransfers)
      .where(eq(schema.stockTransfers.organizationId, session.activeOrganizationId!))
      .orderBy(desc(schema.stockTransfers.createdAt))
      .limit(50);
    return { success: true, data: { items } };
  })
  .get('/:id', async ({ params, session, set }) => {
    if (!session) return;
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'transfer.read',
    });
    if (!('access' in authResult)) {
      set.status = 403;
      return { success: false, error: { code: 'FORBIDDEN', message: 'Permission denied' } };
    }
    const { getDb, schema } = await import('@stockflow/database');
    const db = getDb();
    const [transfer] = await db.select().from(schema.stockTransfers)
      .where(and(eq(schema.stockTransfers.id, params.id), eq(schema.stockTransfers.organizationId, session.activeOrganizationId!)))
      .limit(1);
    
    if (!transfer) {
      set.status = 404;
      return { success: false, error: { code: 'NOT_FOUND', message: 'Transfer not found' } };
    }
    return { success: true, data: transfer };
  });
