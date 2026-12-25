import {
  numeric,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth.schema.js';
import { products, warehouses } from './inventory.schema.js';
import { stockpilotSchema } from './pg-schema.js';
import { organizations } from './platform.schema.js';

export const poStatusEnum = stockpilotSchema.enum('po_status', [
  'ORDERED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CANCELLED',
]);

export const soStatusEnum = stockpilotSchema.enum('so_status', [
  'DRAFT',
  'RESERVED',
  'PARTIALLY_FULFILLED',
  'FULFILLED',
  'CANCELLED',
]);

export const transferStatusEnum = stockpilotSchema.enum('transfer_status', [
  'REQUESTED',
  'APPROVED',
  'DISPATCHED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CANCELLED',
]);

// 1. Suppliers
export const suppliers = stockpilotSchema.table('suppliers', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  contactName: text('contact_name'),
  email: text('email'),
  phone: text('phone'),
  address: text('address'),
  totalPayable: numeric('total_payable', { precision: 14, scale: 2 }).notNull().default('0'),
  totalPaid: numeric('total_paid', { precision: 14, scale: 2 }).notNull().default('0'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// 2. Purchase Orders & Line Items
export const purchaseOrders = stockpilotSchema.table('purchase_orders', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  supplierId: uuid('supplier_id')
    .notNull()
    .references(() => suppliers.id),
  warehouseId: uuid('warehouse_id')
    .notNull()
    .references(() => warehouses.id),
  poNumber: text('po_number').notNull(),
  status: poStatusEnum('status').notNull().default('ORDERED'),
  totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull().default('0'),
  notes: text('notes'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const purchaseOrderItems = stockpilotSchema.table('purchase_order_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  purchaseOrderId: uuid('purchase_order_id')
    .notNull()
    .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id),
  orderedQty: numeric('ordered_qty', { precision: 14, scale: 2 }).notNull(),
  receivedQty: numeric('received_qty', { precision: 14, scale: 2 }).notNull().default('0'),
  unitCost: numeric('unit_cost', { precision: 14, scale: 4 }).notNull(),
});

// 3. Goods Received Notes (GRN) — records each partial or full receipt
export const goodsReceivedNotes = stockpilotSchema.table('goods_received_notes', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  purchaseOrderId: uuid('purchase_order_id')
    .notNull()
    .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
  grnNumber: text('grn_number').notNull(),
  receivedTotalCost: numeric('received_total_cost', { precision: 14, scale: 2 }).notNull(),
  notes: text('notes'),
  receivedBy: uuid('received_by').references(() => users.id, { onDelete: 'set null' }),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
});

// 4. Sales Orders & Line Items
export const salesOrders = stockpilotSchema.table('sales_orders', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  warehouseId: uuid('warehouse_id')
    .notNull()
    .references(() => warehouses.id),
  orderNumber: text('order_number').notNull(),
  customerName: text('customer_name').notNull(),
  status: soStatusEnum('status').notNull().default('DRAFT'),
  totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull().default('0'),
  notes: text('notes'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const salesOrderItems = stockpilotSchema.table('sales_order_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  salesOrderId: uuid('sales_order_id')
    .notNull()
    .references(() => salesOrders.id, { onDelete: 'cascade' }),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id),
  orderedQty: numeric('ordered_qty', { precision: 14, scale: 2 }).notNull(),
  reservedQty: numeric('reserved_qty', { precision: 14, scale: 2 }).notNull().default('0'),
  fulfilledQty: numeric('fulfilled_qty', { precision: 14, scale: 2 }).notNull().default('0'),
  backorderQty: numeric('backorder_qty', { precision: 14, scale: 2 }).notNull().default('0'),
  unitPrice: numeric('unit_price', { precision: 14, scale: 2 }).notNull(),
});

// 5. Inter-Warehouse Transfers
export const stockTransfers = stockpilotSchema.table('stock_transfers', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  fromWarehouseId: uuid('from_warehouse_id')
    .notNull()
    .references(() => warehouses.id),
  toWarehouseId: uuid('to_warehouse_id')
    .notNull()
    .references(() => warehouses.id),
  transferNumber: text('transfer_number').notNull(),
  status: transferStatusEnum('status').notNull().default('REQUESTED'),
  notes: text('notes'),
  requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
  approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const stockTransferItems = stockpilotSchema.table('stock_transfer_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  transferId: uuid('transfer_id')
    .notNull()
    .references(() => stockTransfers.id, { onDelete: 'cascade' }),
  productId: uuid('product_id')
    .notNull()
    .references(() => products.id),
  requestedQty: numeric('requested_qty', { precision: 14, scale: 2 }).notNull(),
  dispatchedQty: numeric('dispatched_qty', { precision: 14, scale: 2 }).notNull().default('0'),
  receivedQty: numeric('received_qty', { precision: 14, scale: 2 }).notNull().default('0'),
  discrepancyQty: numeric('discrepancy_qty', { precision: 14, scale: 2 }).notNull().default('0'),
});
