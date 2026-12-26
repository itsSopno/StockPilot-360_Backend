import { eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../common/errors/app-errors.js';
import { logAudit } from '../../common/middleware/audit.js';
import { authenticate } from '../../common/middleware/authenticate.js';
import { validateBody } from '../../common/middleware/validate.js';
import { asyncHandler } from '../../common/utils/async-handler.js';
import { signAccessToken, signRefreshToken } from '../../common/utils/jwt.js';
import { hashPassword, verifyPassword } from '../../common/utils/password.js';
import { db } from '../../db/index.js';
import { organizations, plans, sessions, subscriptions, users } from '../../db/schema/index.js';

export const authRouter = Router();

const registerOrgSchema = z.object({
  organizationName: z.string().min(2).max(120),
  organizationEmail: z.string().email(),
  businessType: z.string().min(2).max(50).default('RETAIL'),
  currency: z.string().min(3).max(10).default('BDT'),
  ownerName: z.string().min(2).max(120),
  ownerEmail: z.string().email(),
  password: z.string().min(8).max(100),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

// Helper: create a DB session + JWT token pair
async function createSessionTokens(user: {
  id: string;
  organizationId: string | null;
  email: string;
  role:
    | 'SUPER_ADMIN'
    | 'ORG_OWNER'
    | 'ORG_ADMIN'
    | 'INVENTORY_MANAGER'
    | 'WAREHOUSE_MANAGER'
    | 'PROCUREMENT_OFFICER'
    | 'SALES_MANAGER'
    | 'FINANCE_OFFICER'
    | 'AUDITOR';
}, userAgent?: string, ipAddress?: string) {
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

  // Insert session first to get sessionId
  const [session] = await db
    .insert(sessions)
    .values({
      userId: user.id,
      refreshTokenHash: 'pending',
      userAgent: userAgent ?? null,
      ipAddress: ipAddress ?? null,
      expiresAt,
    })
    .returning({ id: sessions.id });

  const tokenPayload = {
    sub: user.id,
    orgId: user.organizationId,
    email: user.email,
    role: user.role,
    sid: session!.id,
  };

  const accessToken = signAccessToken(tokenPayload);
  const refreshToken = signRefreshToken(tokenPayload);
  const refreshTokenHash = await hashPassword(refreshToken);

  await db
    .update(sessions)
    .set({ refreshTokenHash })
    .where(eq(sessions.id, session!.id));

  return { accessToken, refreshToken, sessionId: session!.id };
}

// POST /api/v1/auth/register-org — Organization onboarding (BB-01, BB-02)
authRouter.post(
  '/register-org',
  validateBody(registerOrgSchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof registerOrgSchema>;

    // Reject duplicate organization email (BB-02)
    const [existingOrg] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.email, data.organizationEmail.toLowerCase()))
      .limit(1);

    if (existingOrg) {
      throw AppError.conflict(
        'An organization with this email already exists',
        'DUPLICATE_ORG_EMAIL',
      );
    }

    // Reject duplicate user email
    const [existingUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, data.ownerEmail.toLowerCase()))
      .limit(1);

    if (existingUser) {
      throw AppError.conflict('A user with this email already exists', 'DUPLICATE_USER_EMAIL');
    }

    // Find default trial plan
    const [trialPlan] = await db
      .select({ id: plans.id })
      .from(plans)
      .where(eq(plans.code, 'FREE_TRIAL'))
      .limit(1);

    if (!trialPlan) {
      throw AppError.unprocessable(
        'Subscription plans are not seeded yet. Please run the seed script.',
        'PLANS_NOT_SEEDED',
      );
    }

    const passwordHash = await hashPassword(data.password);
    const trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000); // 14-day trial

    // Atomic transaction: create Organization + Trial Subscription + Owner User
    const result = await db.transaction(async (tx) => {
      const [org] = await tx
        .insert(organizations)
        .values({
          name: data.organizationName,
          email: data.organizationEmail.toLowerCase(),
          businessType: data.businessType,
          currency: data.currency,
        })
        .returning();

      await tx.insert(subscriptions).values({
        organizationId: org!.id,
        planId: trialPlan.id,
        status: 'TRIAL',
        trialEndsAt,
      });

      const [owner] = await tx
        .insert(users)
        .values({
          organizationId: org!.id,
          fullName: data.ownerName,
          email: data.ownerEmail.toLowerCase(),
          passwordHash,
          role: 'ORG_OWNER',
        })
        .returning({
          id: users.id,
          organizationId: users.organizationId,
          fullName: users.fullName,
          email: users.email,
          role: users.role,
        });

      return { org: org!, owner: owner! };
    });

    const tokens = await createSessionTokens(
      result.owner,
      req.headers['user-agent'],
      req.ip,
    );

    await logAudit({
      organizationId: result.org.id,
      userId: result.owner.id,
      action: 'ORG_REGISTERED',
      entity: 'organization',
      entityId: result.org.id,
      metadata: { organizationName: result.org.name },
    });

    res.status(201).json({
      success: true,
      data: {
        organization: result.org,
        user: result.owner,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      },
    });
  }),
);

