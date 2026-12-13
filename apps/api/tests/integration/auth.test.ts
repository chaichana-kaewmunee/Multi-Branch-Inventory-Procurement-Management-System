/**
 * Auth integration tests (Phase 2): lockout (SEC-16), revoked session (SEC-19),
 * and password never echoed back (SEC-20). Each run uses unique emails so
 * lockouts from a previous run cannot leak in.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb, schema, closeDb } from '@stockflow/database';
import { registerUser, login, resolveSession, revokeSession } from '../../src/auth/service.js';

const run = Date.now().toString(36);
const emailFor = (tag: string) => `${tag}-${run}@test.local`;
const PASSWORD = 'Integration-Pass-12345';

async function makeOrg(tag: string) {
  const [org] = await getDb()
    .insert(schema.organizations)
    .values({ name: `AuthTest ${tag} ${run}`, slug: `authtest-${tag}-${run}` })
    .returning({ id: schema.organizations.id });
  return org!.id;
}

afterAll(async () => {
  await closeDb();
});

describe('auth lockout (SEC-16)', () => {
  it('rejects further logins after repeated failures, even with the right password', async () => {
    const email = emailFor('lockout');
    await registerUser({ email, password: PASSWORD, displayName: 'Lockout', organizationId: await makeOrg('lock') });

    for (let i = 0; i < 5; i++) {
      await expect(login({ email, password: 'wrong-password-xx' })).rejects.toThrow();
    }
    await expect(login({ email, password: PASSWORD })).rejects.toThrow();

    const db = getDb();
    const [row] = await db.select().from(schema.users).where(eq(schema.users.email, email));
    expect(row?.lockedUntil).not.toBeNull();
  });
});

describe('revoked session (SEC-19)', () => {
  it('returns no session for a token after it has been revoked', async () => {
    const email = emailFor('revoke');
    const { userId } = await registerUser({ email, password: PASSWORD, displayName: 'Revoke', organizationId: await makeOrg('rev') });
    if (!userId) throw new Error('registerUser returned null userId');
    await getDb().update(schema.users).set({ status: 'active' }).where(eq(schema.users.id, userId));
    const issued = await login({ email, password: PASSWORD });

    const before = await resolveSession(issued.token);
    expect(before?.userId).toBe(userId);

    const db = getDb();
    const [row] = await db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(eq(schema.sessions.userId, userId));
    expect(row).toBeDefined();

    await expect(revokeSession(row!.id, userId)).resolves.toBe(true);
    await expect(resolveSession(issued.token)).resolves.toBeNull();
  });
});

describe('password never leaks (SEC-20)', () => {
  it('does not store the plain password in the users row', async () => {
    const email = emailFor('leak');
    await registerUser({ email, password: PASSWORD, displayName: 'Leak', organizationId: await makeOrg('leak') });

    const db = getDb();
    const [row] = await db.select().from(schema.users).where(eq(schema.users.email, email));
    expect(row).toBeDefined();
    expect(JSON.stringify(row)).not.toContain(PASSWORD);
    expect(row?.passwordHash.startsWith('$argon2id$')).toBe(true);
  });
});
