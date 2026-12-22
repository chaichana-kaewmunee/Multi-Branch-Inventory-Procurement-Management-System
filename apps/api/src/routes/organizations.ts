import { Elysia, t } from 'elysia';
import { and, eq, isNull } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import { requireSession } from './auth.js';
import { AuditService } from '../inventory/audit.js';

function errorBody(code: string, message: string) {
  return { success: false as const, error: { code, message } };
}

function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === '23505') return true;
  }
  return false;
}

const audit = new AuditService();

export const organizationRoutes = new Elysia({ prefix: '/api/v1/organizations' })
  .get('/', async ({ request, set }) => {
    const auth = await requireSession(request, request.method);
    if ('status' in auth) {
      set.status = auth.status;
      return errorBody(auth.code, auth.message);
    }
    const db = getDb();
    const rows = await db
      .select({
        id: schema.organizations.id,
        name: schema.organizations.name,
        slug: schema.organizations.slug,
        status: schema.organizations.status,
        membershipStatus: schema.memberships.status,
        membershipId: schema.memberships.id,
      })
      .from(schema.memberships)
      .innerJoin(schema.organizations, eq(schema.memberships.organizationId, schema.organizations.id))
      .where(eq(schema.memberships.userId, auth.ctx.userId));
    return { success: true, data: { items: rows } };
  })
  .post(
    '/',
    async ({ body, request, set }) => {
      const auth = await requireSession(request, request.method);
      if ('status' in auth) {
        set.status = auth.status;
        return errorBody(auth.code, auth.message);
      }
      const db = getDb();
      const slug = body.slug.trim().toLowerCase();
      const name = body.name.trim();
      try {
        const created = await db.transaction(async (tx) => {
          const [org] = await tx
            .insert(schema.organizations)
            .values({ name, slug, status: 'active' })
            .returning();
          if (!org) throw new Error('Failed to create organization');

          await tx
            .insert(schema.branches)
            .values({ organizationId: org.id, code: 'MAIN', name: 'Main Branch' });

          const [membership] = await tx
            .insert(schema.memberships)
            .values({
              organizationId: org.id,
              userId: auth.ctx.userId,
              status: 'active',
              isDefault: false,
            })
            .returning({ id: schema.memberships.id });

          const [ownerRole] = await tx
            .select({ id: schema.roles.id })
            .from(schema.roles)
            .where(and(isNull(schema.roles.organizationId), eq(schema.roles.name, 'owner')));
          if (membership && ownerRole) {
            await tx
              .insert(schema.membershipRoles)
              .values({ membershipId: membership.id, roleId: ownerRole.id });
          }

          await audit.log(
            {
              organizationId: org.id,
              userId: auth.ctx.userId,
              action: 'ORGANIZATION_CREATED',
              entityType: 'organization',
              entityId: org.id,
              metadata: { name, slug },
            },
            tx,
          );
          return org;
        });
        set.status = 201;
        return { success: true, data: created };
      } catch (err) {
        if (isUniqueViolation(err)) {
          set.status = 409;
          return errorBody('CONFLICT', 'Organization slug already exists');
        }
        throw err;
      }
    },
    {
      body: t.Object({
        name: t.String({ minLength: 1, maxLength: 200 }),
        slug: t.String({ minLength: 2, maxLength: 100, pattern: '^[a-z0-9-]+$' }),
      }),
    },
  )
  .post(
    '/:id/accept',
    async ({ params, request, set }) => {
      const auth = await requireSession(request, request.method);
      if ('status' in auth) {
        set.status = auth.status;
        return errorBody(auth.code, auth.message);
      }
      const db = getDb();
      const [updated] = await db
        .update(schema.memberships)
        .set({ status: 'active' })
        .where(
          and(
            eq(schema.memberships.organizationId, params.id),
            eq(schema.memberships.userId, auth.ctx.userId),
            eq(schema.memberships.status, 'invited'),
          ),
        )
        .returning({ id: schema.memberships.id, organizationId: schema.memberships.organizationId });
      if (!updated) {
        set.status = 404;
        return errorBody('NOT_FOUND', 'Pending invitation not found');
      }
      await audit.log({
        organizationId: updated.organizationId,
        userId: auth.ctx.userId,
        action: 'MEMBERSHIP_INVITE_ACCEPTED',
        entityType: 'membership',
        entityId: updated.id,
      });
      return { success: true, data: updated };
    },
    { params: t.Object({ id: t.String({ format: 'uuid' }) }) },
  );
