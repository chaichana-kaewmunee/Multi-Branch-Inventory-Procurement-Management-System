import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  assertTestDatabaseIdentity,
  expectedTestDatabaseIdentity,
  requireTestDatabaseConfiguration,
  TEST_DATABASE_CONFIRMATION,
} from '../../../../scripts/test-database-guard.js';

const instance = 'test-abcd1234';
const password = 'a'.repeat(64);
const environment = {
  STOCKFLOW_TEST_DATABASE: '1',
  STOCKFLOW_TEST_DATABASE_CONFIRM: TEST_DATABASE_CONFIRMATION,
  STOCKFLOW_TEST_INSTANCE: instance,
  STOCKFLOW_TEST_DATABASE_URL: `postgresql://stockflow_test:${password}@test-db:5432/stockflow_test?application_name=stockflow-test-${instance}`,
};
const originalEnvironment = new Map<string, string | undefined>();

beforeEach(() => {
  for (const [name, value] of Object.entries(environment)) {
    originalEnvironment.set(name, process.env[name]);
    process.env[name] = value;
  }
});

afterEach(() => {
  for (const name of Object.keys(environment)) {
    const value = originalEnvironment.get(name);
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
    originalEnvironment.delete(name);
  }
});

describe('test database configuration', () => {
  it('accepts the database service URL on the internal network without a host port variable', () => {
    const configuration = requireTestDatabaseConfiguration();

    expect(configuration.instance).toBe(instance);
    expect(configuration.url).toBe(environment.STOCKFLOW_TEST_DATABASE_URL);
  });

  it('rejects loopback URLs that bypass the internal runner network', () => {
    process.env.STOCKFLOW_TEST_DATABASE_URL =
      `postgresql://stockflow_test:${password}@127.0.0.1:25432/stockflow_test?application_name=stockflow-test-${instance}`;

    expect(() => requireTestDatabaseConfiguration()).toThrow(
      'Test database URL must target the internal test-db service on port 5432.',
    );
  });

  it('reports the mismatched identity fields without exposing the connection password', () => {
    const configuration = requireTestDatabaseConfiguration();
    const expected = expectedTestDatabaseIdentity(configuration);
    let thrown: unknown;

    try {
      assertTestDatabaseIdentity(
        {
          database_name: 'wrong_database',
          role_name: expected.roleName,
          server_port: expected.serverPort,
          application_name: expected.applicationName,
        },
        configuration,
      );
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    if (!(thrown instanceof Error)) {
      throw new Error('Expected the database identity check to fail.');
    }
    expect(thrown.message).toContain('database_name');
    expect(thrown.message).toContain('wrong_database');
    expect(thrown.message).not.toContain(password);
  });
});
