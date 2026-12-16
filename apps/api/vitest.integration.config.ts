import { defineConfig } from 'vitest/config';
import { requireTestDatabaseConfiguration } from '../../scripts/test-database-guard.js';

const testDatabase = requireTestDatabaseConfiguration();
process.env.DATABASE_URL = testDatabase.url;
process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = 'stockflow-test-only-session-secret-never-deploy';
process.env.PORT = '3000';
process.env.CORS_ORIGIN = 'http://localhost:5173';
delete process.env.TRUSTED_PROXIES;

export default defineConfig({
  envDir: false,
  test: {
    include: ['tests/integration/**/*.test.ts'],
    setupFiles: ['tests/integration/test-database-setup.ts'],
    /**
     * Sequential — integration tests share one PostgreSQL database.
     * Concurrency tests (Phase 3+) run workers that deliberately race,
     * and must not be randomized against each other.
     */
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
