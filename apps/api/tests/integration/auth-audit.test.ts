/**
 * Auth audit (BR-026): login, logout and session revoke write audit_logs rows in the
 * same transaction as the session change. organization_id is NULL when no active
 * organization is selected, and tenant reads never return those NULL rows for an org.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { Elysia } from 'elysia';
import { and, eq, isNull } from 'drizzle-orm';
import { closeDb, getDb, schema } from '@stockflow/database';
import { login, registerUser, revokeSession } from '../../src/auth/service.js';
import { authRoutes } from '../../src/routes/auth.js';

const db = getDb();
const app = new Elysia().use(authRoutes);
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PASSWORD = 'Auth-Audit-Pass-12345';
const emailFor = (tag: string) => `authaudit-${tag}-${run}@test.local`;

afterAll(async () => {
  await closeDb();
});

async function makeOrg(tag: string): Promise<string> {
  const [o] = await db
    .insert(schema.organizations)
    .values({ name: `AuthAudit ${tag} ${run}`, slug: `authaudit-${tag}-${run}` })
    .returning({ id: schema.organizations.id });
  return o!.id;
}

async function registerActive(email: string, displayName: string) {
  const orgId = await makeOrg(`reg-${Math.random().toString(36).slice(2, 6)}`);
  const res = await registerUser({ email, password: PASSWORD, displayName, organizationId: orgId });
  if (!res.userId) throw new Error('registerUser returned null userId');
  await db.update(schema.users).set({ status: 'active' }).where(eq(schema.users.id, res.userId));
  return { userId: res.userId };
}

/** Logs in and returns the new session id; optionally sets its active organization. */
async function loginWithOrg(email: string, orgId: string | null) {
  await db.update(schema.users).set({ status: 'active' }).where(eq(schema.users.email, email));
  const issued = await login({ email, password: PASSWORD });
  if (orgId) {
    await db
      .update(schema.sessions)
      .set({ activeOrganizationId: orgId })
      .where(eq(schema.sessions.id, issued.sessionId));
  }
  return issued;
}

async function auditRowsFor(entityId: string) {
  return db
    .select()
    .from(schema.auditLogs)
    .where(eq(schema.auditLogs.entityId, entityId));
}

describe('auth audit: login (BR-026)', () => {
  it('writes auth.login with organization_id NULL when no org is selected', async () => {
    const email = emailFor('login-noorg');
    const { userId } = await registerActive(email, 'NoOrg');
    const issued = await login({ email, password: PASSWORD });

    const rows = await auditRowsFor(issued.sessionId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.action).toBe('auth.login');
    expect(rows[0]!.entityType).toBe('session');
    expect(rows[0]!.organizationId).toBeNull();
    expect(rows[0]!.userId).toBe(userId);
  });
});

describe('auth audit: logout over HTTP (BR-026)', () => {
  it('writes auth.logout with the session active org when one is set', async () => {
    const orgId = await makeOrg('logout-org');
    const email = emailFor('logout-org');
    await registerUser({ email, password: PASSWORD, displayName: 'LogoutOrg', organizationId: orgId });
    const issued = await loginWithOrg(email, orgId);

    const res = await app.handle(
      new Request('http://localhost/api/v1/auth/logout', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `sf_session=${issued.token}`,
          'x-csrf-token': issued.csrfToken,
        },
        body: '{}',
      }),
    );
    expect(res.status).toBe(200);

    const rows = await auditRowsFor(issued.sessionId);
    const logout = rows.filter((r) => r.action === 'auth.logout');
    expect(logout).toHaveLength(1);
    expect(logout[0]!.organizationId).toBe(orgId);
  });

  it('writes auth.logout with organization_id NULL when no org is set', async () => {
    const email = emailFor('logout-noorg');
    await registerUser({ email, password: PASSWORD, displayName: 'LogoutNoOrg', organizationId: await makeOrg('logout-noorg') });
    const issued = await loginWithOrg(email, null);

    const res = await app.handle(
      new Request('http://localhost/api/v1/auth/logout', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `sf_session=${issued.token}`,
          'x-csrf-token': issued.csrfToken,
        },
        body: '{}',
      }),
    );
    expect(res.status).toBe(200);

    const logout = (await auditRowsFor(issued.sessionId)).filter((r) => r.action === 'auth.logout');
    expect(logout).toHaveLength(1);
    expect(logout[0]!.organizationId).toBeNull();
  });
});

