import { and, asc, desc, eq, gt } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../common/errors/app-errors.js';
import { logAudit } from '../../common/middleware/audit.js';
import { authenticate } from '../../common/middleware/authenticate.js';
import { requirePermission } from '../../common/middleware/authorize.js';
import { requireTenantContext } from '../../common/middleware/tenant-context.js';
import { validateBody } from '../../common/middleware/validate.js';
import { asyncHandler } from '../../common/utils/async-handler.js';
import { roundMoney, roundQty, toDec } from '../../common/utils/decimal.js';
import { db } from '../../db/index.js';
import {
  fifoCostLayers,
  financialEntries,
  products,
  salesOrderItems,
  salesOrders,
  stockBalances,
  stockMovements,
} from '../../db/schema/index.js';
import {
  calculateFifoIssue,
  calculateGrossProfit,
  calculateWacCogs,
} from '../finance/costing.engine.js';

export const salesRouter = Router();

const createSalesOrderSchema = z.object({
  warehouseId: z.string().uuid(),
  customerName: z.string().min(2).max(120),
  notes: z.string().max(300).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        orderedQty: z.coerce.number().positive(),
        unitPrice: z.coerce.number().min(0),
      }),
    )
    .min(1),
});

const fulfillSalesOrderSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        fulfillQty: z.coerce.number().positive(),
      }),
    )
    .min(1),
});

// GET /api/v1/sales/orders
salesRouter.get(
  '/orders',
  authenticate,
  requireTenantContext,
  requirePermission('sales:read'),
  asyncHandler(async (req, res) => {
    const list = await db
      .select()
      .from(salesOrders)
      .where(eq(salesOrders.organizationId, req.tenantId!))
      .orderBy(desc(salesOrders.createdAt));

    res.status(200).json({ success: true, data: list });
  }),
);

// POST /api/v1/sales/orders — Create Sales Order + Concurrency-Safe Stock Reservation!
// Uses PostgreSQL transaction + `.for('update')` row lock so two simultaneous orders
// CANNOT oversell the final available units (BB-06 & Surprise Challenge!).
salesRouter.post(
  '/orders',
  authenticate,
  requireTenantContext,
  requirePermission('sales:write'),
  validateBody(createSalesOrderSchema),
  asyncHandler(async (req, res) => {
    const orgId = req.tenantId!;
    const data = req.body as z.infer<typeof createSalesOrderSchema>;

    let totalAmount = toDec(0);
    for (const item of data.items) {
      totalAmount = totalAmount.plus(toDec(item.orderedQty).mul(toDec(item.unitPrice)));
    }

    const orderNumber = `SO-${Date.now()}`;

    const created = await db.transaction(async (tx) => {
      const [order] = await tx
        .insert(salesOrders)
        .values({
          organizationId: orgId,
          warehouseId: data.warehouseId,
          orderNumber,
          customerName: data.customerName,
          status: 'RESERVED',
          totalAmount: roundMoney(totalAmount),
          notes: data.notes ?? null,
          createdBy: req.user!.id,
        })
        .returning();

      const savedItems = [];

      for (const item of data.items) {
        const orderedQty = toDec(item.orderedQty);

        // Lock the stock balance row so concurrent requests wait safely!
        const [balance] = await tx
          .select()
          .from(stockBalances)
          .where(
            and(
              eq(stockBalances.organizationId, orgId),
              eq(stockBalances.productId, item.productId),
              eq(stockBalances.warehouseId, data.warehouseId),
            ),
          )
          .for('update')
          .limit(1);

        const available = balance ? toDec(balance.availableQty) : toDec(0);

        if (available.lt(orderedQty)) {
          throw AppError.conflict(
            `Insufficient stock for product ${item.productId}. Available: ${roundQty(available)}, Requested: ${roundQty(orderedQty)}`,
            'INSUFFICIENT_STOCK',
          );
        }

        // Move stock from available -> reserved
        await tx
          .update(stockBalances)
          .set({
            availableQty: roundQty(available.minus(orderedQty)),
            reservedQty: roundQty(toDec(balance!.reservedQty).plus(orderedQty)),
            updatedAt: new Date(),
          })
          .where(eq(stockBalances.id, balance!.id));

        const [soItem] = await tx
          .insert(salesOrderItems)
          .values({
            salesOrderId: order!.id,
            productId: item.productId,
            orderedQty: roundQty(orderedQty),
            reservedQty: roundQty(orderedQty),
            fulfilledQty: '0.00',
            backorderQty: '0.00',
            unitPrice: roundMoney(item.unitPrice),
          })
          .returning();

        await tx.insert(stockMovements).values({
          organizationId: orgId,
          productId: item.productId,
          warehouseId: data.warehouseId,
          type: 'SALE_RESERVE',
          quantity: roundQty(orderedQty),
          referenceType: 'SALES_ORDER',
          referenceId: order!.id,
          createdBy: req.user!.id,
        });

        savedItems.push(soItem!);
      }

      return { ...order!, items: savedItems };
    });

    await logAudit({
      organizationId: orgId,
      userId: req.user!.id,
      action: 'SALES_ORDER_CREATED',
      entity: 'sales_order',
      entityId: created.id,
      metadata: { orderNumber, totalAmount: created.totalAmount },
    });

    res.status(201).json({ success: true, data: created });
  }),
);

