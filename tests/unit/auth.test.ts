import type { NextFunction, Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../src/common/errors/app-errors.js';
import { signAccessToken, verifyAccessToken } from '../../src/common/utils/jwt.js';
import { hashPassword, verifyPassword } from '../../src/common/utils/password.js';

// Mock the database module so auth middleware tests run cleanly without touching Supabase
const limitMock = vi.fn();
vi.mock('../../src/db/index.js', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: limitMock,
        }),
      }),
    }),
  },
}));

// Import after mocking db
const { authenticate } = await import('../../src/common/middleware/authenticate.js');

function createMockReq(overrides: Partial<Request> = {}): Request {
  return {
    headers: {},
    cookies: {},
    ...overrides,
  } as Request;
}

describe('Authentication Tests (Password, JWT & Authenticate Middleware)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('hashes and verifies passwords correctly using bcrypt', async () => {
    const hash = await hashPassword('StrongPass@123');
    expect(hash).not.toBe('StrongPass@123');
    expect(await verifyPassword('StrongPass@123', hash)).toBe(true);
    expect(await verifyPassword('WrongPassword', hash)).toBe(false);
  });

  it('signs and verifies JWT access tokens', () => {
    const token = signAccessToken({
      sub: 'user-1',
      orgId: 'org-1',
      email: 'owner@apextraders.demo',
      role: 'ORG_OWNER',
      sid: 'session-1',
    });

    const payload = verifyAccessToken(token);
    expect(payload.sub).toBe('user-1');
    expect(payload.orgId).toBe('org-1');
    expect(payload.role).toBe('ORG_OWNER');
    expect(payload.sid).toBe('session-1');
  });

  it('rejects requests with missing access token (401 MISSING_TOKEN)', async () => {
    const next = vi.fn() as unknown as NextFunction;
    await authenticate(createMockReq(), {} as Response, next);

    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(err).toBeInstanceOf(AppError);
    expect(err.statusCode).toBe(401);
    expect(err.code).toBe('MISSING_TOKEN');
  });

  it('rejects requests with invalid JWT token (401 INVALID_TOKEN)', async () => {
    const next = vi.fn() as unknown as NextFunction;
    const req = createMockReq({
      headers: { authorization: 'Bearer not-a-real-jwt-token' },
    });

    await authenticate(req, {} as Response, next);

    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(err).toBeInstanceOf(AppError);
    expect(err.statusCode).toBe(401);
    expect(err.code).toBe('INVALID_TOKEN');
  });

  it('rejects requests when session is revoked (401 SESSION_INVALID)', async () => {
    const token = signAccessToken({
      sub: 'user-1',
      orgId: 'org-1',
      email: 'owner@apextraders.demo',
      role: 'ORG_OWNER',
      sid: 'session-1',
    });

    // Session exists but revokedAt is set
    limitMock.mockResolvedValueOnce([
      {
        id: 'session-1',
        revokedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    ]);

    const next = vi.fn() as unknown as NextFunction;
    await authenticate(
      createMockReq({ headers: { authorization: `Bearer ${token}` } }),
      {} as Response,
      next,
    );

    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(err.statusCode).toBe(401);
    expect(err.code).toBe('SESSION_INVALID');
  });

  it('rejects requests when user account is inactive (401 ACCOUNT_INACTIVE)', async () => {
    const token = signAccessToken({
      sub: 'user-1',
      orgId: 'org-1',
      email: 'owner@apextraders.demo',
      role: 'ORG_OWNER',
      sid: 'session-1',
    });

    limitMock
      .mockResolvedValueOnce([
        {
          id: 'session-1',
          revokedAt: null,
          expiresAt: new Date(Date.now() + 60_000),
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'user-1',
          organizationId: 'org-1',
          email: 'owner@apextraders.demo',
          role: 'ORG_OWNER',
          isActive: false,
        },
      ]);

    const next = vi.fn() as unknown as NextFunction;
    await authenticate(
      createMockReq({ headers: { authorization: `Bearer ${token}` } }),
      {} as Response,
      next,
    );

    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(err.statusCode).toBe(401);
    expect(err.code).toBe('ACCOUNT_INACTIVE');
  });

  it('blocks access when organization is SUSPENDED (403 ORG_SUSPENDED)', async () => {
    const token = signAccessToken({
      sub: 'user-1',
      orgId: 'org-1',
      email: 'owner@apextraders.demo',
      role: 'ORG_OWNER',
      sid: 'session-1',
    });

    limitMock
      .mockResolvedValueOnce([
        {
          id: 'session-1',
          revokedAt: null,
          expiresAt: new Date(Date.now() + 60_000),
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'user-1',
          organizationId: 'org-1',
          email: 'owner@apextraders.demo',
          role: 'ORG_OWNER',
          isActive: true,
        },
      ])
      .mockResolvedValueOnce([{ status: 'SUSPENDED' }]);

    const next = vi.fn() as unknown as NextFunction;
    await authenticate(
      createMockReq({ headers: { authorization: `Bearer ${token}` } }),
      {} as Response,
      next,
    );

    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(err.statusCode).toBe(403);
    expect(err.code).toBe('ORG_SUSPENDED');
  });

  it('attaches req.user and req.tenantId for a valid Bearer token', async () => {
    const token = signAccessToken({
      sub: 'user-1',
      orgId: 'org-1',
      email: 'owner@apextraders.demo',
      role: 'ORG_OWNER',
      sid: 'session-1',
    });

    limitMock
      .mockResolvedValueOnce([
        {
          id: 'session-1',
          revokedAt: null,
          expiresAt: new Date(Date.now() + 60_000),
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'user-1',
          organizationId: 'org-1',
          email: 'owner@apextraders.demo',
          role: 'ORG_OWNER',
          isActive: true,
        },
      ])
      .mockResolvedValueOnce([{ status: 'ACTIVE' }]);

    const req = createMockReq({ headers: { authorization: `Bearer ${token}` } });
    const next = vi.fn() as unknown as NextFunction;

    await authenticate(req, {} as Response, next);

    expect(next).toHaveBeenCalledWith();
    expect(req.user).toEqual({
      id: 'user-1',
      organizationId: 'org-1',
      email: 'owner@apextraders.demo',
      role: 'ORG_OWNER',
      sessionId: 'session-1',
    });
    expect(req.tenantId).toBe('org-1');
  });
});
