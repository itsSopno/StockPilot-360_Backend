import { desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { authenticate } from '../../common/middleware/authenticate.js';
import { requirePermission } from '../../common/middleware/authorize.js';
import { requireTenantContext } from '../../common/middleware/tenant-context.js';
import { asyncHandler } from '../../common/utils/async-handler.js';
import { db } from '../../db/index.js';
import { auditLogs } from '../../db/schema/index.js';

export const auditRouter = Router();

// GET /api/v1/audit — View audit trail for current organization only
auditRouter.get(
  '/',
  authenticate,
  requireTenantContext,
  requirePermission('audit:read'),
  asyncHandler(async (req, res) => {
    const logs = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.organizationId, req.tenantId!))
      .orderBy(desc(auditLogs.createdAt))
      .limit(100);

    res.status(200).json({ success: true, data: logs });
  }),
);
