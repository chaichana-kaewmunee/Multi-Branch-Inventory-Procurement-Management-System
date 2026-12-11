/**
 * Identity service: register, login (with lockout), session resolution,
 * logout and session revocation. Route handlers stay thin and call these.
 * Errors are domain-level and never reveal whether an email exists (I4).
 */
import { and, eq, gt, isNull } from 'drizzle-orm';
import { getDb, schema } from '@stockflow/database';
import { hashPassword, verifyPassword, generateToken, hashToken } from './crypto.js';
import { env } from '../env.js';

function sessionSecret(): string {
  return env.sessionSecret;
}

export const SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000;
export const SESSION_IDLE_MS = 2 * 60 * 60 * 1000;
export const LOCKOUT_THRESHOLD = 5;
export const LOCKOUT_MS = 15 * 60 * 1000;

export class AuthError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: 'VALIDATION_ERROR' | 'UNAUTHORIZED' | 'CONFLICT' | 'RATE_LIMITED',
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
    .values({ email, passwordHash, displayName: input.displayName.trim() })
    .returning({ id: schema.users.id });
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
      const failures = user.failedLoginCount + 1;
      const lockedUntil = failures >= LOCKOUT_THRESHOLD ? new Date(now.getTime() + LOCKOUT_MS) : null;
      await db
        .update(schema.users)
        .set({
          failedLoginCount: lockedUntil ? 0 : failures,
          lockedUntil,
        })
        .where(eq(schema.users.id, user.id));
    }
    throw new AuthError(401, 'UNAUTHORIZED', INVALID_CREDENTIALS);
  }

  await db
    .update(schema.users)
    .set({ failedLoginCount: 0, lockedUntil: null })
    .where(eq(schema.users.id, user.id));

  return createSession(user.id);
}

export async function createSession(userId: string): Promise<IssuedSession> {
  const db = getDb();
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
    })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(
      and(
        eq(schema.sessions.tokenHash, hashToken(token, sessionSecret())),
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

export async function revokeSession(sessionId: string, userId: string): Promise<boolean> {
  const db = getDb();
  const result = await db
    .update(schema.sessions)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(schema.sessions.id, sessionId),
        eq(schema.sessions.userId, userId),
        isNull(schema.sessions.revokedAt),
      ),
    )
    .returning({ id: schema.sessions.id });
  return result.length > 0;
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

/** A real Argon2id hash of a random value, computed once, to equalize login timing. */
let dummyHash: Promise<string> | undefined;
function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword(generateToken());
  return dummyHash;
}
