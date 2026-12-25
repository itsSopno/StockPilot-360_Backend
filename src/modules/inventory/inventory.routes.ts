import { and, desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../common/errors/app-errors.js';
import { logAudit } from '../../common/middleware/audit.js';
import { authenticate } from '../../common/middleware/authenticate.js';
import { requirePermission } from '../../common/middleware/authorize.js';
import { requireTenantContext } from '../../common/middleware/tenant-context.js';
import { validateBody } from '../../common/middleware/validate.js';
import { asyncHandler } from '../../common/utils/async-handler.js';
import { roundCost, roundQty, toDec } from '../../common/utils/decimal.js';
import { db } from '../../db/index.js';
import {
  productBatches,
  products,
  stockBalances,
  stockMovements,
  warehouses,
} from '../../db/schema/index.js';
import { canDispatchBatch } from './expiry.engine.js';

export const inventoryRouter = Router();

const adjustStockSchema = z.object({
  productId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  bucket: z.enum(['available', 'damaged', 'quarantined', 'expired']).default('available'),
  quantityChange: z.coerce.number().refine((v) => v !== 0, 'quantityChange cannot be 0'),
  unitCost: z.coerce.number().min(0).optional(),
  note: z.string().min(3).max(300),
});

const createBatchSchema = z.object({
  productId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  batchNumber: z.string().min(1).max(60),
  expiryDate: z.string().optional(), // YYYY-MM-DD
  quantity: z.coerce.number().positive(),
  unitCost: z.coerce.number().min(0).default(0),
});

// GET /api/v1/inventory/balances — Stock balances per product & warehouse
inventoryRouter.get(
  '/balances',
  authenticate,
  requireTenantContext,
  requirePermission('inventory:read'),
  asyncHandler(async (req, res) => {
    const rows = await db
      .select({
        id: stockBalances.id,
        productId: stockBalances.productId,
        productName: products.name,
        sku: products.sku,
        warehouseId: stockBalances.warehouseId,
        warehouseName: warehouses.name,
        availableQty: stockBalances.availableQty,
        reservedQty: stockBalances.reservedQty,
        damagedQty: stockBalances.damagedQty,
        quarantinedQty: stockBalances.quarantinedQty,
        inTransitQty: stockBalances.inTransitQty,
        expiredQty: stockBalances.expiredQty,
        updatedAt: stockBalances.updatedAt,
      })
      .from(stockBalances)
      .innerJoin(products, eq(stockBalances.productId, products.id))
      .innerJoin(warehouses, eq(stockBalances.warehouseId, warehouses.id))
      .where(eq(stockBalances.organizationId, req.tenantId!));

    res.status(200).json({ success: true, data: rows });
  }),
);

// GET /api/v1/inventory/movements — Stock movement ledger history
inventoryRouter.get(
  '/movements',
  authenticate,
  requireTenantContext,
  requirePermission('inventory:read'),
  asyncHandler(async (req, res) => {
    const rows = await db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.organizationId, req.tenantId!))
      .orderBy(desc(stockMovements.createdAt))
      .limit(100);

    res.status(200).json({ success: true, data: rows });
  }),
);