// POST /api/v1/sales/orders/:id/fulfill — Partial or Full Fulfillment + FIFO & WAC COGS!
salesRouter.post(
  '/orders/:id/fulfill',
  authenticate,
  requireTenantContext,
  requirePermission('sales:write'),
  validateBody(fulfillSalesOrderSchema),
  asyncHandler(async (req, res) => {
    const orgId = req.tenantId!;
    const { items: fulfillInputs } = req.body as z.infer<typeof fulfillSalesOrderSchema>;

    const result = await db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(salesOrders)
        .where(and(eq(salesOrders.id, req.params.id!), eq(salesOrders.organizationId, orgId)))
        .limit(1);

      if (!order) throw AppError.notFound('Sales order not found');
      if (order.status === 'FULFILLED' || order.status === 'CANCELLED') {
        throw AppError.unprocessable(`Cannot fulfill order with status ${order.status}`);
      }

      const orderItems = await tx
        .select()
        .from(salesOrderItems)
        .where(eq(salesOrderItems.salesOrderId, order.id));

      const financialResults = [];

      for (const input of fulfillInputs) {
        const line = orderItems.find((i) => i.productId === input.productId);
        if (!line) throw AppError.badRequest('Product is not in this sales order');

        const fulfillQty = toDec(input.fulfillQty);
        const remainingToFulfill = toDec(line.orderedQty).minus(toDec(line.fulfilledQty));

        if (fulfillQty.gt(remainingToFulfill)) {
          throw AppError.unprocessable(
            `Cannot fulfill ${roundQty(fulfillQty)}. Only ${roundQty(remainingToFulfill)} remaining.`,
            'OVER_FULFILLMENT_NOT_ALLOWED',
          );
        }

        // 1. Lock and deduct reserved stock
        const [balance] = await tx
          .select()
          .from(stockBalances)
          .where(
            and(
              eq(stockBalances.organizationId, orgId),
              eq(stockBalances.productId, input.productId),
              eq(stockBalances.warehouseId, order.warehouseId),
            ),
          )
          .for('update')
          .limit(1);

        if (!balance || toDec(balance.reservedQty).lt(fulfillQty)) {
          throw AppError.conflict('Insufficient reserved stock to fulfill', 'INSUFFICIENT_RESERVED');
        }

        await tx
          .update(stockBalances)
          .set({
            reservedQty: roundQty(toDec(balance.reservedQty).minus(fulfillQty)),
            updatedAt: new Date(),
          })
          .where(eq(stockBalances.id, balance.id));

        // 2. Consume oldest FIFO cost layers (earliest receivedAt first!)
        const layers = await tx
          .select()
          .from(fifoCostLayers)
          .where(
            and(
              eq(fifoCostLayers.organizationId, orgId),
              eq(fifoCostLayers.productId, input.productId),
              eq(fifoCostLayers.warehouseId, order.warehouseId),
              gt(fifoCostLayers.remainingQty, '0'),
            ),
          )
          .orderBy(asc(fifoCostLayers.receivedAt))
          .for('update');

        const fifoResult = calculateFifoIssue(layers, fulfillQty);

        for (const consumed of fifoResult.consumptions) {
          await tx
            .update(fifoCostLayers)
            .set({ remainingQty: consumed.remainingAfter })
            .where(eq(fifoCostLayers.id, consumed.layerId));
        }

        // 3. Calculate WAC COGS & Gross Profit
        const [product] = await tx
          .select({ wacCost: products.wacCost })
          .from(products)
          .where(eq(products.id, input.productId))
          .limit(1);

        const revenue = roundMoney(fulfillQty.mul(toDec(line.unitPrice)));
        const wacCogs = calculateWacCogs(fulfillQty, product!.wacCost);
        const fifoGrossProfit = calculateGrossProfit(revenue, fifoResult.totalCogs);
        const wacGrossProfit = calculateGrossProfit(revenue, wacCogs);

        const [finEntry] = await tx
          .insert(financialEntries)
          .values({
            organizationId: orgId,
            productId: input.productId,
            warehouseId: order.warehouseId,
            salesOrderId: order.id,
            quantity: roundQty(fulfillQty),
            revenue,
            fifoCogs: fifoResult.totalCogs,
            wacCogs,
            fifoGrossProfit,
            wacGrossProfit,
          })
          .returning();

        // 4. Update sales order line fulfilledQty & backorderQty
        const newFulfilled = toDec(line.fulfilledQty).plus(fulfillQty);
        const newBackorder = toDec(line.orderedQty).minus(newFulfilled);
        await tx
          .update(salesOrderItems)
          .set({
            fulfilledQty: roundQty(newFulfilled),
            backorderQty: roundQty(newBackorder.gt(0) ? newBackorder : toDec(0)),
            reservedQty: roundQty(toDec(line.reservedQty).minus(fulfillQty)),
          })
          .where(eq(salesOrderItems.id, line.id));

        // 5. Record dispatch movement
        await tx.insert(stockMovements).values({
          organizationId: orgId,
          productId: input.productId,
          warehouseId: order.warehouseId,
          type: 'SALE_DISPATCH',
          quantity: roundQty(fulfillQty),
          unitCost: product!.wacCost,
          referenceType: 'SALES_ORDER',
          referenceId: order.id,
          createdBy: req.user!.id,
        });

        financialResults.push(finEntry!);
      }

      // 6. Update order status (PARTIALLY_FULFILLED vs FULFILLED)
      const updatedItems = await tx
        .select()
        .from(salesOrderItems)
        .where(eq(salesOrderItems.salesOrderId, order.id));
      const allFulfilled = updatedItems.every((i) =>
        toDec(i.fulfilledQty).gte(toDec(i.orderedQty)),
      );
      const nextStatus = allFulfilled ? 'FULFILLED' : 'PARTIALLY_FULFILLED';

      await tx
        .update(salesOrders)
        .set({ status: nextStatus, updatedAt: new Date() })
        .where(eq(salesOrders.id, order.id));

      return { status: nextStatus, financialEntries: financialResults };
    });

    await logAudit({
      organizationId: orgId,
      userId: req.user!.id,
      action: 'SALES_ORDER_FULFILLED',
      entity: 'sales_order',
      entityId: req.params.id!,
      metadata: { status: result.status },
    });

    res.status(200).json({ success: true, data: result });
  }),
);
