import {
  boolean,
  integer,
  numeric,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { stockpilotSchema } from './pg-schema.js';

// Organization lifecycle: ACTIVE -> SUSPENDED -> ACTIVE (reactivated)
export const orgStatusEnum = stockpilotSchema.enum('org_status', ['ACTIVE', 'SUSPENDED']);

// Subscription lifecycle: TRIAL -> ACTIVE -> EXPIRED / CANCELLED
export const subscriptionStatusEnum = stockpilotSchema.enum('subscription_status', [
  'TRIAL',
  'ACTIVE',
  'EXPIRED',
  'CANCELLED',
]);

// 1. Subscription plans (global table — shared across all tenants)
export const plans = stockpilotSchema.table('plans', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: text('code').notNull().unique(), // e.g. FREE_TRIAL, STARTER, PRO
  name: text('name').notNull(),
  monthlyPrice: numeric('monthly_price', { precision: 12, scale: 2 }).notNull().default('0'),
  maxUsers: integer('max_users').notNull(),
  maxWarehouses: integer('max_warehouses').notNull(),
  maxProducts: integer('max_products').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// 2. Organizations (each organization = one isolated tenant!)
export const organizations = stockpilotSchema.table('organizations', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(), // BB-02: prevents duplicate org email
  businessType: text('business_type').notNull().default('RETAIL'),
  status: orgStatusEnum('status').notNull().default('ACTIVE'),

  // Organization-specific settings
  currency: text('currency').notNull().default('BDT'),
  timezone: text('timezone').notNull().default('Asia/Dhaka'),
  dateFormat: text('date_format').notNull().default('YYYY-MM-DD'),
  taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0'),
  defaultUnit: text('default_unit').notNull().default('UNIT'),

  // Branding
  logoUrl: text('logo_url'),
  brandColor: text('brand_color').notNull().default('#2563eb'),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// 3. Subscriptions (one active subscription record per organization)
export const subscriptions = stockpilotSchema.table('subscriptions', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .unique()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  planId: uuid('plan_id')
    .notNull()
    .references(() => plans.id),
  status: subscriptionStatusEnum('status').notNull().default('TRIAL'),
  trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
  currentPeriodStart: timestamp('current_period_start', { withTimezone: true })
    .notNull()
    .defaultNow(),
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
