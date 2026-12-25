import {
  boolean,
  date,
  numeric,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth.schema.js';
import { stockpilotSchema } from './pg-schema.js';
import { organizations } from './platform.schema.js';

// Stock movement reasons (audit-friendly inventory ledger)
export const movementTypeEnum = stockpilotSchema.enum('movement_type', [
  'PURCHASE_RECEIPT',
  'SALE_RESERVE',
  'SALE_RELEASE',
  'SALE_DISPATCH',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'TRANSFER_DISCREPANCY',
  'ADJUSTMENT_IN',
  'ADJUSTMENT_OUT',
  'RETURN_RESTOCK',
  'RETURN_DAMAGED',
  'RETURN_QUARANTINE',
  'EXPIRED_MARK',
]);

// 1. Product categories
export const categories = stockpilotSchema.table(
  'categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    parentId: uuid('parent_id'), // Optional subcategory link
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('categories_org_name_idx').on(table.organizationId, table.name),
  ],
);

// 2. Products catalog
export const products = stockpilotSchema.table(
  'products',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id').references(() => categories.id, {
      onDelete: 'set null',
    }),
    sku: text('sku').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    barcode: text('barcode'),
    unit: text('unit').notNull().default('UNIT'), // Base unit (e.g. UNIT, BOX, KG)
    imageUrl: text('image_url'),

    // Pricing & current Weighted Average Cost (WAC)
    costPrice: numeric('cost_price', { precision: 14, scale: 4 }).notNull().default('0'),
    wacCost: numeric('wac_cost', { precision: 14, scale: 4 }).notNull().default('0'),
    sellingPrice: numeric('selling_price', { precision: 14, scale: 2 }).notNull().default('0'),

    // Inventory intelligence thresholds
    minStock: numeric('min_stock', { precision: 14, scale: 2 }).notNull().default('10'),
    maxStock: numeric('max_stock', { precision: 14, scale: 2 }).notNull().default('100'),

    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // SKU must be unique inside one organization (two different orgs can share a SKU!)
    uniqueIndex('products_org_sku_idx').on(table.organizationId, table.sku),
  ],
);

// 3. Warehouses (multiple warehouses per organization)
export const warehouses = stockpilotSchema.table(
  'warehouses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: text('code').notNull(), // e.g. WH-MAIN, WH-BRANCH
    name: text('name').notNull(),
    location: text('location'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('warehouses_org_code_idx').on(table.organizationId, table.code),
  ],
);

// 4. Product batches (for batch number & expiry tracking — BB-08!)
export const productBatches = stockpilotSchema.table(
  'product_batches',
  {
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
    batchNumber: text('batch_number').notNull(),
    expiryDate: date('expiry_date'),
    quantity: numeric('quantity', { precision: 14, scale: 2 }).notNull().default('0'),
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 }).notNull().default('0'),
    isQuarantined: boolean('is_quarantined').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('batches_org_prod_wh_num_idx').on(
      table.organizationId,
      table.productId,
      table.warehouseId,
      table.batchNumber,
    ),
  ],
);

// 5. Stock balances (separate buckets per product + warehouse)
export const stockBalances = stockpilotSchema.table(
  'stock_balances',
  {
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

    availableQty: numeric('available_qty', { precision: 14, scale: 2 }).notNull().default('0'),
    reservedQty: numeric('reserved_qty', { precision: 14, scale: 2 }).notNull().default('0'),
    damagedQty: numeric('damaged_qty', { precision: 14, scale: 2 }).notNull().default('0'),
    quarantinedQty: numeric('quarantined_qty', { precision: 14, scale: 2 }).notNull().default('0'),
    inTransitQty: numeric('in_transit_qty', { precision: 14, scale: 2 }).notNull().default('0'),
    expiredQty: numeric('expired_qty', { precision: 14, scale: 2 }).notNull().default('0'),

    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('stock_balances_org_prod_wh_idx').on(
      table.organizationId,
      table.productId,
      table.warehouseId,
    ),
  ],
);

// 6. Stock movement ledger (immutable history of every stock change)
export const stockMovements = stockpilotSchema.table('stock_movements', {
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
  type: movementTypeEnum('type').notNull(),
  quantity: numeric('quantity', { precision: 14, scale: 2 }).notNull(),
  unitCost: numeric('unit_cost', { precision: 14, scale: 4 }).notNull().default('0'),
  referenceType: text('reference_type'), // e.g. PURCHASE_ORDER, SALES_ORDER, TRANSFER, ADJUSTMENT
  referenceId: uuid('reference_id'),
  note: text('note'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
