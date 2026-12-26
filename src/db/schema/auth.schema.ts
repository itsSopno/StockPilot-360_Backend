import {
  boolean,
  integer,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { stockpilotSchema } from './pg-schema.js';
import { organizations } from './platform.schema.js';

// All suggested roles from PDF Section 4B
export const userRoleEnum = stockpilotSchema.enum('user_role', [
  'SUPER_ADMIN',
  'ORG_OWNER',
  'ORG_ADMIN',
  'INVENTORY_MANAGER',
  'WAREHOUSE_MANAGER',
  'PROCUREMENT_OFFICER',
  'SALES_MANAGER',
  'FINANCE_OFFICER',
  'AUDITOR',
]);

// Users table (organizationId is NULL only for platform SUPER_ADMIN)
export const users = stockpilotSchema.table('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').references(() => organizations.id, {
    onDelete: 'cascade',
  }),
  fullName: text('full_name').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: userRoleEnum('role').notNull().default('ORG_OWNER'),
  isActive: boolean('is_active').notNull().default(true),
  isEmailVerified: boolean('is_email_verified').notNull().default(false),

  // Security: failed login monitoring
  failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Active sessions (for refresh tokens & clean logout/revoke)
export const sessions = stockpilotSchema.table('sessions', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  refreshTokenHash: text('refresh_token_hash').notNull(),
  userAgent: text('user_agent'),
  ipAddress: text('ip_address'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
