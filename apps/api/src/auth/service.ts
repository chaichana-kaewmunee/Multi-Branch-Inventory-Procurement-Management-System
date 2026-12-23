/**
 * Identity service: register, login (with lockout), session resolution,
 * logout and session revocation. Route handlers stay thin and call these.
 * Errors are domain-level and never reveal whether an email exists (I4).
 */
import { and, desc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { getDb, schema, type Tx } from '@stockflow/database';
import { hashPassword, verifyPassword, generateToken, hashToken } from './crypto.js';
import { SESSION_ABSOLUTE_MS } from './constants.js';
import { createRateLimiter } from './rate-limit.js';
import { env } from '../env.js';
import { AuditService } from '../inventory/audit.js';
import { sendAccountApprovedEmail } from '../notifications/email.js';

export { SESSION_ABSOLUTE_MS } from './constants.js';

function sessionSecret(): string {
  return env.sessionSecret;
}

export const SESSION_IDLE_MS = 2 * 60 * 60 * 1000;
export const LOCKOUT_THRESHOLD = 5;
export const GLOBAL_LOCKOUT_THRESHOLD = 25;
export const LOCKOUT_MS = 15 * 60 * 1000;

export class AuthError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: 'VALIDATION_ERROR' | 'UNAUTHORIZED' | 'FORBIDDEN' | 'CONFLICT' | 'RATE_LIMITED' | 'NOT_FOUND',
    message: string,
  ) {
    super(message);
  }
}

export type SessionContext = {
  sessionId: string;
  userId: string;
  email: string;
  displayName: string;
  csrfToken: string;
  activeOrganizationId: string | null;
};

export type IssuedSession = {
  token: string;
  csrfToken: string;
  sessionId: string;
  expiresAt: Date;
};

const INVALID_CREDENTIALS = 'Invalid email or password';

// Persistent PostgreSQL-backed per-(email, trustedClientIp) lockout (auth_login_attempts, 0019)
// supplemented by an in-memory reset watermark for synchronous test reset callers.
const accountIpLockout = createRateLimiter(LOCKOUT_THRESHOLD, LOCKOUT_MS);
const ipLockoutClearedAt = new Map<string, number>();

export function resetAccountIpLockout(email: string, clientIp: string): void {
  const normalizedEmail = email.trim().toLowerCase();
  const key = `${normalizedEmail}:${clientIp}`;
  accountIpLockout.reset(key);
  ipLockoutClearedAt.set(key, Date.now());
  try {
    const db = getDb();
    void db
      .delete(schema.authLoginAttempts)
      .where(
        and(
          eq(schema.authLoginAttempts.email, normalizedEmail),
          eq(schema.authLoginAttempts.clientIp, clientIp),
        ),
      )
      .catch(() => {});
  } catch {
    // Ignore when called before DATABASE_URL / DB bootstrap in unit-only contexts.
  }
}

