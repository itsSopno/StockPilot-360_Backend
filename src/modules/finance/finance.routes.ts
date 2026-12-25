import { and, asc, desc, eq, gt } from 'drizzle-orm';
import { Router } from 'express';
import { authenticate } from '../../common/middleware/authenticate.js';
import { requirePermission } from '../../common/middleware/authorize.js';
import { requireTenantContext } from '../../common/middleware/tenant-context.js';
import { asyncHandler } from '../../common/utils/async-handler.js';
import { roundMoney, toDec } from '../../common/utils/decimal.js';
import { db } from '../../db/index.js';
import {
  fifoCostLayers,
  financialEntries,
  products,
  stockBalances,
} from '../../db/schema/index.js';
import { calculateFifoValuation } from './costing.engine.js';

export const financeRouter = Router();

// GET /api/v1/finance/valuation — FIFO vs WAC Inventory Valuation (BB-10!)
financeRouter.get(
  '/valuation',
  authenticate,
  requireTenantContext,
  requirePermission('finance:read'),
  asyncHandler(async (req, res) => {
    const orgId = req.tenantId!;

    const orgProducts = await db
      .select({
        id: products.id,
        sku: products.sku,
        name: products.name,
        wacCost: products.wacCost,
        sellingPrice: products.sellingPrice,
      })
      .from(products)
      .where(eq(products.organizationId, orgId));

    const results = [];
    let grandFifoValue = toDec(0);
    let grandWacValue = toDec(0);

    for (const product of orgProducts) {
      const layers = await db
        .select({
          id: fifoCostLayers.id,
          remainingQty: fifoCostLayers.remainingQty,
          unitCost: fifoCostLayers.unitCost,
          receivedAt: fifoCostLayers.receivedAt,
        })
        .from(fifoCostLayers)
        .where(
          and(
            eq(fifoCostLayers.organizationId, orgId),
            eq(fifoCostLayers.productId, product.id),
            gt(fifoCostLayers.remainingQty, '0'),
          ),
        )
        .orderBy(asc(fifoCostLayers.receivedAt));

      const balances = await db
        .select({
          availableQty: stockBalances.availableQty,
          reservedQty: stockBalances.reservedQty,
        })
        .from(stockBalances)
        .where(
          and(
            eq(stockBalances.organizationId, orgId),
            eq(stockBalances.productId, product.id),
          ),
        );

      let totalQty = toDec(0);
      for (const b of balances) {
        totalQty = totalQty.plus(toDec(b.availableQty)).plus(toDec(b.reservedQty));
      }

      const fifoValue = calculateFifoValuation(layers);
      const wacValue = roundMoney(totalQty.mul(toDec(product.wacCost)));

      grandFifoValue = grandFifoValue.plus(toDec(fifoValue));
      grandWacValue = grandWacValue.plus(toDec(wacValue));

      results.push({
        productId: product.id,
        sku: product.sku,
        name: product.name,
        totalQty: totalQty.toFixed(2),
        wacUnitCost: product.wacCost,
        fifoValuation: fifoValue,
        wacValuation: wacValue,
        activeLayers: layers,
      });
    }

    res.status(200).json({
      success: true,
      data: {
        summary: {
          totalFifoValuation: roundMoney(grandFifoValue),
          totalWacValuation: roundMoney(grandWacValue),
        },
        products: results,
      },
    });
  }),
);

// GET /api/v1/finance/profitability — Revenue, FIFO COGS, WAC COGS & Gross Profit
financeRouter.get(
  '/profitability',
  authenticate,
  requireTenantContext,
  requirePermission('finance:read'),
  asyncHandler(async (req, res) => {
    const entries = await db
      .select()
      .from(financialEntries)
      .where(eq(financialEntries.organizationId, req.tenantId!))
      .orderBy(desc(financialEntries.createdAt))
      .limit(200);

    let totalRevenue = toDec(0);
    let totalFifoCogs = toDec(0);
    let totalWacCogs = toDec(0);

    for (const entry of entries) {
      totalRevenue = totalRevenue.plus(toDec(entry.revenue));
      totalFifoCogs = totalFifoCogs.plus(toDec(entry.fifoCogs));
      totalWacCogs = totalWacCogs.plus(toDec(entry.wacCogs));
    }

    res.status(200).json({
      success: true,
      data: {
        summary: {
          totalRevenue: roundMoney(totalRevenue),
          totalFifoCogs: roundMoney(totalFifoCogs),
          totalWacCogs: roundMoney(totalWacCogs),
          totalFifoGrossProfit: roundMoney(totalRevenue.minus(totalFifoCogs)),
          totalWacGrossProfit: roundMoney(totalRevenue.minus(totalWacCogs)),
        },
        entries,
      },
    });
  }),
);
