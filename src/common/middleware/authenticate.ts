import { eq } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import { db } from '../../db/index.js';
import { organizations, sessions, users } from '../../db/schema/index.js';
import { AppError } from '../errors/app-errors.js';
import { verifyAccessToken } from '../utils/jwt.js';

// Reads JWT from "Authorization: Bearer <token>" header (or accessToken cookie)
function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookieToken = req.cookies?.accessToken as string | undefined;
  return cookieToken ?? null;
}

// Authenticates the user and blocks revoked sessions or suspended organizations
export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = extractToken(req);
    if (!token) {
      next(AppError.unauthorized('Access token is missing', 'MISSING_TOKEN'));
      return;
    }

    let payload;
    try {
      payload = verifyAccessToken(token);
    } catch {
      next(AppError.unauthorized('Invalid or expired access token', 'INVALID_TOKEN'));
      return;
    }

    // Check session is still active (supports logout/revoke)
    const [session] = await db
      .select({ id: sessions.id, revokedAt: sessions.revokedAt, expiresAt: sessions.expiresAt })
      .from(sessions)
      .where(eq(sessions.id, payload.sid))
      .limit(1);

    if (!session || session.revokedAt || session.expiresAt < new Date()) {
      next(AppError.unauthorized('Session is expired or revoked', 'SESSION_INVALID'));
      return;
    }

    // Check user account is still active
    const [user] = await db
      .select({
        id: users.id,
        organizationId: users.organizationId,
        email: users.email,
        role: users.role,
        isActive: users.isActive,
      })
      .from(users)
      .where(eq(users.id, payload.sub))
      .limit(1);

    if (!user || !user.isActive) {
      next(AppError.unauthorized('User account is inactive', 'ACCOUNT_INACTIVE'));
      return;
    }

    // Block access if the user's organization is SUSPENDED
    if (user.organizationId) {
      const [org] = await db
        .select({ status: organizations.status })
        .from(organizations)
        .where(eq(organizations.id, user.organizationId))
        .limit(1);

      if (!org || org.status === 'SUSPENDED') {
        next(
          AppError.forbidden(
            'Your organization is currently suspended. Contact support.',
            'ORG_SUSPENDED',
          ),
        );
        return;
      }
    }

    req.user = {
      id: user.id,
      organizationId: user.organizationId,
      email: user.email,
      role: user.role,
      sessionId: session.id,
    };

    if (user.organizationId) {
      req.tenantId = user.organizationId;
    }

    next();
  } catch (err) {
    next(err);
  }
}
