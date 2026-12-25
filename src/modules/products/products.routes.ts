import { and, count, eq, ilike, or } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../common/errors/app-errors.js';
import { logAudit } from '../../common/middleware/audit.js';
import { authenticate } from '../../common/middleware/authenticate.js';
import { requirePermission } from '../../common/middleware/authorize.js';
import { requireTenantContext } from '../../common/middleware/tenant-context.js';
import { validateBody } from '../../common/middleware/validate.js';
import { asyncHandler } from '../../common/utils/async-handler.js';
import { roundCost, roundMoney, roundQty } from '../../common/utils/decimal.js';
import { getPagination } from '../../common/utils/pagination.js';
import { db } from '../../db/index.js';
import { categories, products } from '../../db/schema/index.js';
import { enforcePlanLimit } from '../subscriptions/plan-limit.service.js';

export const productsRouter = Router();

const createCategorySchema = z.object({
  name: z.string().min(2).max(80),
  parentId: z.string().uuid().optional(),
});

const createProductSchema = z.object({
  categoryId: z.string().uuid().optional(),
  sku: z.string().min(2).max(60),
  name: z.string().min(2).max(160),
  description: z.string().max(1000).optional(),
  barcode: z.string().max(80).optional(),
  unit: z.string().min(1).max(20).default('UNIT'),
  costPrice: z.coerce.number().min(0).default(0),
  sellingPrice: z.coerce.number().min(0).default(0),
  minStock: z.coerce.number().min(0).default(10),
  maxStock: z.coerce.number().min(0).default(100),
});

// GET /api/v1/products/categories
productsRouter.get(
  '/categories',
  authenticate,
  requireTenantContext,
  requirePermission('products:read'),
  asyncHandler(async (req, res) => {
    const list = await db
      .select()
      .from(categories)
      .where(eq(categories.organizationId, req.tenantId!));
    res.status(200).json({ success: true, data: list });
  }),
);

// POST /api/v1/products/categories
productsRouter.post(
  '/categories',
  authenticate,
  requireTenantContext,
  requirePermission('products:write'),
  validateBody(createCategorySchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof createCategorySchema>;
    const [created] = await db
      .insert(categories)
      .values({
        organizationId: req.tenantId!,
        name: data.name,
        parentId: data.parentId ?? null,
      })
      .returning();

    res.status(201).json({ success: true, data: created });
  }),
);

// GET /api/v1/products — Search + Pagination (BB-11 returns clean empty array!)
productsRouter.get(
  '/',
  authenticate,
  requireTenantContext,
  requirePermission('products:read'),
  asyncHandler(async (req, res) => {
    const { page, limit, offset } = getPagination(req.query as Record<string, unknown>);
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const whereClause = search
      ? and(
          eq(products.organizationId, req.tenantId!),
          or(
            ilike(products.name, `%${search}%`),
            ilike(products.sku, `%${search}%`),
            ilike(products.barcode, `%${search}%`),
          ),
        )
      : eq(products.organizationId, req.tenantId!);

    const items = await db
      .select()
      .from(products)
      .where(whereClause)
      .limit(limit)
      .offset(offset);

    const [totalRow] = await db
      .select({ value: count() })
      .from(products)
      .where(whereClause);

    res.status(200).json({
      success: true,
      data: items,
      pagination: {
        page,
        limit,
        total: Number(totalRow?.value ?? 0),
      },
    });
  }),
);

// GET /api/v1/products/:id — Strictly tenant-scoped (BB-13!)
productsRouter.get(
  '/:id',
  authenticate,
  requireTenantContext,
  requirePermission('products:read'),
  asyncHandler(async (req, res) => {
    const [product] = await db
      .select()
      .from(products)
      .where(
        and(eq(products.id, req.params.id!), eq(products.organizationId, req.tenantId!)),
      )
      .limit(1);

    if (!product) {
      throw AppError.notFound('Product not found');
    }

    res.status(200).json({ success: true, data: product });
  }),
);

// POST /api/v1/products — Enforces subscription maxProducts limit (BB-09!)
productsRouter.post(
  '/',
  authenticate,
  requireTenantContext,
  requirePermission('products:write'),
  validateBody(createProductSchema),
  asyncHandler(async (req, res) => {
    const data = req.body as z.infer<typeof createProductSchema>;

    await enforcePlanLimit(req.tenantId!, 'products');

    if (data.maxStock < data.minStock) {
      throw AppError.badRequest(
        'maxStock cannot be less than minStock',
        'INVALID_THRESHOLDS',
      );
    }

    const [existingSku] = await db
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.organizationId, req.tenantId!), eq(products.sku, data.sku)))
      .limit(1);

    if (existingSku) {
      throw AppError.conflict('SKU already exists in your organization', 'DUPLICATE_SKU');
    }

    const [created] = await db
      .insert(products)
      .values({
        organizationId: req.tenantId!,
        categoryId: data.categoryId ?? null,
        sku: data.sku,
        name: data.name,
        description: data.description ?? null,
        barcode: data.barcode ?? null,
        unit: data.unit,
        costPrice: roundCost(data.costPrice),
        wacCost: roundCost(data.costPrice),
        sellingPrice: roundMoney(data.sellingPrice),
        minStock: roundQty(data.minStock),
        maxStock: roundQty(data.maxStock),
      })
      .returning();

    await logAudit({
      organizationId: req.tenantId!,
      userId: req.user!.id,
      action: 'PRODUCT_CREATED',
      entity: 'product',
      entityId: created!.id,
      metadata: { sku: created!.sku, name: created!.name },
    });

    res.status(201).json({ success: true, data: created });
  }),
);
