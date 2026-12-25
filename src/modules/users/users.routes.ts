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
import { hashPassword } from '../../common/utils/password.js';
import { db } from '../../db/index.js';
import { users } from '../../db/schema/index.js';
import { enforcePlanLimit } from '../subscriptions/plan-limit.service.js';

export const usersRouter = Router();

const createUserSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().email(),
  password: z.string().min(8).max(100),
  role: z.enum([
    'ORG_ADMIN',
    'INVENTORY_MANAGER',
    'WAREHOUSE_MANAGER',
    'PROCUREMENT_OFFICER',
    'SALES_MANAGER',
    'FINANCE_OFFICER',
    'AUDITOR',
  ]),
});

const updateStatusSchema = z.object({
  isActive: z.boolean(),
});

// GET /api/v1/users — List users inside current organization only
usersRouter.get(
  '/',
  authenticate,
  requireTenantContext,
  requirePermission('users:manage'),
  asyncHandler(async (req, res) => {
    const list = await db
      .select({
        id: users.id,
        fullName: users.fullName,
        email: users.email,
        role: users.role,
        isActive: users.isActive,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.organizationId, req.tenantId!));

    res.status(200).json({ success: true, data: list });
  }),
);

// POST /api/v1/users — Invite/create staff user (enforces subscription maxUsers limit!)
usersRouter.post(
  '/',
  authenticate,
  requireTenantContext,
  requirePermission('users:manage'),
  validateBody(createUserSchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof createUserSchema>;

    // BB-09: Block if plan limit is reached
    await enforcePlanLimit(req.tenantId!, 'users');

    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, data.email.toLowerCase()))
      .limit(1);

    if (existing) {
      throw AppError.conflict('Email is already registered', 'DUPLICATE_USER_EMAIL');
    }

    const passwordHash = await hashPassword(data.password);

    const [created] = await db
      .insert(users)
      .values({
        organizationId: req.tenantId!,
        fullName: data.fullName,
        email: data.email.toLowerCase(),
        passwordHash,
        role: data.role,
      })
      .returning({
        id: users.id,
        fullName: users.fullName,
        email: users.email,
        role: users.role,
        isActive: users.isActive,
        createdAt: users.createdAt,
      });

    await logAudit({
      organizationId: req.tenantId!,
      userId: req.user!.id,
      action: 'USER_CREATED',
      entity: 'user',
      entityId: created!.id,
      metadata: { email: created!.email, role: created!.role },
    });

    res.status(201).json({ success: true, data: created });
  }),
);

// PATCH /api/v1/users/:id/status — Activate/Deactivate user within same tenant
usersRouter.patch(
  '/:id/status',
  authenticate,
  requireTenantContext,
  requirePermission('users:manage'),
  validateBody(updateStatusSchema),
  asyncHandler(async (req, res) => {
    const targetId = req.params.id!;
    const { isActive } = req.body as z.infer<typeof updateStatusSchema>;

    const [updated] = await db
      .update(users)
      .set({ isActive, updatedAt: new Date() })
      .where(and(eq(users.id, targetId), eq(users.organizationId, req.tenantId!)))
      .returning({
        id: users.id,
        fullName: users.fullName,
        email: users.email,
        role: users.role,
        isActive: users.isActive,
      });

    if (!updated) throw AppError.notFound('User not found in your organization');

    await logAudit({
      organizationId: req.tenantId!,
      userId: req.user!.id,
      action: isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
      entity: 'user',
      entityId: targetId,
    });

    res.status(200).json({ success: true, data: updated });
  }),
);
