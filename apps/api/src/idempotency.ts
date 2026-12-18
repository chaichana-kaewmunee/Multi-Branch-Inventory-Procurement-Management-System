import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { getDb, schema, type Tx } from '@stockflow/database';

export const IDEMPOTENCY_RETENTION_DAYS = 30;

export interface IdempotencyContext {
  key: string;
  endpoint: string;
  requestHash: string;
  actorId?: string;
}

export class IdempotencyError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export class IdempotencyRaceError extends Error {}

export function readIdempotencyKey(request: Request): { key?: string } | { error: true } {
  const key = request.headers.get('idempotency-key')?.trim();
  if (!key) return {};
  if (key.length > 200) return { error: true };
  return { key };
}

export function createIdempotencyContext(
  key: string | undefined,
  endpoint: string,
  payload: unknown = null,
  actorId?: string,
): IdempotencyContext | undefined {
  if (!key) return undefined;
  const requestHash = createHash('sha256')
    .update(stableJson({ endpoint, payload }))
    .digest('hex');
  return actorId ? { key, endpoint, requestHash, actorId } : { key, endpoint, requestHash };
}

export function idempotencyContextFromRequest(
  request: Request,
  payload: unknown = null,
  actorId?: string,
): { context?: IdempotencyContext } | { error: true } {
  const parsed = readIdempotencyKey(request);
  if ('error' in parsed) return { error: true };
  const endpoint = `${request.method.toUpperCase()} ${new URL(request.url).pathname}`;
  return { context: createIdempotencyContext(parsed.key, endpoint, payload, actorId) };
}

export async function getIdempotencyReplay<T>(
  tx: Tx,
  organizationId: string,
  context: IdempotencyContext | undefined,
  parse: (body: string) => T | null,
): Promise<T | undefined> {
  if (!context) return undefined;

  const [record] = await tx
    .select()
    .from(schema.idempotencyKeys)
    .where(and(
      eq(schema.idempotencyKeys.organizationId, organizationId),
      eq(schema.idempotencyKeys.requestKey, context.key),
    ))
    .for('update');
  if (!record) return undefined;
  if (record.expiresAt.getTime() <= Date.now()) {
    await tx
      .delete(schema.idempotencyKeys)
      .where(eq(schema.idempotencyKeys.id, record.id));
    return undefined;
  }
  if (
    record.endpoint !== context.endpoint ||
    record.requestHash !== context.requestHash ||
    (record.actorId !== null && context.actorId !== undefined && record.actorId !== context.actorId)
  ) {
    throw new IdempotencyError(409, 'IDEMPOTENCY_KEY_REUSED', 'Idempotency-Key has already been used for another request');
  }
  if (record.responseCode !== 200 || !record.responseBody) {
    throw new IdempotencyError(500, 'INVALID_IDEMPOTENCY_RESPONSE', 'Stored idempotency response is invalid');
  }
  const value = parse(record.responseBody);
  if (value === null) {
    throw new IdempotencyError(500, 'INVALID_IDEMPOTENCY_RESPONSE', 'Stored idempotency response is invalid');
  }
  return value;
}

export async function pruneExpiredIdempotencyKeys(batchSize = 1000): Promise<number> {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 10_000) {
    throw new RangeError('batchSize must be an integer between 1 and 10000');
  }

  const db = getDb();
  return db.transaction(async (tx) => {
    const expired = await tx
      .select({ id: schema.idempotencyKeys.id })
      .from(schema.idempotencyKeys)
      .where(sql`${schema.idempotencyKeys.expiresAt} <= now()`)
      .orderBy(asc(schema.idempotencyKeys.expiresAt))
      .limit(batchSize)
      .for('update', { skipLocked: true });
    if (expired.length === 0) return 0;

    const deleted = await tx
      .delete(schema.idempotencyKeys)
      .where(inArray(schema.idempotencyKeys.id, expired.map((record) => record.id)))
      .returning({ id: schema.idempotencyKeys.id });
    return deleted.length;
  });
}

export async function saveIdempotencyResponse<T>(
  tx: Tx,
  organizationId: string,
  context: IdempotencyContext | undefined,
  value: T,
): Promise<void> {
  if (!context) return;
  const [inserted] = await tx
    .insert(schema.idempotencyKeys)
    .values({
      organizationId,
      actorId: context.actorId ?? null,
      requestKey: context.key,
      endpoint: context.endpoint,
      requestHash: context.requestHash,
      responseCode: 200,
      responseBody: JSON.stringify(value),
    })
    .onConflictDoNothing({
      target: [schema.idempotencyKeys.organizationId, schema.idempotencyKeys.requestKey],
    })
    .returning({ id: schema.idempotencyKeys.id });
  if (!inserted) throw new IdempotencyRaceError();
}

export async function resolveIdempotencyRace<T>(
  organizationId: string,
  context: IdempotencyContext,
  parse: (body: string) => T | null,
): Promise<T> {
  const value = await getDb().transaction((tx) =>
    getIdempotencyReplay(tx, organizationId, context, parse),
  );
  if (value === undefined) {
    throw new IdempotencyError(500, 'IDEMPOTENCY_RACE_UNRESOLVED', 'Could not resolve the Idempotency-Key result');
  }
  return value;
}

export function parseCachedRow<T extends { id: string; organizationId: string; status: string }>(
  body: string,
  organizationId: string,
  dateFields: readonly string[] = [],
): T | null {
  try {
    const value: unknown = reviveDateFields(JSON.parse(body), new Set(dateFields));
    if (
      typeof value !== 'object'
      || value === null
      || Array.isArray(value)
      || !('id' in value)
      || typeof value.id !== 'string'
      || !('organizationId' in value)
      || value.organizationId !== organizationId
      || !('status' in value)
      || typeof value.status !== 'string'
    ) {
      return null;
    }
    return value as T;
  } catch {
    return null;
  }
}

export function parseCachedObject<T>(
  body: string,
  isExpected: (value: unknown) => value is T,
  dateFields: readonly string[] = [],
): T | null {
  try {
    const value: unknown = reviveDateFields(JSON.parse(body), new Set(dateFields));
    return isExpected(value) ? value : null;
  } catch {
    return null;
  }
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function reviveDateFields(value: unknown, dateFields: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) return value.map((item) => reviveDateFields(item, dateFields));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      dateFields.has(key) && typeof item === 'string'
        ? parseCachedDate(item)
        : reviveDateFields(item, dateFields),
    ]),
  );
}

function parseCachedDate(value: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Cached date field is invalid');
  return date;
}
