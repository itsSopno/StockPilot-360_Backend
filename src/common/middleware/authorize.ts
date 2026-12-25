import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../errors/app-errors.js';
import type { UserRole } from '../types/express.d.js';

// Simple Role -> Permissions map (easy to read and explain in viva!)
export const ROLE_PERMISSIONS: Record<UserRole, readonly string[]> = {
  SUPER_ADMIN: ['*'],
  ORG_OWNER: ['*'],
  ORG_ADMIN: [
    'org:manage',
    'users:manage',
    'subscription:read',
    'subscription:manage',
    'products:read',
    'products:write',
    'warehouses:read',
    'warehouses:write',
    'inventory:read',
    'inventory:adjust',
    'transfers:read',
    'transfers:write',
    'transfers:approve',
    'procurement:read',
    'procurement:write',
    'sales:read',
    'sales:write',
    'finance:read',
    'intelligence:read',
    'audit:read',
  ],
  INVENTORY_MANAGER: [
    'products:read',
    'products:write',
    'warehouses:read',
    'inventory:read',
    'inventory:adjust',
    'transfers:read',
    'transfers:write',
    'transfers:approve',
    'intelligence:read',
  ],
  WAREHOUSE_MANAGER: [
    'products:read',
    'warehouses:read',
    'inventory:read',
    'inventory:adjust',
    'transfers:read',
    'transfers:write',
    'procurement:read',
    'procurement:write',
    'sales:read',
    'sales:write',
  ],
  PROCUREMENT_OFFICER: [
    'products:read',
    'warehouses:read',
    'inventory:read',
    'procurement:read',
    'procurement:write',
    'intelligence:read',
  ],
  SALES_MANAGER: [
    'products:read',
    'warehouses:read',
    'inventory:read',
    'sales:read',
    'sales:write',
  ],
  FINANCE_OFFICER: [
    'products:read',
    'warehouses:read',
    'inventory:read',
    'procurement:read',
    'sales:read',
    'finance:read',
    'intelligence:read',
    'audit:read',
  ],
  AUDITOR: [
    'products:read',
    'warehouses:read',
    'inventory:read',
    'transfers:read',
    'procurement:read',
    'sales:read',
    'finance:read',
    'intelligence:read',
    'audit:read',
    'subscription:read',
  ],
};

// Pure helper function (easy to unit test in White Box testing!)
export function hasPermission(role: UserRole, permission: string): boolean {
  const perms = ROLE_PERMISSIONS[role];
  if (!perms) return false;
  return perms.includes('*') || perms.includes(permission);
}

// Express middleware: allow only specific roles
export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(AppError.unauthorized('Authentication required', 'UNAUTHORIZED'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(
        AppError.forbidden(
          `Role ${req.user.role} is not allowed to perform this action`,
          'FORBIDDEN_ROLE',
        ),
      );
      return;
    }

    next();
  };
}

// Express middleware: allow only users with the required permission
export function requirePermission(permission: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(AppError.unauthorized('Authentication required', 'UNAUTHORIZED'));
      return;
    }

    if (!hasPermission(req.user.role, permission)) {
      next(
        AppError.forbidden(
          `Missing required permission: ${permission}`,
          'FORBIDDEN_PERMISSION',
        ),
      );
      return;
    }

    next();
  };
}
