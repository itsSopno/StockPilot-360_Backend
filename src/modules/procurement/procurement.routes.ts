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
import { roundCost, roundMoney, roundQty, toDec } from '../../common/utils/decimal.js';
import { db } from '../../db/index.js';
import {
  fifoCostLayers,
  goodsReceivedNotes,
  products,
  purchaseOrderItems,
  purchaseOrders,
  stockBalances,
  stockMovements,
  suppliers,
} from '../../db/schema/index.js';
import { calculateNewWac } from '../finance/costing.engine.js';

export const procurementRouter = Router();

const createSupplierSchema = z.object({
  name: z.string().min(2).max(120),
  contactName: z.string().max(120).optional(),
  email: z.string().email().optional(),
  phone: z.string().max(40).optional(),
  address: z.string().max(300).optional(),
});

const createPoSchema = z.object({
  supplierId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  notes: z.string().max(300).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        orderedQty: z.coerce.number().positive(),
        unitCost: z.coerce.number().min(0),
      }),
    )
    .min(1),
});

const receivePoSchema = z.object({
  notes: z.string().max(300).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        receiveQty: z.coerce.number().positive(),
      }),
    )
    .min(1),
});

// GET /api/v1/procurement/suppliers
procurementRouter.get(
  '/suppliers',
  authenticate,
  requireTenantContext,
  requirePermission('procurement:read'),
  asyncHandler(async (req, res) => {
    const list = await db
      .select()
      .from(suppliers)
      .where(eq(suppliers.organizationId, req.tenantId!));
    res.status(200).json({ success: true, data: list });
  }),
);

// POST /api/v1/procurement/suppliers
procurementRouter.post(
  '/suppliers',
  authenticate,
  requireTenantContext,
  requirePermission('procurement:write'),
  validateBody(createSupplierSchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof createSupplierSchema>;
    const [created] = await db
      .insert(suppliers)
      .values({
        organizationId: req.tenantId!,
        name: data.name,
        contactName: data.contactName ?? null,
        email: data.email ?? null,
        phone: data.phone ?? null,
        address: data.address ?? null,
      })
      .returning();

    res.status(201).json({ success: true, data: created });
  }),
);

// GET /api/v1/procurement/purchase-orders
procurementRouter.get(
  '/purchase-orders',
  authenticate,
  requireTenantContext,
  requirePermission('procurement:read'),
  asyncHandler(async (req, res) => {
    const list = await db
      .select()
      .from(purchaseOrders)
      .where(eq(purchaseOrders.organizationId, req.tenantId!))
      .orderBy(desc(purchaseOrders.createdAt));
    res.status(200).json({ success: true, data: list });
  }),
);

// POST /api/v1/procurement/purchase-orders
procurementRouter.post(
  '/purchase-orders',
  authenticate,
  requireTenantContext,
  requirePermission('procurement:write'),
  validateBody(createPoSchema),
  asyncHandler(async (req, res) => {
    const orgId = req.tenantId!;
    const data = req.body as z.infer<typeof createPoSchema>;

    let total = toDec(0);
    for (const item of data.items) {
      total = total.plus(toDec(item.orderedQty).mul(toDec(item.unitCost)));
    }

    const poNumber = `PO-${Date.now()}`;

    const created = await db.transaction(async (tx) => {
      const [po] = await tx
        .insert(purchaseOrders)
        .values({
          organizationId: orgId,
          supplierId: data.supplierId,
          warehouseId: data.warehouseId,
          poNumber,
          status: 'ORDERED',
          totalAmount: roundMoney(total),
          notes: data.notes ?? null,
          createdBy: req.user!.id,
        })
        .returning();

      const items = await tx
        .insert(purchaseOrderItems)
        .values(
          data.items.map((item) => ({
            purchaseOrderId: po!.id,
            productId: item.productId,
            orderedQty: roundQty(item.orderedQty),
            unitCost: roundCost(item.unitCost),
          })),
        )
        .returning();

      return { ...po!, items };
    });

    await logAudit({
      organizationId: orgId,
      userId: req.user!.id,
      action: 'PO_CREATED',
      entity: 'purchase_order',
      entityId: created.id,
      metadata: { poNumber, totalAmount: created.totalAmount },
    });

    res.status(201).json({ success: true, data: created });
  }),
);

