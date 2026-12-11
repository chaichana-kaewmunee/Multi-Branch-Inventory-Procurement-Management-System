/**
 * RBAC integration tests (Gate 2): active organization (SEC-05), branch scope (SEC-06),
 * read-only role (SEC-10) and mid-session role removal (SEC-11).
 * Fixtures are inserted directly, with unique ids per run.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { closeDb, getDb, schema, seedRbac } from '@stockflow/database';
import { authorize } from '../../src/auth/rbac.js';

const db = getDb();
const run = Date.now().toString(36);

let orgA: string;
let orgB: string;
let userId: string;
let membershipA: string;
let branchAllowed: string;
let branchOther: string;
let auditorRoleId: string;
let staffRoleId: string;

async function roleId(name: string): Promise<string> {
  const [row] = await db
    .select({ id: schema.roles.id })
    .from(schema.roles)
    .where(and(eq(schema.roles.name, name)));
  if (!row) throw new Error(`role ${name} not seeded`);
  return row.id;
}

beforeAll(async () => {
  await seedRbac(db);
  auditorRoleId = await roleId('auditor');
  staffRoleId = await roleId('staff');

  const [a] = await db
    .insert(schema.organizations)
    .values({ name: `Org A ${run}`, slug: `org-a-${run}` })
    .returning({ id: schema.organizations.id });
  const [b] = await db
    .insert(schema.organizations)
    .values({ name: `Org B ${run}`, slug: `org-b-${run}` })
    .returning({ id: schema.organizations.id });
  orgA = a!.id;
  orgB = b!.id;

  const [u] = await db
    .insert(schema.users)
    .values({ email: `rbac-${run}@test.local`, passwordHash: 'x', displayName: 'RBAC' })
    .returning({ id: schema.users.id });
  userId = u!.id;

  const [m] = await db
    .insert(schema.memberships)
    .values({ organizationId: orgA, userId })
    .returning({ id: schema.memberships.id });
  membershipA = m!.id;

  const [bA] = await db
    .insert(schema.branches)
    .values({ organizationId: orgA, name: 'Allowed', code: `A${run}` })
    .returning({ id: schema.branches.id });
  const [bO] = await db
    .insert(schema.branches)
    .values({ organizationId: orgA, name: 'Other', code: `O${run}` })
    .returning({ id: schema.branches.id });
  branchAllowed = bA!.id;
  branchOther = bO!.id;

  await db.insert(schema.userBranchAccess).values({ membershipId: membershipA, branchId: branchAllowed });
  await db.insert(schema.membershipRoles).values({ membershipId: membershipA, roleId: auditorRoleId });
});

afterAll(async () => {
  await closeDb();
});

describe('active organization (SEC-05)', () => {
  it('rejects a forged organization the user is not a member of', async () => {
    const res = await authorize({
      userId,
      organizationHeader: orgB,
      permission: 'inventory.read',
    });
    expect(res).toMatchObject({ status: 403 });
  });

  it('rejects a missing or malformed organization header', async () => {
    expect(await authorize({ userId, organizationHeader: null, permission: 'inventory.read' }))
      .toMatchObject({ status: 403 });
    expect(await authorize({ userId, organizationHeader: 'not-a-uuid', permission: 'inventory.read' }))
      .toMatchObject({ status: 400 });
  });
});

describe('read-only role (SEC-10)', () => {
  it('auditor can read but not create', async () => {
    const read = await authorize({ userId, organizationHeader: orgA, permission: 'inventory.read' });
    expect('access' in read).toBe(true);

    const write = await authorize({
      userId,
      organizationHeader: orgA,
      permission: 'inventory.adjust.create',
    });
    expect(write).toMatchObject({ status: 403 });
  });
});

describe('branch scope (SEC-06)', () => {
  it('allows a branch listed in user_branch_access', async () => {
    const res = await authorize({
      userId,
      organizationHeader: orgA,
      permission: 'inventory.read',
      branchId: branchAllowed,
    });
    expect('access' in res).toBe(true);
  });

  it('rejects a branch that is out of scope', async () => {
    const res = await authorize({
      userId,
      organizationHeader: orgA,
      permission: 'inventory.read',
      branchId: branchOther,
    });
    expect(res).toMatchObject({ status: 403 });
  });
});

describe('mid-session role removal (SEC-11)', () => {
  it('denies on the next request after the role is removed', async () => {
    await db.insert(schema.membershipRoles).values({ membershipId: membershipA, roleId: staffRoleId });

    const before = await authorize({
      userId,
      organizationHeader: orgA,
      permission: 'purchase.create',
    });
    expect('access' in before).toBe(true);

    await db
      .delete(schema.membershipRoles)
      .where(and(eq(schema.membershipRoles.membershipId, membershipA), eq(schema.membershipRoles.roleId, staffRoleId)));

    const after = await authorize({
      userId,
      organizationHeader: orgA,
      permission: 'purchase.create',
    });
    expect(after).toMatchObject({ status: 403 });
  });
});
