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
import { roundQty, toDec } from '../../common/utils/decimal.js';
import { db } from '../../db/index.js';
import {
  stockBalances,
  stockMovements,
  stockTransferItems,
  stockTransfers,
} from '../../db/schema/index.js';

export const transfersRouter = Router();

const createTransferSchema = z.object({
  fromWarehouseId: z.string().uuid(),
  toWarehouseId: z.string().uuid(),
  notes: z.string().max(300).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.coerce.number().positive(),
      }),
    )
    .min(1),
});

const receiveTransferSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        receivedQty: z.coerce.number().min(0),
      }),
    )
    .min(1),
});

// GET /api/v1/transfers
transfersRouter.get(
  '/',
  authenticate,
  requireTenantContext,
  requirePermission('transfers:read'),
  asyncHandler(async (req, res) => {
    const list = await db
      .select()
      .from(stockTransfers)
      .where(eq(stockTransfers.organizationId, req.tenantId!))
      .orderBy(desc(stockTransfers.createdAt));
    res.status(200).json({ success: true, data: list });
  }),
);

// POST /api/v1/transfers — Step 1: Request transfer
transfersRouter.post(
  '/',
  authenticate,
  requireTenantContext,
  requirePermission('transfers:write'),
  validateBody(createTransferSchema),
  asyncHandler(async (req, res) => {
    const orgId = req.tenantId!;
    const data = req.body as z.infer<typeof createTransferSchema>;

    if (data.fromWarehouseId === data.toWarehouseId) {
      throw AppError.badRequest(
        'Source and destination warehouses must be different',
        'SAME_WAREHOUSE_TRANSFER',
      );
    }

    const transferNumber = `TRF-${Date.now()}`;

    const created = await db.transaction(async (tx) => {
      const [transfer] = await tx
        .insert(stockTransfers)
        .values({
          organizationId: orgId,
          fromWarehouseId: data.fromWarehouseId,
          toWarehouseId: data.toWarehouseId,
          transferNumber,
          status: 'REQUESTED',
          notes: data.notes ?? null,
          requestedBy: req.user!.id,
        })
        .returning();

      const items = await tx
        .insert(stockTransferItems)
        .values(
          data.items.map((item) => ({
            transferId: transfer!.id,
            productId: item.productId,
            requestedQty: roundQty(item.quantity),
          })),
        )
        .returning();

      return { ...transfer!, items };
    });

    await logAudit({
      organizationId: orgId,
      userId: req.user!.id,
      action: 'TRANSFER_REQUESTED',
      entity: 'stock_transfer',
      entityId: created.id,
      metadata: { transferNumber },
    });

    res.status(201).json({ success: true, data: created });
  }),
);

// POST /api/v1/transfers/:id/approve — Step 2: Approve transfer
transfersRouter.post(
  '/:id/approve',
  authenticate,
  requireTenantContext,
  requirePermission('transfers:approve'),
  asyncHandler(async (req, res) => {
    const [updated] = await db
      .update(stockTransfers)
      .set({ status: 'APPROVED', approvedBy: req.user!.id, updatedAt: new Date() })
      .where(
        and(
          eq(stockTransfers.id, req.params.id!),
          eq(stockTransfers.organizationId, req.tenantId!),
          eq(stockTransfers.status, 'REQUESTED'),
        ),
      )
      .returning();

    if (!updated) {
      throw AppError.notFound('Transfer not found or not in REQUESTED state');
    }

    res.status(200).json({ success: true, data: updated });
  }),
);

// POST /api/v1/transfers/:id/dispatch — Step 3: Move stock from available -> in-transit
transfersRouter.post(
  '/:id/dispatch',
  authenticate,
  requireTenantContext,
  requirePermission('transfers:write'),
  asyncHandler(async (req, res) => {
    const orgId = req.tenantId!;

    const updated = await db.transaction(async (tx) => {
      const [transfer] = await tx
        .select()
        .from(stockTransfers)
        .where(
          and(
            eq(stockTransfers.id, req.params.id!),
            eq(stockTransfers.organizationId, orgId),
            eq(stockTransfers.status, 'APPROVED'),
          ),
        )
        .limit(1);

      if (!transfer) {
        throw AppError.notFound('Transfer not found or must be APPROVED before dispatch');
      }

      const items = await tx
        .select()
        .from(stockTransferItems)
        .where(eq(stockTransferItems.transferId, transfer.id));

      for (const item of items) {
        const qty = toDec(item.requestedQty);
        const [src] = await tx
          .select()
          .from(stockBalances)
          .where(
            and(
              eq(stockBalances.organizationId, orgId),
              eq(stockBalances.productId, item.productId),
              eq(stockBalances.warehouseId, transfer.fromWarehouseId),
            ),
          )
          .limit(1);

        if (!src || toDec(src.availableQty).lt(qty)) {
          throw AppError.conflict(
            'Insufficient available stock in source warehouse to dispatch transfer',
            'INSUFFICIENT_STOCK',
          );
        }

        await tx
          .update(stockBalances)
          .set({
            availableQty: roundQty(toDec(src.availableQty).minus(qty)),
            inTransitQty: roundQty(toDec(src.inTransitQty).plus(qty)),
            updatedAt: new Date(),
          })
          .where(eq(stockBalances.id, src.id));

        await tx
          .update(stockTransferItems)
          .set({ dispatchedQty: roundQty(qty) })
          .where(eq(stockTransferItems.id, item.id));

        await tx.insert(stockMovements).values({
          organizationId: orgId,
          productId: item.productId,
          warehouseId: transfer.fromWarehouseId,
          type: 'TRANSFER_OUT',
          quantity: roundQty(qty),
          referenceType: 'TRANSFER',
          referenceId: transfer.id,
          createdBy: req.user!.id,
        });
      }

      const [dispatched] = await tx
        .update(stockTransfers)
        .set({ status: 'DISPATCHED', updatedAt: new Date() })
        .where(eq(stockTransfers.id, transfer.id))
        .returning();

      return dispatched!;
    });

    res.status(200).json({ success: true, data: updated });
  }),
);

