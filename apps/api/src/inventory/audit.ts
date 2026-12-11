import { getDb, schema } from '@stockflow/database';

export interface AuditLogEntry {
  /** Null for auth events that happen before an organization is selected (BR-026). */
  organizationId: string | null;
  userId: string;
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Record<string, unknown>;
}

export class AuditService {
  private db = getDb();

  /**
   * Writes an audit log entry. 
   * If a transaction (tx) is provided, it uses it to ensure the log 
   * is part of the same atomic operation.
   */
  async log(
    entry: AuditLogEntry, 
    tx?: unknown
  ): Promise<void> {
    const db = (tx || this.db) as unknown as { 
      insert: (table: unknown) => { 
        values: (data: unknown) => Promise<unknown> 
      } 
    };
    
    await db.insert(schema.auditLogs).values({
      organizationId: entry.organizationId,
      userId: entry.userId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      metadata: entry.metadata,
    });
  }
}

export const auditService = new AuditService();
