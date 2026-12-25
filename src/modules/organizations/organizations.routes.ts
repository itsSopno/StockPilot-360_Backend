import { eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../common/errors/app-errors.js';
import { logAudit } from '../../common/middleware/audit.js';
import { authenticate } from '../../common/middleware/authenticate.js';
import { requirePermission, requireRole } from '../../common/middleware/authorize.js';
import { requireTenantContext } from '../../common/middleware/tenant-context.js';
import { validateBody } from '../../common/middleware/validate.js';
import { asyncHandler } from '../../common/utils/async-handler.js';
import { db } from '../../db/index.js';
import { organizations } from '../../db/schema/index.js';

export const organizationsRouter = Router();

const updateSettingsSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  currency: z.string().min(3).max(10).optional(),
  timezone: z.string().min(2).max(60).optional(),
  dateFormat: z.string().min(4).max(30).optional(),
  taxRate: z.coerce.number().min(0).max(100).optional(),
  defaultUnit: z.string().min(1).max(20).optional(),
  logoUrl: z.string().url().optional(),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
});

const updateStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED']),
  reason: z.string().min(3).max(300).optional(),
});

// GET /api/v1/organizations/current
organizationsRouter.get(
  '/current',
  authenticate,
  requireTenantContext,
  asyncHandler(async (req, res) => {
    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, req.tenantId!))
      .limit(1);

    if (!org) throw AppError.notFound('Organization not found');
    res.status(200).json({ success: true, data: org });
  }),
);

// PATCH /api/v1/organizations/settings
organizationsRouter.patch(
  '/settings',
  authenticate,
  requireTenantContext,
  requirePermission('org:manage'),
  validateBody(updateSettingsSchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof updateSettingsSchema>;

    const [updated] = await db
      .update(organizations)
      .set({
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.currency !== undefined ? { currency: data.currency } : {}),
        ...(data.timezone !== undefined ? { timezone: data.timezone } : {}),
        ...(data.dateFormat !== undefined ? { dateFormat: data.dateFormat } : {}),
        ...(data.taxRate !== undefined ? { taxRate: data.taxRate.toFixed(2) } : {}),
        ...(data.defaultUnit !== undefined ? { defaultUnit: data.defaultUnit } : {}),
        ...(data.logoUrl !== undefined ? { logoUrl: data.logoUrl } : {}),
        ...(data.brandColor !== undefined ? { brandColor: data.brandColor } : {}),
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, req.tenantId!))
      .returning();

    await logAudit({
      organizationId: req.tenantId!,
      userId: req.user!.id,
      action: 'ORG_SETTINGS_UPDATED',
      entity: 'organization',
      entityId: req.tenantId!,
      metadata: { updatedFields: Object.keys(data) },
    });

    res.status(200).json({ success: true, data: updated });
  }),
);

// PATCH /api/v1/organizations/:orgId/status — Suspend or Reactivate (SUPER_ADMIN only)
organizationsRouter.patch(
  '/:orgId/status',
  authenticate,
  requireRole('SUPER_ADMIN'),
  validateBody(updateStatusSchema),
  asyncHandler(async (req, res) => {
    const orgId = req.params.orgId!;
    const { status, reason } = req.body as z.infer<typeof updateStatusSchema>;

    const [updated] = await db
      .update(organizations)
      .set({ status, updatedAt: new Date() })
      .where(eq(organizations.id, orgId))
      .returning();

    if (!updated) throw AppError.notFound('Organization not found');

    await logAudit({
      organizationId: orgId,
      userId: req.user!.id,
      action: status === 'SUSPENDED' ? 'ORG_SUSPENDED' : 'ORG_REACTIVATED',
      entity: 'organization',
      entityId: orgId,
      metadata: { reason },
    });

    res.status(200).json({ success: true, data: updated });
  }),
);
