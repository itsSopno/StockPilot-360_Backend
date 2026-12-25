import { logger } from '../../config/logger.js';
import { db } from '../../db/index.js';
import { auditLogs } from '../../db/schema/index.js';

export interface AuditInput {
  organizationId: string | null;
  userId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  status?: 'SUCCESS' | 'FAILED';
  metadata?: Record<string, unknown>;
}

// Saves critical actions to audit_logs table without breaking the main request
export async function logAudit(input: AuditInput): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      organizationId: input.organizationId,
      userId: input.userId ?? null,
      action: input.action,
      entity: input.entity,
      entityId: input.entityId ?? null,
      status: input.status ?? 'SUCCESS',
      metadata: input.metadata ?? {},
    });
  } catch (err) {
    logger.error({ err, action: input.action }, 'Failed to write audit log');
  }
}
