export * from './schema/index.js';
export { getDb, createDb, closeDb, schema } from './client.js';
export { seedRbac, PERMISSIONS, SYSTEM_ROLES } from './seed/rbac.js';
export type { Database, Tx } from './client.js';