export async function registerUser(input: {
  email: string;
  password: string;
  displayName: string;
  organizationId?: string;
  organizationSlug?: string;
}): Promise<{ userId: string | null }> {
  const pw = input.password;
  if (
    pw.length < 12 ||
    !/[A-Z]/.test(pw) ||
    !/[a-z]/.test(pw) ||
    !/[0-9]/.test(pw) ||
    !/[^A-Za-z0-9]/.test(pw)
  ) {
    throw new AuthError(
      422,
      'VALIDATION_ERROR',
      'Password must be at least 12 characters and include uppercase, lowercase, number, and special character',
    );
  }
  if (!input.organizationId && !input.organizationSlug) {
    throw new AuthError(422, 'VALIDATION_ERROR', 'Organization is required for registration');
  }

  const db = getDb();
  const email = input.email.trim().toLowerCase();
  const passwordHash = await hashPassword(input.password);

  // Resolve target organization (must be active) so pending accounts are strictly tenant-bound (F1/F2)
  const [targetOrg] = await db
    .select({ id: schema.organizations.id })
    .from(schema.organizations)
    .where(
      and(
        input.organizationId
          ? eq(schema.organizations.id, input.organizationId)
          : eq(schema.organizations.slug, input.organizationSlug!.trim().toLowerCase()),
        eq(schema.organizations.status, 'active'),
      ),
    )
    .limit(1);

  if (!targetOrg) {
    // Uniform response: do not reveal whether the organization or email exists (F18)
    return { userId: null };
  }

  const existing = await db.query.users.findFirst({ where: eq(schema.users.email, email) });
  if (existing) {
    // Uniform response: do not reveal that the email is taken (I4 / F18).
    return { userId: null };
  }

  try {
    const [user] = await db
      .insert(schema.users)
      .values({
        email,
        passwordHash,
        displayName: input.displayName.trim(),
        status: 'pending',
        pendingOrganizationId: targetOrg.id,
      })
      .returning({ id: schema.users.id, status: schema.users.status });
    if (!user) throw new Error('insert returned no user');
    return { userId: user.id };
  } catch (err) {
    // Handle concurrent duplicate registration race uniformly without 500 or email enumeration (SF-03)
    if (isUniqueViolation(err)) {
      return { userId: null };
    }
    throw err;
  }
}

function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === '23505') return true;
  }
  return false;
}