// POST /api/v1/transfers/:id/receive — Step 4: Partial/full receipt & discrepancy tracking
transfersRouter.post(
  '/:id/receive',
  authenticate,
  requireTenantContext,
  requirePermission('transfers:write'),
  validateBody(receiveTransferSchema),
  asyncHandler(async (req, res) => {
    const orgId = req.tenantId!;
    const { items: receiveInputs } = req.body as z.infer<typeof receiveTransferSchema>;

    const result = await db.transaction(async (tx) => {
      const [transfer] = await tx
        .select()
        .from(stockTransfers)
        .where(
          and(
            eq(stockTransfers.id, req.params.id!),
            eq(stockTransfers.organizationId, orgId),
            eq(stockTransfers.status, 'DISPATCHED'),
          ),
        )
        .limit(1);

      if (!transfer) {
        throw AppError.notFound('Transfer not found or must be DISPATCHED before receipt');
      }

      const transferItems = await tx
        .select()
        .from(stockTransferItems)
        .where(eq(stockTransferItems.transferId, transfer.id));

      for (const input of receiveInputs) {
        const line = transferItems.find((i) => i.productId === input.productId);
        if (!line) throw AppError.badRequest('Product not part of this transfer');

        const dispatched = toDec(line.dispatchedQty);
        const received = toDec(input.receivedQty);
        if (received.gt(dispatched)) {
          throw AppError.badRequest('Received quantity cannot exceed dispatched quantity');
        }

        const discrepancy = dispatched.minus(received);

        // Deduct from source warehouse in-transit bucket
        const [src] = await tx
          .select()
          .from(stockBalances)
          .where(
            and(
              eq(stockBalances.organizationId, orgId),
              eq(stockBalances.productId, input.productId),
              eq(stockBalances.warehouseId, transfer.fromWarehouseId),
            ),
          )
          .limit(1);

        if (src) {
          await tx
            .update(stockBalances)
            .set({
              inTransitQty: roundQty(toDec(src.inTransitQty).minus(dispatched)),
              updatedAt: new Date(),
            })
            .where(eq(stockBalances.id, src.id));
        }

        // Add received quantity to destination warehouse available bucket
        let [dest] = await tx
          .select()
          .from(stockBalances)
          .where(
            and(
              eq(stockBalances.organizationId, orgId),
              eq(stockBalances.productId, input.productId),
              eq(stockBalances.warehouseId, transfer.toWarehouseId),
            ),
          )
          .limit(1);

        if (!dest) {
          [dest] = await tx
            .insert(stockBalances)
            .values({
              organizationId: orgId,
              productId: input.productId,
              warehouseId: transfer.toWarehouseId,
            })
            .returning();
        }

        await tx
          .update(stockBalances)
          .set({
            availableQty: roundQty(toDec(dest!.availableQty).plus(received)),
            updatedAt: new Date(),
          })
          .where(eq(stockBalances.id, dest!.id));

        await tx
          .update(stockTransferItems)
          .set({
            receivedQty: roundQty(received),
            discrepancyQty: roundQty(discrepancy),
          })
          .where(eq(stockTransferItems.id, line.id));

        await tx.insert(stockMovements).values({
          organizationId: orgId,
          productId: input.productId,
          warehouseId: transfer.toWarehouseId,
          type: 'TRANSFER_IN',
          quantity: roundQty(received),
          referenceType: 'TRANSFER',
          referenceId: transfer.id,
          note: discrepancy.gt(0)
            ? `Received with discrepancy of ${roundQty(discrepancy)}`
            : 'Full transfer received',
          createdBy: req.user!.id,
        });
      }

      const [updated] = await tx
        .update(stockTransfers)
        .set({ status: 'RECEIVED', updatedAt: new Date() })
        .where(eq(stockTransfers.id, transfer.id))
        .returning();

      return updated!;
    });

    await logAudit({
      organizationId: orgId,
      userId: req.user!.id,
      action: 'TRANSFER_RECEIVED',
      entity: 'stock_transfer',
      entityId: result.id,
    });

    res.status(200).json({ success: true, data: result });
  }),
);
