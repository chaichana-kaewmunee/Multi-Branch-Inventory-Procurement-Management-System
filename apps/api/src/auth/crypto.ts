/**
 * Password hashing (Argon2id) and opaque session token helpers.
 * Session tokens are 256-bit random values; only an HMAC of the token (keyed
 * with SESSION_SECRET) is stored, so a database leak does not yield live tokens.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

/**
 * Argon2id with memory >= 64 MiB (docs/08-SECURITY.md §1).
 * `Algorithm.Argon2id` is an ambient const enum (value 2), which
 * verbatimModuleSyntax rejects, so the numeric value is used directly.
 */
const ARGON2ID = 2 as const;
const ARGON2_OPTIONS = {
  algorithm: ARGON2ID,
  memoryCost: 65_536,
  timeCost: 3,
};

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export function verifyPassword(password: string, hashed: string): Promise<boolean> {
  return verify(hashed, password);
}

/** Random 256-bit token, base64url encoded (safe for cookies). */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string, secret: string): string {
  return createHmac('sha256', secret).update(token).digest('hex');
}