// POST /api/v1/auth/login — Login with failed-attempt tracking (BB-03)
authRouter.post(
  '/login',
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body as z.infer<typeof loginSchema>;
    const normalizedEmail = email.toLowerCase();

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    // Always return the same generic error message (do not reveal whether email exists!)
    if (!user) {
      await logAudit({
        organizationId: null,
        action: 'LOGIN_FAILED',
        entity: 'auth',
        status: 'FAILED',
        metadata: { email: normalizedEmail, reason: 'USER_NOT_FOUND' },
      });
      throw AppError.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
    }

    const isMatch = await verifyPassword(password, user.passwordHash);
    if (!isMatch) {
      await db
        .update(users)
        .set({ failedLoginAttempts: user.failedLoginAttempts + 1 })
        .where(eq(users.id, user.id));

      await logAudit({
        organizationId: user.organizationId,
        userId: user.id,
        action: 'LOGIN_FAILED',
        entity: 'auth',
        status: 'FAILED',
        metadata: { reason: 'WRONG_PASSWORD' },
      });

      throw AppError.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
    }

    if (!user.isActive) {
      throw AppError.forbidden('Your account has been deactivated', 'ACCOUNT_INACTIVE');
    }

    // Reset failed login counter & update lastLoginAt
    await db
      .update(users)
      .set({ failedLoginAttempts: 0, lastLoginAt: new Date() })
      .where(eq(users.id, user.id));

    const tokens = await createSessionTokens(
      user,
      req.headers['user-agent'],
      req.ip,
    );

    await logAudit({
      organizationId: user.organizationId,
      userId: user.id,
      action: 'LOGIN_SUCCESS',
      entity: 'auth',
      entityId: user.id,
    });

    res.status(200).json({
      success: true,
      data: {
        user: {
          id: user.id,
          organizationId: user.organizationId,
          fullName: user.fullName,
          email: user.email,
          role: user.role,
        },
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      },
    });
  }),
);

// POST /api/v1/auth/logout — Revoke current session
authRouter.post(
  '/logout',
  authenticate,
  asyncHandler(async (req, res) => {
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(eq(sessions.id, req.user!.sessionId));

    await logAudit({
      organizationId: req.user!.organizationId,
      userId: req.user!.id,
      action: 'LOGOUT',
      entity: 'auth',
      entityId: req.user!.id,
    });

    res.status(200).json({
      success: true,
      message: 'Logged out successfully',
    });
  }),
);

// GET /api/v1/auth/me — Get current logged-in user
authRouter.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    const [user] = await db
      .select({
        id: users.id,
        organizationId: users.organizationId,
        fullName: users.fullName,
        email: users.email,
        role: users.role,
        isActive: users.isActive,
        lastLoginAt: users.lastLoginAt,
      })
      .from(users)
      .where(eq(users.id, req.user!.id))
      .limit(1);

    res.status(200).json({ success: true, data: user });
  }),
);
