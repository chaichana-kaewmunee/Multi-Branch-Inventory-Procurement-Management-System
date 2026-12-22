// Idempotent setup for the restricted API role (`api_user`).
//
// Run once per database, after migrations:
//   ADMIN_DATABASE_URL=postgres://stockflow:...@localhost:15432/<db> \
//   API_USER_PASSWORD=... bun run database/src/create-api-role.ts
//
// Kept out of migrations on purpose: it holds a credential, so it must not be
// written to the migration files or the journal. Re-running it is safe: the
// role is created or updated, grants are re-applied, and SEC-15 (0005) is enforced.
import path from 'node:path';
import postgres from 'postgres';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(import.meta.dir, '../../.env') });

const adminUrl = process.env.ADMIN_DATABASE_URL;
const password = process.env.API_USER_PASSWORD;
if (!adminUrl) throw new Error('ADMIN_DATABASE_URL is not set (owner role, e.g. stockflow).');
if (!password) throw new Error('API_USER_PASSWORD is not set.');
const adminUrlValue: string = adminUrl;
const passwordValue: string = password;

const ROLE = 'api_user';

async function main() {
  const sql = postgres(adminUrlValue, { max: 1 });
  try {
    // %L quotes the password as a SQL literal; CREATE/ALTER ROLE cannot take bind parameters.
    const literalRows = await sql<{ literal: string }[]>`select format('%L', ${passwordValue}::text) as literal`;
    const literal = literalRows[0]?.literal;
    if (!literal) throw new Error('could not quote API_USER_PASSWORD');

    const exists = await sql`select 1 from pg_roles where rolname = ${ROLE}`;
    if (exists.length === 0) {
      await sql.unsafe(`CREATE ROLE ${ROLE} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD ${literal}`);
      console.log(`[api-role] created ${ROLE}`);
    } else {
      await sql.unsafe(`ALTER ROLE ${ROLE} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD ${literal}`);
      console.log(`[api-role] updated ${ROLE} (password and attributes)`);
    }

    const dbRows = await sql<{ db: string }[]>`select current_database() as db`;
    const db = dbRows[0]?.db;
    if (!db) throw new Error('could not read current_database()');
    await sql.unsafe(`GRANT CONNECT ON DATABASE "${db.replace(/"/g, '""')}" TO ${ROLE}`);
    await sql.unsafe(`GRANT USAGE ON SCHEMA public TO ${ROLE}`);

    await sql.unsafe(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${ROLE}`);
    await sql.unsafe(`REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM ${ROLE}`);

    const crudTables = [
      'organizations', 'users', 'branches', 'memberships', 'sessions', 'roles', 'permissions',
      'role_permissions', 'membership_roles', 'user_branch_access', 'auth_login_attempts', 'product_categories',
      'product_units', 'products', 'suppliers', 'warehouses', 'warehouse_locations',
      'stock_balances', 'inventory_adjustments', 'inventory_adjustment_items', 'stock_counts',
      'stock_count_items', 'purchase_orders', 'purchase_order_items', 'goods_receipts',
      'stock_transfers', 'stock_transfer_items',
      'document_counters', 'notifications', 'idempotency_keys',
      'purchase_requisitions', 'purchase_requisition_items', 'quarantine_records',
      'stock_reservations', 'cycle_count_schedules',
    ];
    for (const table of crudTables) {
      await sql.unsafe(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "${table}" TO ${ROLE}`);
    }

    // Ledger and audit tables are append-only for the API.
    await sql.unsafe(`GRANT SELECT, INSERT ON TABLE stock_movements TO ${ROLE}`);
    await sql.unsafe(`GRANT SELECT, INSERT ON TABLE audit_logs TO ${ROLE}`);
    await sql.unsafe(`GRANT SELECT, INSERT ON TABLE goods_receipt_items TO ${ROLE}`);
    await sql.unsafe(`GRANT SELECT, INSERT ON TABLE stock_transfer_events TO ${ROLE}`);

    console.log(`[api-role] explicit least-privilege grants applied; migration, stock_movement and audit restrictions enforced`);
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error('[api-role] failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
