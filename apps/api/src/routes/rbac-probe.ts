/**
 * Test-only probe routes that exercise `authorize()` over HTTP (Gate 2, SEC-05/10/11).
 * Not mounted by server.ts. Tests build a separate Elysia app that uses this module.
 * Replace with real Phase 3 routes once inventory tables exist.
 */
import { Elysia, t } from 'elysia';
import { authorize } from '../auth/rbac.js';
import { requireSession } from './auth.js';

export const rbacProbeRoutes = new Elysia({ prefix: '/api/v1/_probe' }).post(
  '/adjust',
  async ({ request, set, body }) => {
    const session = await requireSession(request, request.method);
    if ('status' in session) {
      set.status = session.status;
      return { success: false, error: { code: session.code, message: session.message } };
    }
    const result = await authorize({
      userId: session.ctx.userId,
      organizationHeader: request.headers.get('x-active-organization'),
      permission: 'inventory.adjust.create',
      branchId: body.branchId,
    });
    if ('status' in result) {
      set.status = result.status;
      return { success: false, error: { code: result.code, message: result.message } };
    }
    return { success: true, data: { organizationId: result.access.organizationId } };
  },
  {
    body: t.Object({ branchId: t.String({ maxLength: 36 }) }),
  },
);