// POST /api/v1/inventory/adjust — Manual stock adjustment (BB-12 rejects invalid/negative result!)
inventoryRouter.post(
  '/adjust',
  authenticate,
  requireTenantContext,
  requirePermission('inventory:adjust'),
  validateBody(adjustStockSchema),
  asyncHandler(async (req, res) => {
    const orgId = req.tenantId!;
    const data = req.body as z.infer<typeof adjustStockSchema>;

    const result = await db.transaction(async (tx) => {
      // Confirm product and warehouse belong to this tenant
      const [product] = await tx
        .select({ id: products.id, wacCost: products.wacCost })
        .from(products)
        .where(and(eq(products.id, data.productId), eq(products.organizationId, orgId)))
        .limit(1);
      if (!product) throw AppError.notFound('Product not found in your organization');

      const [warehouse] = await tx
        .select({ id: warehouses.id })
        .from(warehouses)
        .where(and(eq(warehouses.id, data.warehouseId), eq(warehouses.organizationId, orgId)))
        .limit(1);
      if (!warehouse) throw AppError.notFound('Warehouse not found in your organization');

      let [balance] = await tx
        .select()
        .from(stockBalances)
        .where(
          and(
            eq(stockBalances.organizationId, orgId),
            eq(stockBalances.productId, data.productId),
            eq(stockBalances.warehouseId, data.warehouseId),
          ),
        )
        .limit(1);

      if (!balance) {
        [balance] = await tx
          .insert(stockBalances)
          .values({
            organizationId: orgId,
            productId: data.productId,
            warehouseId: data.warehouseId,
          })
          .returning();
      }

      const delta = toDec(data.quantityChange);
      const currentVal =
        data.bucket === 'available'
          ? toDec(balance!.availableQty)
          : data.bucket === 'damaged'
            ? toDec(balance!.damagedQty)
            : data.bucket === 'quarantined'
              ? toDec(balance!.quarantinedQty)
              : toDec(balance!.expiredQty);

      const nextVal = currentVal.plus(delta);
      if (nextVal.lt(0)) {
        throw AppError.unprocessable(
          `Adjustment would make ${data.bucket} stock negative`,
          'INVALID_STOCK_ADJUSTMENT',
        );
      }

      const updateFields =
        data.bucket === 'available'
          ? { availableQty: roundQty(nextVal) }
          : data.bucket === 'damaged'
            ? { damagedQty: roundQty(nextVal) }
            : data.bucket === 'quarantined'
              ? { quarantinedQty: roundQty(nextVal) }
              : { expiredQty: roundQty(nextVal) };

      const [updated] = await tx
        .update(stockBalances)
        .set({ ...updateFields, updatedAt: new Date() })
        .where(eq(stockBalances.id, balance!.id))
        .returning();

      await tx.insert(stockMovements).values({
        organizationId: orgId,
        productId: data.productId,
        warehouseId: data.warehouseId,
        type: delta.gt(0) ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
        quantity: roundQty(delta.abs()),
        unitCost: roundCost(data.unitCost ?? product.wacCost),
        referenceType: 'ADJUSTMENT',
        note: `[${data.bucket}] ${data.note}`,
        createdBy: req.user!.id,
      });

      return updated!;
    });

    await logAudit({
      organizationId: orgId,
      userId: req.user!.id,
      action: 'STOCK_ADJUSTED',
      entity: 'stock_balance',
      entityId: result.id,
      metadata: data,
    });

    res.status(200).json({ success: true, data: result });
  }),
);

// POST /api/v1/inventory/batches — Register a batch with optional expiry date
inventoryRouter.post(
  '/batches',
  authenticate,
  requireTenantContext,
  requirePermission('inventory:adjust'),
  validateBody(createBatchSchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof createBatchSchema>;

    const [batch] = await db
      .insert(productBatches)
      .values({
        organizationId: req.tenantId!,
        productId: data.productId,
        warehouseId: data.warehouseId,
        batchNumber: data.batchNumber,
        expiryDate: data.expiryDate ?? null,
        quantity: roundQty(data.quantity),
        unitCost: roundCost(data.unitCost),
      })
      .returning();

    res.status(201).json({ success: true, data: batch });
  }),
);

// POST /api/v1/inventory/batches/:batchId/check-dispatch — Blocks expired/quarantined batch (BB-08!)
inventoryRouter.post(
  '/batches/:batchId/check-dispatch',
  authenticate,
  requireTenantContext,
  requirePermission('inventory:read'),
  asyncHandler(async (req, res) => {
    const [batch] = await db
      .select()
      .from(productBatches)
      .where(
        and(
          eq(productBatches.id, req.params.batchId!),
          eq(productBatches.organizationId, req.tenantId!),
        ),
      )
      .limit(1);

    if (!batch) throw AppError.notFound('Batch not found');

    const check = canDispatchBatch({
      expiryDate: batch.expiryDate,
      isQuarantined: batch.isQuarantined,
    });

    if (!check.allowed) {
      throw AppError.unprocessable(check.reason!, 'BATCH_DISPATCH_BLOCKED');
    }

    res.status(200).json({
      success: true,
      data: { allowed: true, batchNumber: batch.batchNumber, expiryDate: batch.expiryDate },
    });
  }),
);
