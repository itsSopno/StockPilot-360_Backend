import { AppError } from '../../common/errors/app-errors.js';

export type PlanResource = 'users' | 'warehouses' | 'products';

/**
 * Subscription usage limit enforcement (BB-09).
 * Throws 403 PLAN_LIMIT_EXCEEDED if adding one more item would exceed the plan limit.
 */
export function assertWithinPlanLimit(
  resource: PlanResource,
  currentCount: number,
  maxAllowed: number,
  planName: string,
): void {
  if (currentCount >= maxAllowed) {
    throw AppError.forbidden(
      `Plan limit reached for ${resource}. Your "${planName}" plan allows up to ${maxAllowed} ${resource}. Please upgrade your subscription.`,
      'PLAN_LIMIT_EXCEEDED',
    );
  }
}
