import { Elysia, t } from 'elysia';
import { TransferError, TransferService } from '../inventory/transfer.js';
import { InsufficientStockError } from '../inventory/stock.js';
import { authorize, resolveEntityBranch, resolveWarehouseBranch } from '../auth/rbac.js';
import { requireSession } from '../routes/auth.js';
import { eq, and } from 'drizzle-orm';
import { idempotencyContextFromRequest, IdempotencyError } from '../idempotency.js';
import { notifyApprovers } from '../notifications/in-app.js';

const uuid = t.String({ format: 'uuid' });
const quantity = t.String({ maxLength: 19, pattern: '^[0-9]+(\\.[0-9]{1,3})?$' });

function logTransferError(
  action: string,
  ctx: { transferId?: string; userId?: string; orgId?: string | null },
  err: unknown,
) {
  const code = err instanceof TransferError ? err.code : 'BAD_REQUEST';
  const status = err instanceof TransferError ? err.status : 400;
  const message = err instanceof Error ? err.message : 'Unknown error';
  console.error(
    JSON.stringify({
      level: 'error',
      module: 'transfers',
      action,
      transferId: ctx.transferId ?? null,
      userId: ctx.userId ?? null,
      organizationId: ctx.orgId ?? null,
      status,
      code,
      message,
      timestamp: new Date().toISOString(),
    }),
  );
}