describe('auth audit: session revoke (BR-026)', () => {
  it('writes auth.session.revoke with the org of the revoked session', async () => {
    const orgId = await makeOrg('revoke-org');
    const email = emailFor('revoke-org');
    const { userId } = await registerUser({ email, password: PASSWORD, displayName: 'RevokeOrg', organizationId: orgId });
    if (!userId) throw new Error('registerUser returned null');
    const issued = await loginWithOrg(email, orgId);

    await expect(revokeSession(issued.sessionId, userId)).resolves.toBe(true);

    const revoke = (await auditRowsFor(issued.sessionId)).filter(
      (r) => r.action === 'auth.session.revoke',
    );
    expect(revoke).toHaveLength(1);
    expect(revoke[0]!.organizationId).toBe(orgId);
  });

  it('writes auth.session.revoke with organization_id NULL when no org is set', async () => {
    const email = emailFor('revoke-noorg');
    const { userId } = await registerUser({ email, password: PASSWORD, displayName: 'RevokeNoOrg', organizationId: await makeOrg('revoke-noorg') });
    if (!userId) throw new Error('registerUser returned null');
    const issued = await loginWithOrg(email, null);

    await expect(revokeSession(issued.sessionId, userId)).resolves.toBe(true);

    const revoke = (await auditRowsFor(issued.sessionId)).filter(
      (r) => r.action === 'auth.session.revoke',
    );
    expect(revoke).toHaveLength(1);
    expect(revoke[0]!.organizationId).toBeNull();
  });

  it('writes no audit row when the session is already revoked or belongs to another user', async () => {
    const email = emailFor('revoke-noop');
    const { userId } = await registerUser({ email, password: PASSWORD, displayName: 'RevokeNoop', organizationId: await makeOrg('revoke-noop') });
    if (!userId) throw new Error('registerUser returned null');
    const issued = await loginWithOrg(email, null);

    await expect(revokeSession(issued.sessionId, userId)).resolves.toBe(true);
    await expect(revokeSession(issued.sessionId, userId)).resolves.toBe(false);
    await expect(
      revokeSession(issued.sessionId, '00000000-0000-4000-8000-0000000000ff'),
    ).resolves.toBe(false);

    const revokes = (await auditRowsFor(issued.sessionId)).filter(
      (r) => r.action === 'auth.session.revoke',
    );
    expect(revokes).toHaveLength(1);
  });
});

describe('auth audit: tenant isolation (BR-026)', () => {
  it('org-scoped reads never return NULL-org auth rows, and other orgs never see them', async () => {
    const orgA = await makeOrg('iso-a');
    const orgB = await makeOrg('iso-b');
    const email = emailFor('iso');
    const { userId } = await registerUser({ email, password: PASSWORD, displayName: 'Iso', organizationId: orgA });
    if (!userId) throw new Error('registerUser returned null');

    // One NULL-org login and one org-A revoke, both for the same user.
    const noOrg = await loginWithOrg(email, null);
    const withOrg = await loginWithOrg(email, orgA);
    await revokeSession(withOrg.sessionId, userId);

    // Org A scope: sees its own revoke, and no NULL-org row.
    const forA = await db
      .select({ action: schema.auditLogs.action, organizationId: schema.auditLogs.organizationId })
      .from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.userId, userId), eq(schema.auditLogs.organizationId, orgA)));
    expect(forA.map((r) => r.action)).toEqual(['auth.session.revoke']);

    // Org B scope: sees nothing for this user.
    const forB = await db
      .select({ id: schema.auditLogs.id })
      .from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.userId, userId), eq(schema.auditLogs.organizationId, orgB)));
    expect(forB).toHaveLength(0);

    // The NULL-org rows exist, and only an explicit IS NULL query returns them.
    // withOrg's login was logged before its org was set, so it is NULL; its revoke is org A.
    const nullRows = await db
      .select({ entityId: schema.auditLogs.entityId, action: schema.auditLogs.action })
      .from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.userId, userId), isNull(schema.auditLogs.organizationId)));
    expect(nullRows).toContainEqual({ entityId: noOrg.sessionId, action: 'auth.login' });
    expect(nullRows.filter((r) => r.action === 'auth.session.revoke')).toHaveLength(0);
  });
});
