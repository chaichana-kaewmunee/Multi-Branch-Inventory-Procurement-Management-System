import {
  requireExpectedTestDatabaseIdentity,
  requireTestDatabaseConfiguration,
} from '../../scripts/test-database-guard.js';

if (process.env.STOCKFLOW_TEST_DATABASE !== undefined
  && process.env.STOCKFLOW_TEST_DATABASE !== '1') {
  throw new Error('STOCKFLOW_TEST_DATABASE must be 1 for the isolated test migration command.');
}

process.env.STOCKFLOW_TEST_DATABASE = '1';
const configuration = requireTestDatabaseConfiguration();
requireExpectedTestDatabaseIdentity(configuration);

delete process.env.DATABASE_URL;
await import('./migrate.ts');