/** Verifies credentials, enforces the lockout window and creates a session. */
export async function login(input: {
  email: string;
  password: string;
  clientIp?: string;
}): Promise<IssuedSession> {
  const db = getDb();
  const email = input.email.trim().toLowerCase();
  const ipKey = input.clientIp ? `${email}:${input.clientIp}` : null;
  const user = await db.query.users.findFirst({ where: eq(schema.users.email, email) });
  const now = new Date();

  const dbLocked = Boolean(user?.lockedUntil && user.lockedUntil > now);
  let ipLocked = false;
  if (input.clientIp && ipKey) {
    const [attempt] = await db
      .select({
        lockedUntil: schema.authLoginAttempts.lockedUntil,
        windowStartedAt: schema.authLoginAttempts.windowStartedAt,
      })
      .from(schema.authLoginAttempts)
      .where(
        and(
          eq(schema.authLoginAttempts.email, email),
          eq(schema.authLoginAttempts.clientIp, input.clientIp),
        ),
      )
      .limit(1);
    const clearedAt = ipLockoutClearedAt.get(ipKey) ?? 0;
    ipLocked = Boolean(
      attempt?.lockedUntil &&
        attempt.lockedUntil > now &&
        attempt.windowStartedAt.getTime() >= clearedAt,
    );
  }
  if (dbLocked || ipLocked) {
    // Run dummy Argon2id verification and return generic 401 to prevent email enumeration (F19/F20)
    await verifyPassword(input.password, await getDummyHash()).catch(() => false);
    throw new AuthError(401, 'UNAUTHORIZED', INVALID_CREDENTIALS);
  }

  // Always run a password verification so timing does not reveal account existence (I4).
  const ok = user
    ? await verifyPassword(input.password, user.passwordHash)
    : await verifyPassword(input.password, await getDummyHash()).then(() => false);

  if (!user || !ok) {
    if (user) {
      // Scope per-account lockout to (email, clientIp) in PostgreSQL auth_login_attempts when clientIp is known
      // so lockouts survive restarts, share across replicas, and clear transactionally on unlock (SF-02/SF-09).
      let wasLocked = false;
      if (input.clientIp && ipKey) {
        const clearedAt = ipLockoutClearedAt.get(ipKey) ?? 0;
        const windowCutoff = new Date(Math.max(now.getTime() - LOCKOUT_MS, clearedAt));
        const lockExpiry = new Date(now.getTime() + LOCKOUT_MS);
        const [attempt] = await db
          .insert(schema.authLoginAttempts)
          .values({
            email,
            clientIp: input.clientIp,
            failedCount: 1,
            windowStartedAt: now,
            lockedUntil: null,
          })
          .onConflictDoUpdate({
            target: [schema.authLoginAttempts.email, schema.authLoginAttempts.clientIp],
            set: {
              failedCount: sql`CASE
                WHEN ${schema.authLoginAttempts.windowStartedAt} < ${windowCutoff.toISOString()}::timestamptz
                  AND (${schema.authLoginAttempts.lockedUntil} IS NULL OR ${schema.authLoginAttempts.lockedUntil} <= ${now.toISOString()}::timestamptz)
                THEN 1
                ELSE ${schema.authLoginAttempts.failedCount} + 1
              END`,
              windowStartedAt: sql`CASE
                WHEN ${schema.authLoginAttempts.windowStartedAt} < ${windowCutoff.toISOString()}::timestamptz
                  AND (${schema.authLoginAttempts.lockedUntil} IS NULL OR ${schema.authLoginAttempts.lockedUntil} <= ${now.toISOString()}::timestamptz)
                THEN ${now.toISOString()}::timestamptz
                ELSE ${schema.authLoginAttempts.windowStartedAt}
              END`,
              lockedUntil: sql`CASE
                WHEN ${schema.authLoginAttempts.windowStartedAt} < ${windowCutoff.toISOString()}::timestamptz
                  AND (${schema.authLoginAttempts.lockedUntil} IS NULL OR ${schema.authLoginAttempts.lockedUntil} <= ${now.toISOString()}::timestamptz)
                THEN NULL
                WHEN ${schema.authLoginAttempts.failedCount} + 1 >= ${LOCKOUT_THRESHOLD}
                THEN ${lockExpiry.toISOString()}::timestamptz
                ELSE ${schema.authLoginAttempts.lockedUntil}
              END`,
            },
          })
          .returning({ lockedUntil: schema.authLoginAttempts.lockedUntil });
        const [globalUpdated] = await db
          .update(schema.users)
          .set({
            failedLoginCount: sql`CASE WHEN ${schema.users.failedLoginCount} + 1 >= ${GLOBAL_LOCKOUT_THRESHOLD} THEN 0 ELSE ${schema.users.failedLoginCount} + 1 END`,
            lockedUntil: sql`CASE WHEN ${schema.users.failedLoginCount} + 1 >= ${GLOBAL_LOCKOUT_THRESHOLD} THEN NOW() + (${LOCKOUT_MS} * INTERVAL '1 millisecond') ELSE ${schema.users.lockedUntil} END`,
          })
          .where(eq(schema.users.id, user.id))
          .returning({ lockedUntil: schema.users.lockedUntil });
        wasLocked = Boolean(
          (attempt?.lockedUntil && attempt.lockedUntil > now) ||
            (globalUpdated?.lockedUntil && globalUpdated.lockedUntil > now),
        );
      } else {
        const [updated] = await db
          .update(schema.users)
          .set({
            failedLoginCount: sql`CASE WHEN ${schema.users.failedLoginCount} + 1 >= ${LOCKOUT_THRESHOLD} THEN 0 ELSE ${schema.users.failedLoginCount} + 1 END`,
            lockedUntil: sql`CASE WHEN ${schema.users.failedLoginCount} + 1 >= ${LOCKOUT_THRESHOLD} THEN NOW() + (${LOCKOUT_MS} * INTERVAL '1 millisecond') ELSE ${schema.users.lockedUntil} END`,
          })
          .where(eq(schema.users.id, user.id))
          .returning({ lockedUntil: schema.users.lockedUntil });
        wasLocked = Boolean(updated?.lockedUntil && updated.lockedUntil > now);
      }
      await new AuditService().log({
        organizationId: null,
        userId: user.id,
        action: wasLocked ? 'auth.account_locked' : 'auth.login_failed',
        entityType: 'user',
        entityId: user.id,
        metadata: { email },
      });
    }
    throw new AuthError(401, 'UNAUTHORIZED', INVALID_CREDENTIALS);
  }

  if (input.clientIp && ipKey) {
    // Reject if a concurrent burst locked this (email, clientIp) pair while Argon2id was running
    const [concurrentLock] = await db
      .select({
        lockedUntil: schema.authLoginAttempts.lockedUntil,
        windowStartedAt: schema.authLoginAttempts.windowStartedAt,
      })
      .from(schema.authLoginAttempts)
      .where(
        and(
          eq(schema.authLoginAttempts.email, email),
          eq(schema.authLoginAttempts.clientIp, input.clientIp),
          gt(schema.authLoginAttempts.lockedUntil, now),
        ),
      )
      .limit(1);
    const clearedAt = ipLockoutClearedAt.get(ipKey) ?? 0;
    if (concurrentLock && concurrentLock.windowStartedAt.getTime() >= clearedAt) {
      throw new AuthError(401, 'UNAUTHORIZED', INVALID_CREDENTIALS);
    }
    await db
      .delete(schema.authLoginAttempts)
      .where(
        and(
          eq(schema.authLoginAttempts.email, email),
          eq(schema.authLoginAttempts.clientIp, input.clientIp),
        ),
      );
    accountIpLockout.reset(ipKey);
  }

  if (user.status === 'pending') {
    throw new AuthError(403, 'FORBIDDEN', 'บัญชีของคุณอยู่ระหว่างรออนุมัติจากผู้ดูแลระบบ');
  }
  if (user.status === 'rejected') {
    throw new AuthError(403, 'FORBIDDEN', 'บัญชีของคุณถูกปฏิเสธการใช้งาน');
  }

  // Atomic conditional reset: if a concurrent burst locked the account in DB while
  // Argon2id was running, abort without issuing a session (F21).
  const [unlocked] = await db
    .update(schema.users)
    .set({ failedLoginCount: 0, lockedUntil: null })
    .where(
      and(
        eq(schema.users.id, user.id),
        or(isNull(schema.users.lockedUntil), lte(schema.users.lockedUntil, now)),
      ),
    )
    .returning({ id: schema.users.id });
  if (!unlocked) {
    throw new AuthError(401, 'UNAUTHORIZED', INVALID_CREDENTIALS);
  }

  // Session and audit row commit together (BR-026). No org is selected at login yet.
  return db.transaction(async (tx) => {
    const issued = await createSession(user.id, tx);
    await new AuditService().log(
      {
        organizationId: null,
        userId: user.id,
        action: 'auth.login',
        entityType: 'session',
        entityId: issued.sessionId,
      },
      tx,
    );
    return issued;
  });
}

