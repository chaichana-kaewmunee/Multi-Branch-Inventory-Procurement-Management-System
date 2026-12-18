import { closeDb, getDb, schema, seedRbac } from '../../database/src/index.ts';
import { eq } from '../../database/node_modules/drizzle-orm/index.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const email = `e2e-${run}@stockflow.local`;
const password = 'E2ePassword!123';

await seedRbac(db);

const orgSlug = `e2e-org-${run}`;
const [org] = await db
  .insert(schema.organizations)
  .values({ name: `E2E Org ${run}`, slug: orgSlug })
  .returning({ id: schema.organizations.id });

const regRes = await fetch('http://localhost:3000/api/v1/auth/register', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email, password, displayName: 'E2E Owner', organizationSlug: orgSlug }),
});
if (!regRes.ok) {
  throw new Error(`Register failed: ${regRes.status} ${await regRes.text()}`);
}

const [user] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email));
if (!user) throw new Error('Registered user not found');

await db.update(schema.users).set({ status: 'active', pendingOrganizationId: null }).where(eq(schema.users.id, user.id));

const [br] = await db
  .insert(schema.branches)
  .values({ organizationId: org!.id, name: 'Main Branch', code: `E2E${run}` })
  .returning({ id: schema.branches.id });

const [wh] = await db
  .insert(schema.warehouses)
  .values({ organizationId: org!.id, branchId: br!.id, code: `WH${run}`, name: 'Main WH' })
  .returning({ id: schema.warehouses.id });

const [unit] = await db
  .insert(schema.productUnits)
  .values({ organizationId: org!.id, name: `pcs-e2e-${run}`, dimension: 'unit' })
  .returning({ id: schema.productUnits.id });

const [prod] = await db
  .insert(schema.products)
  .values({ organizationId: org!.id, sku: `E2E-SKU-${run}`, name: 'E2E Widget', unitId: unit!.id, unitCost: '100.000' })
  .returning({ id: schema.products.id });

const [ownerRole] = await db.select({ id: schema.roles.id }).from(schema.roles).where(eq(schema.roles.name, 'owner'));
const [membership] = await db
  .insert(schema.memberships)
  .values({ organizationId: org!.id, userId: user.id })
  .returning({ id: schema.memberships.id });

await db.insert(schema.userBranchAccess).values({ membershipId: membership!.id, branchId: br!.id });
await db.insert(schema.membershipRoles).values({ membershipId: membership!.id, roleId: ownerRole!.id });

await db.insert(schema.stockBalances).values({
  organizationId: org!.id,
  warehouseId: wh!.id,
  productId: prod!.id,
  quantity: '5.000',
  unitCost: '100.000000',
});

await db.insert(schema.stockMovements).values({
  organizationId: org!.id,
  warehouseId: wh!.id,
  productId: prod!.id,
  movementType: 'receive',
  quantity: '5.000',
  unitCost: '100.000000',
  referenceType: 'e2e_seed',
  referenceId: crypto.randomUUID(),
  createdBy: user.id,
});

console.log(JSON.stringify({ email, password, orgSlug }));
await closeDb();