export function createTransferRoutes(prefix: string) {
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
      logTransferError('create', { userId: session.userId, orgId: session.activeOrganizationId }, e);
      if (e instanceof TransferError) {
        set.status = e.status;
        return { success: false, error: { code: e.code, message: e.message } };
      }
      if (e instanceof InsufficientStockError) {
        set.status = 409;
        return { success: false, error: { code: 'INSUFFICIENT_STOCK', message: e.message } };
      }
      throw e;
    }
  }, {
    body: t.Object({
      sourceWarehouseId: uuid,
      destinationWarehouseId: uuid,
      items: t.Array(
        t.Object({
          productId: uuid,
          quantity,
          unitId: uuid,
        }),
        { minItems: 1, maxItems: 100 },
      ),
    }),
  })
  .post('/:id/dispatch', async ({ params, request, session, authError, set }) => {
    if (!session) {
      set.status = authError?.status ?? 401;
      return { success: false, error: { code: authError?.code ?? 'UNAUTHORIZED', message: authError?.message ?? 'Authentication required' } };
    }
    const branchId = session.activeOrganizationId
      ? await resolveEntityBranch('transfer', session.activeOrganizationId, params.id)
      : undefined;
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'transfer.dispatch',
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
      const transfer = await TransferService.dispatch(params.id, session.userId, session.activeOrganizationId!, idempotency.context);
      return { success: true, data: transfer };
    } catch (e: unknown) {
      logTransferError('dispatch', { transferId: params.id, userId: session.userId, orgId: session.activeOrganizationId }, e);
      if (e instanceof IdempotencyError) {
        set.status = e.status;
        return { success: false, error: { code: e.code, message: e.message } };
      }
      if (e instanceof TransferError) {
        set.status = e.status;
        return { success: false, error: { code: e.code, message: e.message } };
      }
      if (e instanceof InsufficientStockError) {
        set.status = 409;
        return { success: false, error: { code: 'INSUFFICIENT_STOCK', message: e.message } };
      }
      throw e;
    }
  }, { params: t.Object({ id: uuid }) })
  .post('/:id/receive', async ({ params, request, session, authError, set }) => {
    if (!session) {
      set.status = authError?.status ?? 401;
      return { success: false, error: { code: authError?.code ?? 'UNAUTHORIZED', message: authError?.message ?? 'Authentication required' } };
    }
    let branchId: string | undefined;
    if (session.activeOrganizationId) {
      const { getDb, schema } = await import('@stockflow/database');
      const [tr] = await getDb()
        .select({ destinationWarehouseId: schema.stockTransfers.destinationWarehouseId })
        .from(schema.stockTransfers)
        .where(and(eq(schema.stockTransfers.id, params.id), eq(schema.stockTransfers.organizationId, session.activeOrganizationId)));
      if (tr) {
        branchId = await resolveWarehouseBranch(session.activeOrganizationId, tr.destinationWarehouseId);
      }
    }
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'transfer.receive',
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
      const transfer = await TransferService.receive(params.id, session.userId, session.activeOrganizationId!, idempotency.context);
      return { success: true, data: transfer };
    } catch (e: unknown) {
      logTransferError('receive', { transferId: params.id, userId: session.userId, orgId: session.activeOrganizationId }, e);
      if (e instanceof IdempotencyError) {
        set.status = e.status;
        return { success: false, error: { code: e.code, message: e.message } };
      }
      if (e instanceof TransferError) {
        set.status = e.status;
        return { success: false, error: { code: e.code, message: e.message } };
      }
      if (e instanceof InsufficientStockError) {
        set.status = 409;
        return { success: false, error: { code: 'INSUFFICIENT_STOCK', message: e.message } };
      }
      throw e;
    }
  }, { params: t.Object({ id: uuid }) })
  .post('/:id/cancel', async ({ params, request, session, authError, set }) => {
    if (!session) {
      set.status = authError?.status ?? 401;
      return { success: false, error: { code: authError?.code ?? 'UNAUTHORIZED', message: authError?.message ?? 'Authentication required' } };
    }
    const branchId = session.activeOrganizationId
      ? await resolveEntityBranch('transfer', session.activeOrganizationId, params.id)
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
    const idempotency = idempotencyContextFromRequest(request, null, session.userId);
    if ('error' in idempotency) {
      set.status = 422;
      return { success: false, error: { code: 'VALIDATION_ERROR', message: 'Idempotency-Key must be at most 200 characters' } };
    }
    try {
      const transfer = await TransferService.cancel(params.id, session.userId, session.activeOrganizationId!, idempotency.context);
      return { success: true, data: transfer };
    } catch (e: unknown) {
      logTransferError('cancel', { transferId: params.id, userId: session.userId, orgId: session.activeOrganizationId }, e);
      if (e instanceof IdempotencyError) {
        set.status = e.status;
        return { success: false, error: { code: e.code, message: e.message } };
      }
      if (e instanceof TransferError) {
        set.status = e.status;
        return { success: false, error: { code: e.code, message: e.message } };
      }
      if (e instanceof InsufficientStockError) {
        set.status = 409;
        return { success: false, error: { code: 'INSUFFICIENT_STOCK', message: e.message } };
      }
      throw e;
    }
  }, { params: t.Object({ id: uuid }) })
  .post('/:id/submit', async ({ params, session, authError, set }) => {
    if (!session) {
      set.status = authError?.status ?? 401;
      return { success: false, error: { code: authError?.code ?? 'UNAUTHORIZED', message: authError?.message ?? 'Authentication required' } };
    }
    const branchId = session.activeOrganizationId
      ? await resolveEntityBranch('transfer', session.activeOrganizationId, params.id)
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
      const transfer = await TransferService.submit(params.id, session.userId, session.activeOrganizationId!);
      await notifyApprovers({
        organizationId: session.activeOrganizationId!,
        permission: 'transfer.approve',
        excludeUserId: session.userId,
        branchId,
        title: `Transfer ${transfer.documentNo} awaiting approval`,
        body: `Stock transfer ${transfer.documentNo} has been submitted for approval.`,
      });
      return { success: true, data: transfer };
    } catch (e: unknown) {
      if (e instanceof TransferError) {
        set.status = e.status;
        return { success: false, error: { code: e.code, message: e.message } };
      }
      throw e;
    }
  }, { params: t.Object({ id: uuid }) })
  .post('/:id/approve', async ({ params, session, authError, set }) => {
    if (!session) {
      set.status = authError?.status ?? 401;
      return { success: false, error: { code: authError?.code ?? 'UNAUTHORIZED', message: authError?.message ?? 'Authentication required' } };
    }
    const branchId = session.activeOrganizationId
      ? await resolveEntityBranch('transfer', session.activeOrganizationId, params.id)
      : undefined;
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'transfer.approve',
      branchId,
    });
    if (!('access' in authResult)) {
      set.status = 403;
      return { success: false, error: { code: 'FORBIDDEN', message: 'Permission denied' } };
    }
    try {
      const transfer = await TransferService.approve(params.id, session.userId, session.activeOrganizationId!);
      return { success: true, data: transfer };
    } catch (e: unknown) {
      if (e instanceof TransferError) {
        set.status = e.status;
        return { success: false, error: { code: e.code, message: e.message } };
      }
      throw e;
    }
  }, { params: t.Object({ id: uuid }) })
  .post('/:id/reject', async ({ params, body, session, authError, set }) => {
    if (!session) {
      set.status = authError?.status ?? 401;
      return { success: false, error: { code: authError?.code ?? 'UNAUTHORIZED', message: authError?.message ?? 'Authentication required' } };
    }
    const branchId = session.activeOrganizationId
      ? await resolveEntityBranch('transfer', session.activeOrganizationId, params.id)
      : undefined;
    const authResult = await authorize({
      userId: session.userId,
      organizationHeader: session.activeOrganizationId,
      permission: 'transfer.approve',
      branchId,
    });
    if (!('access' in authResult)) {
      set.status = 403;
      return { success: false, error: { code: 'FORBIDDEN', message: 'Permission denied' } };
    }
    try {
      const transfer = await TransferService.reject(params.id, session.userId, session.activeOrganizationId!, body.reason);
      return { success: true, data: transfer };
    } catch (e: unknown) {
      if (e instanceof TransferError) {
        set.status = e.status;
        return { success: false, error: { code: e.code, message: e.message } };
      }
      throw e;
    }
  }, { params: t.Object({ id: uuid }), body: t.Object({ reason: t.String({ minLength: 1, maxLength: 500 }) }) })
  .get('/', async ({ session, authError, set }) => {
    if (!session) {
      set.status = authError?.status ?? 401;
      return { success: false, error: { code: authError?.code ?? 'UNAUTHORIZED', message: authError?.message ?? 'Authentication required' } };
    }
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
    const { desc, inArray, or } = await import('drizzle-orm');
    const db = getDb();
    let allowedWhIds: string[] | null = null;
    if (!authResult.access.isOrgWide) {
      if (authResult.access.branchIds.size === 0) {
        // Fail closed: zero-branch non-org-wide members have no branch visibility (F13)
        return { success: true, data: { items: [] } };
      }
      const whs = await db
        .select({ id: schema.warehouses.id })
        .from(schema.warehouses)
        .where(
          and(
            eq(schema.warehouses.organizationId, authResult.access.organizationId),
            inArray(schema.warehouses.branchId, Array.from(authResult.access.branchIds)),
          ),
        );
      allowedWhIds = whs.map((w) => w.id);
      if (allowedWhIds.length === 0) {
        return { success: true, data: { items: [] } };
      }
    }
    const whereClause = allowedWhIds
      ? and(
          eq(schema.stockTransfers.organizationId, authResult.access.organizationId),
          or(
            inArray(schema.stockTransfers.sourceWarehouseId, allowedWhIds),
            inArray(schema.stockTransfers.destinationWarehouseId, allowedWhIds),
          ),
        )
      : eq(schema.stockTransfers.organizationId, authResult.access.organizationId);
    const items = await db
      .select()
      .from(schema.stockTransfers)
      .where(whereClause)
      .orderBy(desc(schema.stockTransfers.createdAt))
      .limit(50);
    return { success: true, data: { items } };
  })
  .get('/:id', async ({ params, session, authError, set }) => {
    if (!session) {
      set.status = authError?.status ?? 401;
      return { success: false, error: { code: authError?.code ?? 'UNAUTHORIZED', message: authError?.message ?? 'Authentication required' } };
    }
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
      .where(and(eq(schema.stockTransfers.id, params.id), eq(schema.stockTransfers.organizationId, authResult.access.organizationId)))
      .limit(1);

    if (!transfer) {
      set.status = 404;
      return { success: false, error: { code: 'NOT_FOUND', message: 'Transfer not found' } };
    }
    if (!authResult.access.isOrgWide) {
      const [srcBranchId, dstBranchId] = await Promise.all([
        resolveWarehouseBranch(authResult.access.organizationId, transfer.sourceWarehouseId),
        resolveWarehouseBranch(authResult.access.organizationId, transfer.destinationWarehouseId),
      ]);
      const hasAccess =
        (srcBranchId !== undefined && authResult.access.branchIds.has(srcBranchId)) ||
        (dstBranchId !== undefined && authResult.access.branchIds.has(dstBranchId));
      if (!hasAccess) {
        set.status = 403;
        return { success: false, error: { code: 'FORBIDDEN', message: 'Branch out of scope' } };
      }
    }
    const items = await db
      .select()
      .from(schema.stockTransferItems)
      .where(
        and(
          eq(schema.stockTransferItems.stockTransferId, transfer.id),
          eq(schema.stockTransferItems.organizationId, authResult.access.organizationId),
        ),
      );
    return { success: true, data: { ...transfer, items } };
  }, { params: t.Object({ id: uuid }) });
}

export const transferRoutes = createTransferRoutes('/inventory/transfers');
export const transferV1Routes = createTransferRoutes('/api/v1/transfers');