export async function createSession(userId: string, tx?: Tx): Promise<IssuedSession> {
  const db = tx ?? getDb();
  const token = generateToken();
  const csrfToken = generateToken();
  const expiresAt = new Date(Date.now() + SESSION_ABSOLUTE_MS);

  const [row] = await db
    .insert(schema.sessions)
    .values({
      userId,
      tokenHash: hashToken(token, sessionSecret()),
      csrfToken,
      expiresAt,
    })
    .returning({ id: schema.sessions.id });
  if (!row) throw new Error('insert returned no session');
  return { token, csrfToken, sessionId: row.id, expiresAt };
}

/** Looks up a live session: not revoked, not past absolute or idle expiry. */
export async function resolveSession(token: string): Promise<SessionContext | null> {
  const db = getDb();
  const now = new Date();
  const idleCutoff = new Date(now.getTime() - SESSION_IDLE_MS);

  const rows = await db
    .select({
      sessionId: schema.sessions.id,
      userId: schema.users.id,
      email: schema.users.email,
      displayName: schema.users.displayName,
      csrfToken: schema.sessions.csrfToken,
      activeOrganizationId: schema.sessions.activeOrganizationId,
    })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(
      and(
        eq(schema.sessions.tokenHash, hashToken(token, sessionSecret())),
        eq(schema.users.status, 'active'),
        isNull(schema.sessions.revokedAt),
        gt(schema.sessions.expiresAt, now),
        gt(schema.sessions.lastSeenAt, idleCutoff),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  await db
    .update(schema.sessions)
    .set({ lastSeenAt: now })
    .where(eq(schema.sessions.id, row.sessionId));

  return row;
}

/**
 * Revokes one session and writes an audit row in the same transaction. The row takes
 * the session's active organization (null when none was selected). Writes nothing
 * when no live session matched, so a repeated or foreign revoke leaves no audit row.
 */
export async function revokeSession(
  sessionId: string,
  userId: string,
  action: 'auth.logout' | 'auth.session.revoke' = 'auth.session.revoke',
): Promise<boolean> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.sessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(schema.sessions.id, sessionId),
          eq(schema.sessions.userId, userId),
          isNull(schema.sessions.revokedAt),
        ),
      )
      .returning({ id: schema.sessions.id, activeOrganizationId: schema.sessions.activeOrganizationId });
    if (!row) return false;

    await new AuditService().log(
      {
        organizationId: row.activeOrganizationId,
        userId,
        action,
        entityType: 'session',
        entityId: row.id,
      },
      tx,
    );
    return true;
  });
}

