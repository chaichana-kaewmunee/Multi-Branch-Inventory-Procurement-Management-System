import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { getDb, schema, type Tx } from '@stockflow/database';

export interface IdempotencyContext {
  key: string;
  endpoint: string;
  requestHash: string;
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
): IdempotencyContext | undefined {
  if (!key) return undefined;
  const requestHash = createHash('sha256')
    .update(stableJson({ endpoint, payload }))
    .digest('hex');
  return { key, endpoint, requestHash };
}

export function idempotencyContextFromRequest(
  request: Request,
  payload: unknown = null,
): { context?: IdempotencyContext } | { error: true } {
  const parsed = readIdempotencyKey(request);
  if ('error' in parsed) return { error: true };
  const endpoint = `${request.method.toUpperCase()} ${new URL(request.url).pathname}`;
  return { context: createIdempotencyContext(parsed.key, endpoint, payload) };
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
  if (record.endpoint !== context.endpoint || record.requestHash !== context.requestHash) {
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
): T | null {
  try {
    const value: unknown = reviveDateFields(JSON.parse(body));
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
): T | null {
  try {
    const value: unknown = reviveDateFields(JSON.parse(body));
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

function reviveDateFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reviveDateFields);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      key.endsWith('At') && typeof item === 'string' ? new Date(item) : reviveDateFields(item),
    ]),
  );
}
