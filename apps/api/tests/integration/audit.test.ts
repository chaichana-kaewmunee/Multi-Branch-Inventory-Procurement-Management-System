/**
 * Audit log (FR-1201, FR-1202): the service writes an entry, it rolls back with its
 * transaction, and the API role may only INSERT/SELECT audit_logs (no UPDATE/DELETE).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { closeDb, getDb, schema } from '@stockflow/database';
import { AuditService } from '../../src/inventory/audit.js';

const db = getDb();
const audit = new AuditService();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const actor = '00000000-0000-4000-8000-000000000001';

let org: string;

beforeAll(async () => {
  const [o] = await db
    .insert(schema.organizations)
    .values({ name: `Audit Org ${run}`, slug: `audit-${run}` })
    .returning({ id: schema.organizations.id });
  org = o!.id;
});

afterAll(async () => {
  await closeDb();
});

/** Drizzle wraps driver errors; the Postgres message is in the cause chain. */
function causeChainHas(err: unknown, pattern: RegExp): boolean {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    if (e instanceof Error && pattern.test(e.message)) return true;
  }
  return false;
}

describe('audit log', () => {
  it('writes an entry with action, entity and metadata', async () => {
    // A fresh id per run: the DB keeps rows between runs, so a fixed id would accumulate.
    const entityId = randomUUID();
    await audit.log({
      organizationId: org,
      userId: actor,
      action: 'test.create',
      entityType: 'product',
      entityId,
      metadata: { sku: `A-${run}`, qty: 3 },
    });

    const rows = await db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.entityId, entityId));

    expect(rows).toHaveLength(1);
    expect(rows[0]!.organizationId).toBe(org);
    expect(rows[0]!.action).toBe('test.create');
    expect(rows[0]!.entityType).toBe('product');
    expect(rows[0]!.metadata).toEqual({ sku: `A-${run}`, qty: 3 });
  });

  it('rolls back with its transaction: no row when the operation fails', async () => {
    const entityId = randomUUID();
    await expect(
      db.transaction(async (tx) => {
        await audit.log(
          {
            organizationId: org,
            userId: actor,
            action: 'test.rollback',
            entityType: 'product',
            entityId,
          },
          tx,
        );
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    const rows = await db
      .select({ id: schema.auditLogs.id })
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.entityId, entityId));
    expect(rows).toHaveLength(0);
  });

  it('FR-1202: api_user cannot UPDATE or DELETE audit_logs', async () => {
    // Switch the owner session to api_user inside one transaction, then discard it.
    // Each statement runs in a savepoint, because a failure aborts the whole transaction.
    const blocked = /permission denied/;
    const outcomes: unknown[] = [];
    const who = await db
      .transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL ROLE api_user`);
        const rows = await tx.execute(sql`select current_user as u`);
        const currentUser = String((rows as unknown as { u: string }[])[0]?.u ?? '');

        const attempt = (stmt: ReturnType<typeof sql>) =>
          tx.transaction(async (sp) => {
            await sp.execute(stmt);
          }).then(
            () => outcomes.push('allowed'),
            (err: unknown) => outcomes.push(err),
          );

        await attempt(sql`update audit_logs set action = 'tampered' where organization_id = ${org}`);
        await attempt(sql`delete from audit_logs where organization_id = ${org}`);
        return currentUser;
      });

    expect(who).toBe('api_user');
    expect(outcomes).toHaveLength(2);
    for (const outcome of outcomes) {
      expect(outcome).not.toBe('allowed');
      expect(causeChainHas(outcome, blocked)).toBe(true);
    }
  });
});