export async function listSessions(userId: string) {
  const db = getDb();
  return db
    .select({
      id: schema.sessions.id,
      createdAt: schema.sessions.createdAt,
      lastSeenAt: schema.sessions.lastSeenAt,
      expiresAt: schema.sessions.expiresAt,
      revokedAt: schema.sessions.revokedAt,
    })
    .from(schema.sessions)
    .where(and(eq(schema.sessions.userId, userId), isNull(schema.sessions.revokedAt)))
    .orderBy(schema.sessions.createdAt);
}

export async function listUsers(
  organizationId: string,
  statusFilter?: 'pending' | 'active' | 'rejected',
  scope?: { isOrgWide: boolean; branchIds: ReadonlySet<string> },
) {
  const db = getDb();
  const baseSelect = {
    id: schema.users.id,
    email: schema.users.email,
    displayName: schema.users.displayName,
    status: schema.users.status,
    approvedBy: schema.users.approvedBy,
    approvedAt: schema.users.approvedAt,
    createdAt: schema.users.createdAt,
  };

  if (scope && !scope.isOrgWide && scope.branchIds.size === 0) {
    return [];
  }

  if (statusFilter === 'pending') {
    return db
      .select(baseSelect)
      .from(schema.users)
      .where(
        and(
          eq(schema.users.status, 'pending'),
          eq(schema.users.pendingOrganizationId, organizationId),
        ),
      )
      .orderBy(desc(schema.users.createdAt));
  }

  // Scope non-pending users strictly to the caller's organization and (when non-org-wide) branch scope (SF-01)
  const orgMembers =
    scope && !scope.isOrgWide
      ? await db
          .selectDistinct({ userId: schema.memberships.userId })
          .from(schema.memberships)
          .innerJoin(
            schema.userBranchAccess,
            eq(schema.userBranchAccess.membershipId, schema.memberships.id),
          )
          .where(
            and(
              eq(schema.memberships.organizationId, organizationId),
              inArray(schema.userBranchAccess.branchId, Array.from(scope.branchIds)),
            ),
          )
      : await db
          .select({ userId: schema.memberships.userId })
          .from(schema.memberships)
          .where(eq(schema.memberships.organizationId, organizationId));
  const orgUserIds = orgMembers.map((m) => m.userId);

  if (statusFilter) {
    if (orgUserIds.length === 0) return [];
    return db
      .select(baseSelect)
      .from(schema.users)
      .where(and(eq(schema.users.status, statusFilter), inArray(schema.users.id, orgUserIds)))
      .orderBy(desc(schema.users.createdAt));
  }

  const pendingForOrg = and(
    eq(schema.users.status, 'pending'),
    eq(schema.users.pendingOrganizationId, organizationId),
  );
  const scopeCondition =
    orgUserIds.length > 0
      ? or(pendingForOrg, inArray(schema.users.id, orgUserIds))
      : pendingForOrg;

  return db
    .select(baseSelect)
    .from(schema.users)
    .where(scopeCondition)
    .orderBy(desc(schema.users.createdAt));
}

