import { closeDb, getDb, schema, seedRbac } from '../../database/src/index.ts';
import { eq } from '../../database/node_modules/drizzle-orm/index.js';

const db = getDb();
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const password = 'E2ePassword!123';
const passwordHash = await Bun.password.hash(password, { algorithm: 'argon2id', memoryCost: 65536, timeCost: 3 });

await seedRbac(db);

const [org] = await db
  .insert(schema.organizations)
  .values({ name: `MultiRole Org ${run}`, slug: `mr-org-${run}` })
  .returning({ id: schema.organizations.id });
const orgId = org!.id;

const [brA] = await db
  .insert(schema.branches)
  .values({ organizationId: orgId, name: 'Branch A', code: `BRA${run}` })
  .returning({ id: schema.branches.id });
const [brB] = await db
  .insert(schema.branches)
  .values({ organizationId: orgId, name: 'Branch B', code: `BRB${run}` })
  .returning({ id: schema.branches.id });

const [whA] = await db
  .insert(schema.warehouses)
  .values({ organizationId: orgId, branchId: brA!.id, code: `WHA${run}`, name: 'Warehouse A' })
  .returning({ id: schema.warehouses.id });
const [whB] = await db
  .insert(schema.warehouses)
  .values({ organizationId: orgId, branchId: brB!.id, code: `WHB${run}`, name: 'Warehouse B' })
  .returning({ id: schema.warehouses.id });

const [unit] = await db
  .insert(schema.productUnits)
  .values({ organizationId: orgId, name: `pcs-mr-${run}`, dimension: 'unit' })
  .returning({ id: schema.productUnits.id });

const [product] = await db
  .insert(schema.products)
  .values({ organizationId: orgId, sku: `MR-SKU-${run}`, name: 'MultiRole Item', unitId: unit!.id })
  .returning({ id: schema.products.id });

const [supplier] = await db
  .insert(schema.suppliers)
  .values({ organizationId: orgId, name: `MR Supplier ${run}`, isActive: true })
  .returning({ id: schema.suppliers.id });

async function createUser(email: string, displayName: string, roleName: string, branchIds: string[]) {
  const [u] = await db
    .insert(schema.users)
    .values({ email, passwordHash, displayName, status: 'active' })
    .returning({ id: schema.users.id });
  const [role] = await db.select({ id: schema.roles.id }).from(schema.roles).where(eq(schema.roles.name, roleName));
  const [m] = await db
    .insert(schema.memberships)
    .values({ organizationId: orgId, userId: u!.id })
    .returning({ id: schema.memberships.id });
  await db.insert(schema.membershipRoles).values({ membershipId: m!.id, roleId: role!.id });
  for (const branchId of branchIds) {
    await db.insert(schema.userBranchAccess).values({ membershipId: m!.id, branchId });
  }
  return { email, password };
}

const manager = await createUser(`mr-mgr-${run}@stockflow.local`, 'MR Manager', 'manager', [brA!.id, brB!.id]);
const owner = await createUser(`mr-own-${run}@stockflow.local`, 'MR Owner', 'owner', [brA!.id, brB!.id]);
const branchBStaff = await createUser(`mr-brb-${run}@stockflow.local`, 'Branch B Staff', 'manager', [brB!.id]);
const realStaff = await createUser(`mr-stf-${run}@stockflow.local`, 'MR Staff', 'staff', [brA!.id]);

console.log(
  JSON.stringify({
    orgId,
    whAId: whA!.id,
    whBId: whB!.id,
    unitId: unit!.id,
    productId: product!.id,
    supplierId: supplier!.id,
    manager,
    owner,
    branchBStaff,
    realStaff,
  }),
);
await closeDb();
