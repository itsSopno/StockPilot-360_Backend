import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../errors/app-errors.js';

// Strict tenant isolation middleware!
// Always derives tenantId from the verified JWT user, NEVER blindly trusts client input.
export function requireTenantContext(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  if (!req.user) {
    next(AppError.unauthorized('Authentication required', 'UNAUTHORIZED'));
    return;
  }

  const tenantId = req.user.organizationId;
  if (!tenantId) {
    next(
      AppError.forbidden(
        'Tenant context is missing for this account',
        'TENANT_CONTEXT_MISSING',
      ),
    );
    return;
  }

  // If the client sends an x-organization-id header, verify it matches the JWT tenant!
  // Prevents Tenant A from spoofing Tenant B (BB-13).
  const headerTenantId = req.headers['x-organization-id'];
  if (typeof headerTenantId === 'string' && headerTenantId.trim() !== tenantId) {
    next(
      AppError.forbidden(
        'Cross-tenant access denied',
        'TENANT_MISMATCH',
      ),
    );
    return;
  }

  req.tenantId = tenantId;
  next();
}