export async function approveUser(input: {
  targetUserId: string;
  adminUserId: string;
  organizationId: string;
  branchIds?: string[];
}) {
  const db = getDb();
  const result = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({
        id: schema.users.id,
        email: schema.users.email,
        displayName: schema.users.displayName,
        status: schema.users.status,
        pendingOrganizationId: schema.users.pendingOrganizationId,
      })
      .from(schema.users)
      .where(
        and(
          eq(schema.users.id, input.targetUserId),
          eq(schema.users.pendingOrganizationId, input.organizationId),
        ),
      );

    if (!existing) {
      throw new AuthError(404, 'NOT_FOUND', 'User not found');
    }
    if (existing.status !== 'pending') {
      throw new AuthError(409, 'CONFLICT', 'Only pending users can be approved');
    }

    const now = new Date();
    const [updated] = await tx
      .update(schema.users)
      .set({ status: 'active', pendingOrganizationId: null, approvedBy: input.adminUserId, approvedAt: now })
      .where(
        and(
          eq(schema.users.id, input.targetUserId),
          eq(schema.users.status, 'pending'),
          eq(schema.users.pendingOrganizationId, input.organizationId),
        ),
      )
      .returning({
        id: schema.users.id,
        email: schema.users.email,
        displayName: schema.users.displayName,
        status: schema.users.status,
        approvedAt: schema.users.approvedAt,
      });
    if (!updated) {
      throw new AuthError(409, 'CONFLICT', 'Only pending users can be approved');
    }

    // Ensure the approved user has a membership in the approving admin's organization with default 'staff' role
    const [existingMembership] = await tx
      .select({ id: schema.memberships.id })
      .from(schema.memberships)
      .where(
        and(
          eq(schema.memberships.organizationId, input.organizationId),
          eq(schema.memberships.userId, input.targetUserId),
        ),
      );

    let membershipId = existingMembership?.id;
    if (!membershipId) {
      const [membership] = await tx
        .insert(schema.memberships)
        .values({
          organizationId: input.organizationId,
          userId: input.targetUserId,
          status: 'active',
          isDefault: true,
        })
        .returning({ id: schema.memberships.id });
      membershipId = membership?.id;

      const [staffRole] = await tx
        .select({ id: schema.roles.id })
        .from(schema.roles)
        .where(and(isNull(schema.roles.organizationId), eq(schema.roles.name, 'staff')));

      if (membershipId && staffRole) {
        await tx
          .insert(schema.membershipRoles)
          .values({ membershipId, roleId: staffRole.id })
          .onConflictDoNothing();
      }
    }

    // Assign explicit branch scope on approval (F5) with internal tenant ownership check (SF-06)
    if (membershipId && input.branchIds && input.branchIds.length > 0) {
      const uniqueBranches = [...new Set(input.branchIds)];
      const validBranches = await tx
        .select({ id: schema.branches.id })
        .from(schema.branches)
        .where(
          and(
            eq(schema.branches.organizationId, input.organizationId),
            inArray(schema.branches.id, uniqueBranches),
          ),
        );
      if (validBranches.length !== uniqueBranches.length) {
        throw new AuthError(400, 'VALIDATION_ERROR', 'One or more branch IDs do not belong to this organization');
      }
      await tx
        .insert(schema.userBranchAccess)
        .values(uniqueBranches.map((branchId) => ({ membershipId, branchId })))
        .onConflictDoNothing();
    }

    await new AuditService().log(
      {
        organizationId: input.organizationId,
        userId: input.adminUserId,
        action: 'user.approved',
        entityType: 'user',
        entityId: input.targetUserId,
        metadata: { status: 'active', email: existing.email },
      },
      tx,
    );

    return updated!;
  });

  // Send approval notification email (non-blocking if provider fails, but logged)
  let emailSent = false;
  try {
    const mail = await sendAccountApprovedEmail({
      to: result.email,
      displayName: result.displayName,
    });
    emailSent = mail.delivered;
  } catch (err) {
    console.error('[email] failed to send approval email:', err);
  }

  return { ...result, emailSent };
}

