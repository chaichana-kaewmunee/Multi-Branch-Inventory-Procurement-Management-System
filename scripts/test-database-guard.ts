export const TEST_DATABASE_CONFIRMATION = 'I_ACCEPT_DISPOSABLE_STOCKFLOW_TEST_DB';

export interface TestDatabaseConfiguration {
  url: string;
  instance: string;
}

export interface TestDatabaseIdentity {
  databaseName: string;
  roleName: string;
  serverPort: number;
  applicationName: string;
}

export function expectedTestDatabaseIdentity(
  configuration: TestDatabaseConfiguration,
): TestDatabaseIdentity {
  return {
    databaseName: 'stockflow_test',
    roleName: 'stockflow_test',
    serverPort: 5432,
    applicationName: `stockflow-test-${configuration.instance}`,
  };
}

export function serializeTestDatabaseIdentity(identity: TestDatabaseIdentity): string {
  return [
    identity.databaseName,
    identity.roleName,
    identity.serverPort,
    identity.applicationName,
  ].join('|');
}

export function requireExpectedTestDatabaseIdentity(
  configuration: TestDatabaseConfiguration,
): TestDatabaseIdentity {
  const expected = expectedTestDatabaseIdentity(configuration);
  if (
    !process.env.STOCKFLOW_TEST_EXPECTED_IDENTITY
    || process.env.STOCKFLOW_TEST_EXPECTED_IDENTITY !== serializeTestDatabaseIdentity(expected)
  ) {
    throw new Error('STOCKFLOW_TEST_EXPECTED_IDENTITY must match the confirmed test database.');
  }
  return expected;
}

export function requireTestDatabaseConfiguration(): TestDatabaseConfiguration {
  if (process.env.STOCKFLOW_TEST_DATABASE !== '1') {
    throw new Error('STOCKFLOW_TEST_DATABASE=1 is required for isolated test database operations.');
  }
  if (process.env.STOCKFLOW_TEST_DATABASE_CONFIRM !== TEST_DATABASE_CONFIRMATION) {
    throw new Error('Explicit disposable test database confirmation is required.');
  }

  const instance = process.env.STOCKFLOW_TEST_INSTANCE;
  if (!instance || !/^[a-z0-9][a-z0-9-]{3,39}$/.test(instance)) {
    throw new Error('STOCKFLOW_TEST_INSTANCE must be a unique lowercase test identifier.');
  }

  const urlValue = process.env.STOCKFLOW_TEST_DATABASE_URL;
  if (!urlValue) {
    throw new Error('STOCKFLOW_TEST_DATABASE_URL must be injected into the isolated test runner.');
  }

  let url: URL;
  try {
    url = new URL(urlValue);
  } catch {
    throw new Error('STOCKFLOW_TEST_DATABASE_URL is invalid.');
  }

  const databaseName = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  const applicationName = url.searchParams.get('application_name');
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol)
    || url.hostname !== 'test-db'
    || Number(url.port) !== 5432
    || decodeURIComponent(url.username) !== 'stockflow_test'
    || !/^[a-f0-9]{64}$/.test(url.password)
    || databaseName !== 'stockflow_test'
    || applicationName !== `stockflow-test-${instance}`
  ) {
    throw new Error('Test database URL must target the internal test-db service on port 5432.');
  }

  return { url: urlValue, instance };
}

export function assertTestDatabaseIdentity(
  identity: {
    database_name: unknown;
    role_name: unknown;
    server_port: unknown;
    application_name: unknown;
  } | undefined,
  configuration: TestDatabaseConfiguration,
): void {
  const expected = expectedTestDatabaseIdentity(configuration);
  const actual = {
    database_name: identity?.database_name ?? null,
    role_name: identity?.role_name ?? null,
    server_port: identity?.server_port ?? null,
    application_name: identity?.application_name ?? null,
  };
  const mismatches: string[] = [];
  if (actual.database_name !== expected.databaseName) {
    mismatches.push('database_name');
  }
  if (actual.role_name !== expected.roleName) {
    mismatches.push('role_name');
  }
  if (Number(actual.server_port) !== expected.serverPort) {
    mismatches.push('server_port');
  }
  if (actual.application_name !== expected.applicationName) {
    mismatches.push('application_name');
  }

  if (mismatches.length > 0) {
    throw new Error(
      `Connected PostgreSQL identity mismatch in ${mismatches.join(', ')}. `
      + `Expected ${JSON.stringify(expected)}; received ${JSON.stringify(actual)}.`,
    );
  }
}