// POST /api/v1/procurement/purchase-orders/:id/receive — Partial or Full GRN (BB-05!)
// Automatically updates: stockBalances, FIFO cost layers, WAC cost, supplier payable & movement ledger!
procurementRouter.post(
  '/purchase-orders/:id/receive',
  authenticate,
  requireTenantContext,
  requirePermission('procurement:write'),
  validateBody(receivePoSchema),
  asyncHandler(async (req, res) => {
    const orgId = req.tenantId!;
    const { items: receiveInputs, notes } = req.body as z.infer<typeof receivePoSchema>;

    const result = await db.transaction(async (tx) => {
      const [po] = await tx
        .select()
        .from(purchaseOrders)
        .where(
          and(eq(purchaseOrders.id, req.params.id!), eq(purchaseOrders.organizationId, orgId)),
        )
        .limit(1);

      if (!po) throw AppError.notFound('Purchase order not found');
      if (po.status === 'RECEIVED' || po.status === 'CANCELLED') {
        throw AppError.unprocessable(`Cannot receive PO with status ${po.status}`);
      }

      const poItems = await tx
        .select()
        .from(purchaseOrderItems)
        .where(eq(purchaseOrderItems.purchaseOrderId, po.id));

      let receivedTotalCost = toDec(0);

      for (const input of receiveInputs) {
        const line = poItems.find((i) => i.productId === input.productId);
        if (!line) throw AppError.badRequest('Product is not in this purchase order');

        const remaining = toDec(line.orderedQty).minus(toDec(line.receivedQty));
        const receiveQty = toDec(input.receiveQty);

        if (receiveQty.gt(remaining)) {
          throw AppError.unprocessable(
            `Cannot receive ${roundQty(receiveQty)} units. Only ${roundQty(remaining)} remaining on this PO.`,
            'OVER_RECEIVING_NOT_ALLOWED',
          );
        }

        const unitCost = toDec(line.unitCost);
        receivedTotalCost = receivedTotalCost.plus(receiveQty.mul(unitCost));

        // 1. Update PO line item receivedQty
        await tx
          .update(purchaseOrderItems)
          .set({ receivedQty: roundQty(toDec(line.receivedQty).plus(receiveQty)) })
          .where(eq(purchaseOrderItems.id, line.id));

        // 2. Get current total stock across org for accurate WAC recalculation
        const existingBalances = await tx
          .select({ availableQty: stockBalances.availableQty })
          .from(stockBalances)
          .where(
            and(
              eq(stockBalances.organizationId, orgId),
              eq(stockBalances.productId, input.productId),
            ),
          );
        let totalExistingQty = toDec(0);
        for (const b of existingBalances) {
          totalExistingQty = totalExistingQty.plus(toDec(b.availableQty));
        }

        const [product] = await tx
          .select({ id: products.id, wacCost: products.wacCost })
          .from(products)
          .where(eq(products.id, input.productId))
          .limit(1);

        const newWac = calculateNewWac(
          totalExistingQty,
          product!.wacCost,
          receiveQty,
          unitCost,
        );

        await tx
          .update(products)
          .set({ wacCost: newWac, costPrice: roundCost(unitCost), updatedAt: new Date() })
          .where(eq(products.id, input.productId));

        // 3. Add received quantity to warehouse stock balance
        let [balance] = await tx
          .select()
          .from(stockBalances)
          .where(
            and(
              eq(stockBalances.organizationId, orgId),
              eq(stockBalances.productId, input.productId),
              eq(stockBalances.warehouseId, po.warehouseId),
            ),
          )
          .limit(1);

        if (!balance) {
          [balance] = await tx
            .insert(stockBalances)
            .values({
              organizationId: orgId,
              productId: input.productId,
              warehouseId: po.warehouseId,
            })
            .returning();
        }

        await tx
          .update(stockBalances)
          .set({
            availableQty: roundQty(toDec(balance!.availableQty).plus(receiveQty)),
            updatedAt: new Date(),
          })
          .where(eq(stockBalances.id, balance!.id));

        // 4. Create new FIFO cost layer
        await tx.insert(fifoCostLayers).values({
          organizationId: orgId,
          productId: input.productId,
          warehouseId: po.warehouseId,
          originalQty: roundQty(receiveQty),
          remainingQty: roundQty(receiveQty),
          unitCost: roundCost(unitCost),
          referenceId: po.id,
        });

        // 5. Record stock movement ledger entry
        await tx.insert(stockMovements).values({
          organizationId: orgId,
          productId: input.productId,
          warehouseId: po.warehouseId,
          type: 'PURCHASE_RECEIPT',
          quantity: roundQty(receiveQty),
          unitCost: roundCost(unitCost),
          referenceType: 'PURCHASE_ORDER',
          referenceId: po.id,
          note: notes ?? `GRN for ${po.poNumber}`,
          createdBy: req.user!.id,
        });
      }

      // 6. Determine updated PO status (PARTIALLY_RECEIVED vs RECEIVED)
      const updatedItems = await tx
        .select()
        .from(purchaseOrderItems)
        .where(eq(purchaseOrderItems.purchaseOrderId, po.id));
      const allReceived = updatedItems.every((i) =>
        toDec(i.receivedQty).gte(toDec(i.orderedQty)),
      );
      const nextStatus = allReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED';

      await tx
        .update(purchaseOrders)
        .set({ status: nextStatus, updatedAt: new Date() })
        .where(eq(purchaseOrders.id, po.id));

      // 7. Create Goods Received Note (GRN)
      const [grn] = await tx
        .insert(goodsReceivedNotes)
        .values({
          organizationId: orgId,
          purchaseOrderId: po.id,
          grnNumber: `GRN-${Date.now()}`,
          receivedTotalCost: roundMoney(receivedTotalCost),
          notes: notes ?? null,
          receivedBy: req.user!.id,
        })
        .returning();

      // 8. Increase supplier payable balance
      const [supplier] = await tx
        .select({ id: suppliers.id, totalPayable: suppliers.totalPayable })
        .from(suppliers)
        .where(eq(suppliers.id, po.supplierId))
        .limit(1);

      if (supplier) {
        await tx
          .update(suppliers)
          .set({
            totalPayable: roundMoney(toDec(supplier.totalPayable).plus(receivedTotalCost)),
          })
          .where(eq(suppliers.id, supplier.id));
      }

      return { poStatus: nextStatus, grn: grn! };
    });

    await logAudit({
      organizationId: orgId,
      userId: req.user!.id,
      action: 'GRN_RECEIVED',
      entity: 'purchase_order',
      entityId: req.params.id!,
      metadata: { poStatus: result.poStatus, grnNumber: result.grn.grnNumber },
    });

    res.status(200).json({ success: true, data: result });
  }),
);
