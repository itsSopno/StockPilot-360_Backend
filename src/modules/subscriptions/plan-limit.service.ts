import { count, eq } from 'drizzle-orm';
import { AppError } from '../../common/errors/app-errors.js';
import { db } from '../../db/index.js';
import { plans, products, subscriptions, users, warehouses } from '../../db/schema/index.js';
import { assertWithinPlanLimit, type PlanResource } from './plan-limit.engine.js';

// Checks the organization's current usage against its active subscription plan limit
export async function enforcePlanLimit(
  organizationId: string,
  resource: PlanResource,
): Promise<void> {
  const [sub] = await db
    .select({
      planName: plans.name,
      maxUsers: plans.maxUsers,
      maxWarehouses: plans.maxWarehouses,
      maxProducts: plans.maxProducts,
    })
    .from(subscriptions)
    .innerJoin(plans, eq(subscriptions.planId, plans.id))
    .where(eq(subscriptions.organizationId, organizationId))
    .limit(1);

  if (!sub) {
    throw AppError.forbidden('No active subscription found for this organization', 'NO_SUBSCRIPTION');
  }

  let currentCount = 0;
  let maxAllowed = 0;

  if (resource === 'users') {
    const [row] = await db
      .select({ value: count() })
      .from(users)
      .where(eq(users.organizationId, organizationId));
    currentCount = Number(row?.value ?? 0);
    maxAllowed = sub.maxUsers;
  } else if (resource === 'warehouses') {
    const [row] = await db
      .select({ value: count() })
      .from(warehouses)
      .where(eq(warehouses.organizationId, organizationId));
    currentCount = Number(row?.value ?? 0);
    maxAllowed = sub.maxWarehouses;
  } else if (resource === 'products') {
    const [row] = await db
      .select({ value: count() })
      .from(products)
      .where(eq(products.organizationId, organizationId));
    currentCount = Number(row?.value ?? 0);
    maxAllowed = sub.maxProducts;
  }

  assertWithinPlanLimit(resource, currentCount, maxAllowed, sub.planName);
}
