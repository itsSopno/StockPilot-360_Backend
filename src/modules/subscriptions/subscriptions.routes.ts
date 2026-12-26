import { count, eq } from 'drizzle-orm';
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
import { plans, products, subscriptions, users, warehouses } from '../../db/schema/index.js';

export const subscriptionsRouter = Router();

const changePlanSchema = z.object({
  planCode: z.enum(['FREE_TRIAL', 'STARTER', 'PRO']),
});

// GET /api/v1/subscriptions/plans — Public plan comparison
subscriptionsRouter.get(
  '/plans',
  asyncHandler(async (_req, res) => {
    const allPlans = await db.select().from(plans).where(eq(plans.isActive, true));
    res.status(200).json({ success: true, data: allPlans });
  }),
);

// GET /api/v1/subscriptions/current — Current org plan + live usage counts
subscriptionsRouter.get(
  '/current',
  authenticate,
  requireTenantContext,
  requirePermission('subscription:read'),
  asyncHandler(async (req, res) => {
    const orgId = req.tenantId!;

    const [sub] = await db
      .select({
        id: subscriptions.id,
        status: subscriptions.status,
        trialEndsAt: subscriptions.trialEndsAt,
        currentPeriodStart: subscriptions.currentPeriodStart,
        currentPeriodEnd: subscriptions.currentPeriodEnd,
        plan: {
          id: plans.id,
          code: plans.code,
          name: plans.name,
          monthlyPrice: plans.monthlyPrice,
          maxUsers: plans.maxUsers,
          maxWarehouses: plans.maxWarehouses,
          maxProducts: plans.maxProducts,
        },
      })
      .from(subscriptions)
      .innerJoin(plans, eq(subscriptions.planId, plans.id))
      .where(eq(subscriptions.organizationId, orgId))
      .limit(1);

    if (!sub) throw AppError.notFound('Subscription not found');

    const [userCount] = await db.select({ value: count() }).from(users).where(eq(users.organizationId, orgId));
    const [whCount] = await db.select({ value: count() }).from(warehouses).where(eq(warehouses.organizationId, orgId));
    const [prodCount] = await db.select({ value: count() }).from(products).where(eq(products.organizationId, orgId));

    res.status(200).json({
      success: true,
      data: {
        ...sub,
        usage: {
          users: Number(userCount?.value ?? 0),
          warehouses: Number(whCount?.value ?? 0),
          products: Number(prodCount?.value ?? 0),
        },
      },
    });
  }),
);

// POST /api/v1/subscriptions/change-plan — Upgrade / Downgrade / Trial-to-Paid
subscriptionsRouter.post(
  '/change-plan',
  authenticate,
  requireTenantContext,
  requirePermission('subscription:manage'),
  validateBody(changePlanSchema),
  asyncHandler(async (req, res) => {
    const orgId = req.tenantId!;
    const { planCode } = req.body as z.infer<typeof changePlanSchema>;

    const [targetPlan] = await db
      .select()
      .from(plans)
      .where(eq(plans.code, planCode))
      .limit(1);

    if (!targetPlan) throw AppError.notFound('Target subscription plan not found');

    const periodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const nextStatus = planCode === 'FREE_TRIAL' ? 'TRIAL' : 'ACTIVE';

    const [updated] = await db
      .update(subscriptions)
      .set({
        planId: targetPlan.id,
        status: nextStatus,
        currentPeriodStart: new Date(),
        currentPeriodEnd: periodEnd,
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.organizationId, orgId))
      .returning();

    await logAudit({
      organizationId: orgId,
      userId: req.user!.id,
      action: 'SUBSCRIPTION_CHANGED',
      entity: 'subscription',
      entityId: updated?.id,
      metadata: { planCode, status: nextStatus },
    });

    res.status(200).json({ success: true, data: { subscription: updated, plan: targetPlan } });
  }),
);
