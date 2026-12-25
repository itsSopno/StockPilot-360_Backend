import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../../src/common/errors/app-errors.js';
import {
  hasPermission,
  requirePermission,
  requireRole,
} from '../../src/common/middleware/authorize.js';
import { requireTenantContext } from '../../src/common/middleware/tenant-context.js';
import { assertWithinPlanLimit } from '../../src/modules/subscriptions/plan-limit.engine.js';

function createMockReq(overrides: Partial<Request> = {}): Request {
  return {
    headers: {},
    ...overrides,
  } as Request;
}

describe('Tenant Isolation, RBAC & Subscription Limits (White Box Tests)', () => {
  it('rejects unauthenticated requests in tenant middleware', () => {
    const next = vi.fn() as unknown as NextFunction;
    requireTenantContext(createMockReq(), {} as Response, next);
    expect(next).toHaveBeenCalledWith(expect.any(AppError));
    expect((next as ReturnType<typeof vi.fn>).mock.calls[0]?.[0].statusCode).toBe(401);
  });

  it('rejects missing organizationId in tenant middleware', () => {
    const next = vi.fn() as unknown as NextFunction;
    const req = createMockReq({
      user: {
        id: 'u1',
        organizationId: null,
        email: 'admin@platform.test',
        role: 'SUPER_ADMIN',
        sessionId: 's1',
      },
    });
    requireTenantContext(req, {} as Response, next);
    expect((next as ReturnType<typeof vi.fn>).mock.calls[0]?.[0].code).toBe('TENANT_CONTEXT_MISSING');
  });

  it('blocks cross-tenant spoofing via x-organization-id header (BB-13)', () => {
    const next = vi.fn() as unknown as NextFunction;
    const req = createMockReq({
      headers: { 'x-organization-id': 'org-B' },
      user: {
        id: 'u1',
        organizationId: 'org-A',
        email: 'a@test.com',
        role: 'ORG_OWNER',
        sessionId: 's1',
      },
    });
    requireTenantContext(req, {} as Response, next);
    expect((next as ReturnType<typeof vi.fn>).mock.calls[0]?.[0].code).toBe('TENANT_MISMATCH');
  });

  it('sets req.tenantId when tenant context is valid', () => {
    const next = vi.fn() as unknown as NextFunction;
    const req = createMockReq({
      headers: { 'x-organization-id': 'org-A' },
      user: {
        id: 'u1',
        organizationId: 'org-A',
        email: 'a@test.com',
        role: 'ORG_OWNER',
        sessionId: 's1',
      },
    });
    requireTenantContext(req, {} as Response, next);
    expect(req.tenantId).toBe('org-A');
    expect(next).toHaveBeenCalledWith();
  });

  it('enforces RBAC role and permission checks (BB-04)', () => {
    expect(hasPermission('ORG_OWNER', 'anything:atall')).toBe(true);
    expect(hasPermission('SALES_MANAGER', 'sales:write')).toBe(true);
    expect(hasPermission('AUDITOR', 'sales:write')).toBe(false);

    const nextDenied = vi.fn() as unknown as NextFunction;
    const auditorReq = createMockReq({
      user: {
        id: 'u2',
        organizationId: 'org-A',
        email: 'auditor@test.com',
        role: 'AUDITOR',
        sessionId: 's2',
      },
    });
    requirePermission('products:write')(auditorReq, {} as Response, nextDenied);
    expect((nextDenied as ReturnType<typeof vi.fn>).mock.calls[0]?.[0].statusCode).toBe(403);

    const nextRoleAllowed = vi.fn() as unknown as NextFunction;
    requireRole('AUDITOR', 'ORG_OWNER')(auditorReq, {} as Response, nextRoleAllowed);
    expect(nextRoleAllowed).toHaveBeenCalledWith();
  });

  it('enforces subscription plan limits cleanly (BB-09)', () => {
    expect(() => assertWithinPlanLimit('warehouses', 1, 2, 'Free Trial')).not.toThrow();
    expect(() => assertWithinPlanLimit('warehouses', 2, 2, 'Free Trial')).toThrow(
      /Plan limit reached for warehouses/,
    );
    expect(() => assertWithinPlanLimit('products', 25, 25, 'Free Trial')).toThrow(
      /Free Trial/,
    );
  });
});