export async function rejectUser(input: {
  targetUserId: string;
  adminUserId: string;
  organizationId: string;
}) {
  const db = getDb();
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({
        id: schema.users.id,
        email: schema.users.email,
        status: schema.users.status,
        pendingOrganizationId: schema.users.pendingOrganizationId,
      })
      .from(schema.users)
      .where(
        and(
          eq(schema.users.id, input.targetUserId),
          eq(schema.users.pendingOrganizationId, input.organizationId),
        ),
      );

    if (!existing) {
      throw new AuthError(404, 'NOT_FOUND', 'User not found');
    }
    if (existing.status !== 'pending') {
      throw new AuthError(409, 'CONFLICT', 'Only pending users can be rejected');
    }

    const [updated] = await tx
      .update(schema.users)
      .set({ status: 'rejected', pendingOrganizationId: null })
      .where(
        and(
          eq(schema.users.id, input.targetUserId),
          eq(schema.users.status, 'pending'),
          eq(schema.users.pendingOrganizationId, input.organizationId),
        ),
      )
      .returning({
        id: schema.users.id,
        email: schema.users.email,
        displayName: schema.users.displayName,
        status: schema.users.status,
      });
    if (!updated) {
      throw new AuthError(409, 'CONFLICT', 'Only pending users can be rejected');
    }

    await new AuditService().log(
      {
        organizationId: input.organizationId,
        userId: input.adminUserId,
        action: 'user.rejected',
        entityType: 'user',
        entityId: input.targetUserId,
        metadata: { status: 'rejected', email: existing.email },
      },
      tx,
    );

    return updated!;
  });
}

/** Clears a DB-level login lockout for a member belonging to the admin's organization (F6). */
export async function unlockUser(input: {
  targetUserId: string;
  adminUserId: string;
  organizationId: string;
}) {
  const db = getDb();
  return db.transaction(async (tx) => {
    const [member] = await tx
      .select({ userId: schema.memberships.userId })
      .from(schema.memberships)
      .where(
        and(
          eq(schema.memberships.organizationId, input.organizationId),
          eq(schema.memberships.userId, input.targetUserId),
          eq(schema.memberships.status, 'active'),
        ),
      )
      .limit(1);
    if (!member) {
      throw new AuthError(404, 'NOT_FOUND', 'User not found');
    }

    const [updated] = await tx
      .update(schema.users)
      .set({ failedLoginCount: 0, lockedUntil: null })
      .where(eq(schema.users.id, input.targetUserId))
      .returning({ id: schema.users.id, email: schema.users.email });
    if (!updated) {
      throw new AuthError(404, 'NOT_FOUND', 'User not found');
    }

    const normalizedEmail = updated.email.trim().toLowerCase();
    await tx
      .delete(schema.authLoginAttempts)
      .where(eq(schema.authLoginAttempts.email, normalizedEmail));

    await new AuditService().log(
      {
        organizationId: input.organizationId,
        userId: input.adminUserId,
        action: 'user.unlocked',
        entityType: 'user',
        entityId: input.targetUserId,
        metadata: { email: updated.email },
      },
      tx,
    );
    return updated;
  }).then((updated) => {
    accountIpLockout.resetPrefix(`${updated.email.trim().toLowerCase()}:`);
    return updated;
  });
}

/** A real Argon2id hash of a random value, computed once, to equalize login timing. */
let dummyHash: Promise<string> | undefined;
function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword(generateToken());
  return dummyHash;
}
