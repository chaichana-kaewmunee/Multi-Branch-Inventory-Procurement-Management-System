import { sql } from 'drizzle-orm';
import { createDb } from '@stockflow/database';
import {
  assertTestDatabaseIdentity,
  requireTestDatabaseConfiguration,
} from '../../../../scripts/test-database-guard.js';

const configuration = requireTestDatabaseConfiguration();
const db = createDb(configuration.url, { max: 1 });

try {
  const [identity] = await db.execute<{
    database_name: string;
    role_name: string;
    server_port: number;
    application_name: string;
  }>(sql`
    select
      current_database() as database_name,
      current_user as role_name,
      inet_server_port() as server_port,
      current_setting('application_name') as application_name
  `);
  assertTestDatabaseIdentity(identity, configuration);

  const [apiRole] = await db.execute<{
    can_login: boolean;
    is_superuser: boolean;
    can_create_db: boolean;
    can_create_role: boolean;
    can_inherit: boolean;
    can_replicate: boolean;
    can_bypass_rls: boolean;
    has_memberships: boolean;
  }>(sql`
    select
      rolcanlogin as can_login,
      rolsuper as is_superuser,
      rolcreatedb as can_create_db,
      rolcreaterole as can_create_role,
      rolinherit as can_inherit,
      rolreplication as can_replicate,
      rolbypassrls as can_bypass_rls,
      exists (
        select 1
        from pg_auth_members
        where member = pg_roles.oid
      ) as has_memberships
    from pg_roles
    where rolname = 'api_user'
  `);

  if (!apiRole) {
    await db.$client.unsafe(
      'create role api_user nologin nosuperuser nocreatedb nocreaterole noinherit',
    );
  } else if (
    apiRole.can_login
    || apiRole.is_superuser
    || apiRole.can_create_db
    || apiRole.can_create_role
    || apiRole.can_inherit
    || apiRole.can_replicate
    || apiRole.can_bypass_rls
    || apiRole.has_memberships
  ) {
    throw new Error('Existing api_user role has unsafe attributes in the test database.');
  }

  await db.$client.unsafe('grant usage on schema public to api_user');
  await db.$client.unsafe('revoke all on table audit_logs from api_user');
  await db.$client.unsafe('grant select, insert on table audit_logs to api_user');
} finally {
  await db.$client.end();
}
