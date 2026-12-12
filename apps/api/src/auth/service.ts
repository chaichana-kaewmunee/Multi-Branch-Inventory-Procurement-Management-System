/**
 * Identity service: register, login (with lockout), session resolution,
 * logout and session revocation. Route handlers stay thin and call these.
 * Errors are domain-level and never reveal whether an email exists (I4).
 */
import { and, desc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import { getDb, schema, type Tx } from '@stockflow/database';
import { hashPassword, verifyPassword, generateToken, hashToken } from './crypto.js';
import { SESSION_ABSOLUTE_MS } from './constants.js';
import { env } from '../env.js';
import { AuditService } from '../inventory/audit.js';
import { sendAccountApprovedEmail } from '../notifications/email.js';

export { SESSION_ABSOLUTE_MS } from './constants.js';

function sessionSecret(): string {
  return env.sessionSecret;
}

export const SESSION_IDLE_MS = 2 * 60 * 60 * 1000;
export const LOCKOUT_THRESHOLD = 5;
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

export async function registerUser(input: {
  email: string;
  password: string;
  displayName: string;
}): Promise<{ userId: string }> {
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
  const db = getDb();
  const email = input.email.trim().toLowerCase();
  const passwordHash = await hashPassword(input.password);

  const existing = await db.query.users.findFirst({ where: eq(schema.users.email, email) });
  if (existing) {
    // Uniform response: do not reveal that the email is taken (I4).
    throw new AuthError(422, 'VALIDATION_ERROR', 'Registration could not be completed');
  }

  const [user] = await db
    .insert(schema.users)
    .values({ email, passwordHash, displayName: input.displayName.trim(), status: 'pending' })
    .returning({ id: schema.users.id, status: schema.users.status });
  if (!user) throw new Error('insert returned no user');
  return { userId: user.id };
}

/** Verifies credentials, enforces the lockout window and creates a session. */
export async function login(input: {
  email: string;
  password: string;
}): Promise<IssuedSession> {
  const db = getDb();
  const email = input.email.trim().toLowerCase();
  const user = await db.query.users.findFirst({ where: eq(schema.users.email, email) });
  const now = new Date();

  if (user?.lockedUntil && user.lockedUntil > now) {
    throw new AuthError(429, 'RATE_LIMITED', 'Account temporarily locked; try again later');
  }

  // Always run a password verification so timing does not reveal account existence (I4).
  const ok = user
    ? await verifyPassword(input.password, user.passwordHash)
    : await verifyPassword(input.password, await getDummyHash()).then(() => false);

  if (!user || !ok) {
    if (user) {
      const [updated] = await db
        .update(schema.users)
        .set({
          failedLoginCount: sql`CASE WHEN ${schema.users.failedLoginCount} + 1 >= ${LOCKOUT_THRESHOLD} THEN 0 ELSE ${schema.users.failedLoginCount} + 1 END`,
          lockedUntil: sql`CASE WHEN ${schema.users.failedLoginCount} + 1 >= ${LOCKOUT_THRESHOLD} THEN NOW() + (${LOCKOUT_MS} * INTERVAL '1 millisecond') ELSE ${schema.users.lockedUntil} END`,
        })
        .where(eq(schema.users.id, user.id))
        .returning({ lockedUntil: schema.users.lockedUntil });
      const wasLocked = Boolean(updated?.lockedUntil && updated.lockedUntil > now);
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

  if (user.status === 'pending') {
    throw new AuthError(403, 'FORBIDDEN', 'บัญชีของคุณอยู่ระหว่างรออนุมัติจากผู้ดูแลระบบ');
  }
  if (user.status === 'rejected') {
    throw new AuthError(403, 'FORBIDDEN', 'บัญชีของคุณถูกปฏิเสธการใช้งาน');
  }

  await db
    .update(schema.users)
    .set({ failedLoginCount: 0, lockedUntil: null })
    .where(eq(schema.users.id, user.id));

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
    .where(eq(schema.sessions.userId, userId))
    .orderBy(schema.sessions.createdAt);
}

export async function listUsers(organizationId: string, statusFilter?: 'pending' | 'active' | 'rejected') {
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

  if (statusFilter === 'pending') {
    return db
      .select(baseSelect)
      .from(schema.users)
      .where(eq(schema.users.status, 'pending'))
      .orderBy(desc(schema.users.createdAt));
  }

  // Scope non-pending users strictly to the caller's organization (prevents cross-tenant enumeration)
  const orgMembers = await db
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

  const scopeCondition =
    orgUserIds.length > 0
      ? or(eq(schema.users.status, 'pending'), inArray(schema.users.id, orgUserIds))
      : eq(schema.users.status, 'pending');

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
}) {
  const db = getDb();
  const result = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({
        id: schema.users.id,
        email: schema.users.email,
        displayName: schema.users.displayName,
        status: schema.users.status,
      })
      .from(schema.users)
      .where(eq(schema.users.id, input.targetUserId));

    if (!existing) {
      throw new AuthError(404, 'NOT_FOUND', 'User not found');
    }
    if (existing.status !== 'pending') {
      throw new AuthError(409, 'CONFLICT', 'Only pending users can be approved');
    }

    const now = new Date();
    const [updated] = await tx
      .update(schema.users)
      .set({ status: 'active', approvedBy: input.adminUserId, approvedAt: now })
      .where(and(eq(schema.users.id, input.targetUserId), eq(schema.users.status, 'pending')))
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

    if (!existingMembership) {
      const [membership] = await tx
        .insert(schema.memberships)
        .values({
          organizationId: input.organizationId,
          userId: input.targetUserId,
          status: 'active',
          isDefault: true,
        })
        .returning({ id: schema.memberships.id });

      const [staffRole] = await tx
        .select({ id: schema.roles.id })
        .from(schema.roles)
        .where(and(isNull(schema.roles.organizationId), eq(schema.roles.name, 'staff')));

      if (membership && staffRole) {
        await tx
          .insert(schema.membershipRoles)
          .values({ membershipId: membership.id, roleId: staffRole.id })
          .onConflictDoNothing();
      }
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
      .select({ id: schema.users.id, email: schema.users.email, status: schema.users.status })
      .from(schema.users)
      .where(eq(schema.users.id, input.targetUserId));

    if (!existing) {
      throw new AuthError(404, 'NOT_FOUND', 'User not found');
    }
    if (existing.status !== 'pending') {
      throw new AuthError(409, 'CONFLICT', 'Only pending users can be rejected');
    }

    const [updated] = await tx
      .update(schema.users)
      .set({ status: 'rejected' })
      .where(and(eq(schema.users.id, input.targetUserId), eq(schema.users.status, 'pending')))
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

/** A real Argon2id hash of a random value, computed once, to equalize login timing. */
let dummyHash: Promise<string> | undefined;
function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword(generateToken());
  return dummyHash;
}
