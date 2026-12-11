/**
 * RBAC over HTTP (Gate 2): SEC-05 forged org header, SEC-10 read-only POST,
 * SEC-11 mid-session role removal. Uses the test-only probe route.
 * Fixtures are inserted directly, with unique ids per run.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Elysia } from 'elysia';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from '@stockflow/database';
import { createSession } from '../../src/auth/service.js';
import { rbacProbeRoutes } from '../../src/routes/rbac-probe.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const app = new Elysia().use(rbacProbeRoutes);

let orgA: string;
let orgB: string;
let branchA: string;

async function roleId(name: string): Promise<string> {
  const [row] = await db
    .select({ id: schema.roles.id })
    .from(schema.roles)
    .where(and(eq(schema.roles.name, name)));
  if (!row) throw new Error(`role ${name} not seeded`);
  return row.id;
}

/** Creates a user with a membership in orgA and the given role; returns a live session. */
async function userWithRole(tag: string, roleName: string) {
  const [u] = await db
    .insert(schema.users)
    .values({ email: `rbac-http-${tag}-${run}@test.local`, passwordHash: 'x', displayName: tag })
    .returning({ id: schema.users.id });
  const [m] = await db
    .insert(schema.memberships)
    .values({ organizationId: orgA, userId: u!.id })
    .returning({ id: schema.memberships.id });
  await db.insert(schema.userBranchAccess).values({ membershipId: m!.id, branchId: branchA });
  await db
    .insert(schema.membershipRoles)
    .values({ membershipId: m!.id, roleId: await roleId(roleName) });
  const issued = await createSession(u!.id);
  return { userId: u!.id, membershipId: m!.id, token: issued.token, csrf: issued.csrfToken };
}

function post(
  session: { token: string; csrf: string },
  org: string | null,
  branchId: string,
) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    cookie: `sf_session=${session.token}`,
    'x-csrf-token': session.csrf,
  };
  if (org) headers['x-active-organization'] = org;
  return app.handle(
    new Request('http://localhost/api/v1/_probe/adjust', {
      method: 'POST',
      headers,
      body: JSON.stringify({ branchId }),
    }),
  );
}

beforeAll(async () => {
  await seedRbac(db);
  const [a] = await db
    .insert(schema.organizations)
    .values({ name: `HTTP Org A ${run}`, slug: `http-a-${run}` })
    .returning({ id: schema.organizations.id });
  const [b] = await db
    .insert(schema.organizations)
    .values({ name: `HTTP Org B ${run}`, slug: `http-b-${run}` })
    .returning({ id: schema.organizations.id });
  orgA = a!.id;
  orgB = b!.id;
  const [br] = await db
    .insert(schema.branches)
    .values({ organizationId: orgA, name: 'Main', code: `M${run}` })
    .returning({ id: schema.branches.id });
  branchA = br!.id;
});

afterAll(async () => {
  await closeDb();
});

describe('HTTP RBAC', () => {
  it('SEC-05: forged X-Active-Organization of another org returns 403 (positive control: own org 200)', async () => {
    const s = await userWithRole('forged', 'manager');
    const control = await post(s, orgA, branchA);
    expect(control.status).toBe(200);
    const forged = await post(s, orgB, branchA);
    expect(forged.status).toBe(403);
    expect(((await forged.json()) as { error: { message: string } }).error.message).toBe(
      'No active membership in this organization',
    );
  });

  it('SEC-05: a valid membership org is accepted', async () => {
    const s = await userWithRole('valid', 'manager');
    const res = await post(s, orgA, branchA);
    expect(res.status).toBe(200);
  });

  it('SEC-10: auditor (read-only) POST returns 403 for missing permission', async () => {
    const s = await userWithRole('auditor', 'auditor');
    const res = await post(s, orgA, branchA);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe(
      'Permission denied',
    );
  });

  it('SEC-21: oversized payload field is rejected with 422 before the handler runs', async () => {
    const s = await userWithRole('oversize', 'manager');
    const res = await post(s, orgA, 'a'.repeat(1024 * 1024));
    expect(res.status).toBe(422);
  });

  it('SEC-11: role removed mid-session -> next request returns 403', async () => {
    const s = await userWithRole('revoke', 'manager');
    expect((await post(s, orgA, branchA)).status).toBe(200);

    await db
      .delete(schema.membershipRoles)
      .where(
        and(
          eq(schema.membershipRoles.membershipId, (await db
            .select({ id: schema.memberships.id })
            .from(schema.memberships)
            .where(eq(schema.memberships.userId, s.userId)))[0]!.id),
          eq(schema.membershipRoles.roleId, await roleId('manager')),
        ),
      );

    expect((await post(s, orgA, branchA)).status).toBe(403);
  });
});
