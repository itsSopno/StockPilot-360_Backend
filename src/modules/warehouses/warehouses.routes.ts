import { and, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../common/errors/app-errors.js';
import { logAudit } from '../../common/middleware/audit.js';
import { authenticate } from '../../common/middleware/authenticate.js';
import { requirePermission } from '../../common/middleware/authorize.js';
import { requireTenantContext } from '../../common/middleware/tenant-context.js';
import { validateBody } from '../../common/middleware/validate.js';
import { asyncHandler } from '../../common/utils/async-handler.js';
import { db } from '../../db/index.js';
import { warehouses } from '../../db/schema/index.js';
import { enforcePlanLimit } from '../subscriptions/plan-limit.service.js';

export const warehousesRouter = Router();

const createWarehouseSchema = z.object({
  code: z.string().min(2).max(30),
  name: z.string().min(2).max(120),
  location: z.string().max(240).optional(),
});

// GET /api/v1/warehouses
warehousesRouter.get(
  '/',
  authenticate,
  requireTenantContext,
  requirePermission('warehouses:read'),
  asyncHandler(async (req, res) => {
    const list = await db
      .select()
      .from(warehouses)
      .where(eq(warehouses.organizationId, req.tenantId!));
    res.status(200).json({ success: true, data: list });
  }),
);

// POST /api/v1/warehouses — Enforces subscription maxWarehouses limit (BB-09!)
warehousesRouter.post(
  '/',
  authenticate,
  requireTenantContext,
  requirePermission('warehouses:write'),
  validateBody(createWarehouseSchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof createWarehouseSchema>;

    await enforcePlanLimit(req.tenantId!, 'warehouses');

    const [existing] = await db
      .select({ id: warehouses.id })
      .from(warehouses)
      .where(and(eq(warehouses.organizationId, req.tenantId!), eq(warehouses.code, data.code)))
      .limit(1);

    if (existing) {
      throw AppError.conflict('Warehouse code already exists', 'DUPLICATE_WAREHOUSE_CODE');
    }

    const [created] = await db
      .insert(warehouses)
      .values({
        organizationId: req.tenantId!,
        code: data.code,
        name: data.name,
        location: data.location ?? null,
      })
      .returning();

    await logAudit({
      organizationId: req.tenantId!,
      userId: req.user!.id,
      action: 'WAREHOUSE_CREATED',
      entity: 'warehouse',
      entityId: created!.id,
      metadata: { code: created!.code, name: created!.name },
    });

    res.status(201).json({ success: true, data: created });
  }),
);
