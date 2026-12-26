import {
  jsonb,
  numeric,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth.schema.js';
import { products, warehouses } from './inventory.schema.js';
import { stockpilotSchema } from './pg-schema.js';
import { organizations } from './platform.schema.js';

// 1. FIFO cost layers — one row per purchase receipt batch
// Oldest layer (earliest receivedAt) is consumed first when issuing stock!
export const fifoCostLayers = stockpilotSchema.table('fifo_cost_layers', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id, { onDelete: 'cascade' }),
  warehouseId: uuid('warehouse_id')
    .notNull()
    .references(() => warehouses.id, { onDelete: 'cascade' }),
  originalQty: numeric('original_qty', { precision: 14, scale: 2 }).notNull(),
  remainingQty: numeric('remaining_qty', { precision: 14, scale: 2 }).notNull(),
  unitCost: numeric('unit_cost', { precision: 14, scale: 4 }).notNull(),
  referenceId: uuid('reference_id'), // GRN / adjustment ID
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
});

// 2. Financial COGS & Gross Profit entries (recorded on every sales dispatch)
export const financialEntries = stockpilotSchema.table('financial_entries', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id, { onDelete: 'cascade' }),
  warehouseId: uuid('warehouse_id')
    .notNull()
    .references(() => warehouses.id, { onDelete: 'cascade' }),
  salesOrderId: uuid('sales_order_id'),
  quantity: numeric('quantity', { precision: 14, scale: 2 }).notNull(),
  revenue: numeric('revenue', { precision: 14, scale: 2 }).notNull(),
  fifoCogs: numeric('fifo_cogs', { precision: 14, scale: 2 }).notNull(),
  wacCogs: numeric('wac_cogs', { precision: 14, scale: 2 }).notNull(),
  fifoGrossProfit: numeric('fifo_gross_profit', { precision: 14, scale: 2 }).notNull(),
  wacGrossProfit: numeric('wac_gross_profit', { precision: 14, scale: 2 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// 3. Immutable audit logs for critical inventory & administrative actions
export const auditLogs = stockpilotSchema.table('audit_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id').references(() => organizations.id, {
    onDelete: 'cascade',
  }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  action: text('action').notNull(), // e.g. ORG_REGISTERED, STOCK_ADJUSTED, LOGIN_FAILED
  entity: text('entity').notNull(), // e.g. product, purchase_order, sales_order
  entityId: text('entity_id'),
  status: text('status').notNull().default('SUCCESS'), // SUCCESS | FAILED
  metadata: jsonb('metadata').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
