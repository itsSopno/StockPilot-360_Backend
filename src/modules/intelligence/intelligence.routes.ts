import { and, eq, gt, inArray } from 'drizzle-orm';
import { Router } from 'express';
import { authenticate } from '../../common/middleware/authenticate.js';
import { requirePermission } from '../../common/middleware/authorize.js';
import { requireTenantContext } from '../../common/middleware/tenant-context.js';
import { asyncHandler } from '../../common/utils/async-handler.js';
import { roundMoney, toDec } from '../../common/utils/decimal.js';
import { db } from '../../db/index.js';
import {
  fifoCostLayers,
  productBatches,
  products,
  purchaseOrderItems,
  purchaseOrders,
  stockBalances,
} from '../../db/schema/index.js';
import { getDaysUntilExpiry, isBatchExpired, isBatchNearExpiry } from '../inventory/expiry.engine.js';
import { calculateReorderSuggestion, getStockAgeBucket } from './intelligence.engine.js';

export const intelligenceRouter = Router();

// GET /api/v1/intelligence/reorder-suggestions — Low-stock alerts & reorder quantities (BB-07!)
intelligenceRouter.get(
  '/reorder-suggestions',
  authenticate,
  requireTenantContext,
  requirePermission('intelligence:read'),
  asyncHandler(async (req, res) => {
    const orgId = req.tenantId!;

    const orgProducts = await db
      .select()
      .from(products)
      .where(eq(products.organizationId, orgId));

    const balances = await db
      .select()
      .from(stockBalances)
      .where(eq(stockBalances.organizationId, orgId));

    // Pending PO quantities (ordered - received)
    const openPos = await db
      .select({ id: purchaseOrders.id })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.organizationId, orgId),
          inArray(purchaseOrders.status, ['ORDERED', 'PARTIALLY_RECEIVED']),
        ),
      );

    const pendingByProduct = new Map<string, number>();
    if (openPos.length > 0) {
      const poIds = openPos.map((p) => p.id);
      const poItems = await db
        .select()
        .from(purchaseOrderItems)
        .where(inArray(purchaseOrderItems.purchaseOrderId, poIds));

      for (const item of poItems) {
        const remaining = toDec(item.orderedQty).minus(toDec(item.receivedQty)).toNumber();
        if (remaining > 0) {
          pendingByProduct.set(
            item.productId,
            (pendingByProduct.get(item.productId) ?? 0) + remaining,
          );
        }
      }
    }

    const suggestions = [];
    for (const product of orgProducts) {
      let availableQty = toDec(0);
      for (const b of balances.filter((x) => x.productId === product.id)) {
        availableQty = availableQty.plus(toDec(b.availableQty));
      }

      const result = calculateReorderSuggestion({
        availableQty,
        pendingPoQty: pendingByProduct.get(product.id) ?? 0,
        minStock: product.minStock,
        maxStock: product.maxStock,
      });

      suggestions.push({
        productId: product.id,
        sku: product.sku,
        name: product.name,
        ...result,
      });
    }

    res.status(200).json({
      success: true,
      data: {
        lowStockCount: suggestions.filter((s) => s.needsReorder).length,
        items: suggestions,
      },
    });
  }),
);

// GET /api/v1/intelligence/expiry — Expired & near-expiry batches
intelligenceRouter.get(
  '/expiry',
  authenticate,
  requireTenantContext,
  requirePermission('intelligence:read'),
  asyncHandler(async (req, res) => {
    const thresholdDays = Number(req.query.days ?? 30);

    const batches = await db
      .select()
      .from(productBatches)
      .where(eq(productBatches.organizationId, req.tenantId!));

    const expired = [];
    const nearExpiry = [];

    for (const batch of batches) {
      const daysLeft = getDaysUntilExpiry(batch.expiryDate);
      const value = roundMoney(toDec(batch.quantity).mul(toDec(batch.unitCost)));

      if (isBatchExpired(batch.expiryDate)) {
        expired.push({ ...batch, daysUntilExpiry: daysLeft, value });
      } else if (isBatchNearExpiry(batch.expiryDate, thresholdDays)) {
        nearExpiry.push({ ...batch, daysUntilExpiry: daysLeft, value });
      }
    }

    res.status(200).json({
      success: true,
      data: { thresholdDays, expired, nearExpiry },
    });
  }),
);

// GET /api/v1/intelligence/aging — Stock aging buckets (0-30, 31-60, 61-90, 91-180, 180+)
intelligenceRouter.get(
  '/aging',
  authenticate,
  requireTenantContext,
  requirePermission('intelligence:read'),
  asyncHandler(async (req, res) => {
    const layers = await db
      .select()
      .from(fifoCostLayers)
      .where(
        and(
          eq(fifoCostLayers.organizationId, req.tenantId!),
          gt(fifoCostLayers.remainingQty, '0'),
        ),
      );

    const buckets = {
      '0-30': { qty: toDec(0), value: toDec(0) },
      '31-60': { qty: toDec(0), value: toDec(0) },
      '61-90': { qty: toDec(0), value: toDec(0) },
      '91-180': { qty: toDec(0), value: toDec(0) },
      '180+': { qty: toDec(0), value: toDec(0) },
    };

    for (const layer of layers) {
      const bucket = getStockAgeBucket(layer.receivedAt);
      const qty = toDec(layer.remainingQty);
      buckets[bucket].qty = buckets[bucket].qty.plus(qty);
      buckets[bucket].value = buckets[bucket].value.plus(qty.mul(toDec(layer.unitCost)));
    }

    res.status(200).json({
      success: true,
      data: {
        '0-30': { qty: buckets['0-30'].qty.toFixed(2), value: roundMoney(buckets['0-30'].value) },
        '31-60': { qty: buckets['31-60'].qty.toFixed(2), value: roundMoney(buckets['31-60'].value) },
        '61-90': { qty: buckets['61-90'].qty.toFixed(2), value: roundMoney(buckets['61-90'].value) },
        '91-180': { qty: buckets['91-180'].qty.toFixed(2), value: roundMoney(buckets['91-180'].value) },
        '180+': { qty: buckets['180+'].qty.toFixed(2), value: roundMoney(buckets['180+'].value) },
      },
    });
  }),
);
