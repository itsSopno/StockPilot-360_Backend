import swaggerUi from 'swagger-ui-express';
import type { Express } from 'express';

// Simple OpenAPI 3.0 spec covering all StockPilot 360 MVP endpoints
const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'StockPilot 360 API',
    version: '1.0.0',
    description:
      'Multi-tenant SaaS Inventory, Procurement, Warehouse, Sales & Financial Management Backend API (Express + Drizzle ORM + Supabase PostgreSQL).',
  },
  servers: [{ url: 'http://localhost:5000/api/v1', description: 'Local Development' }],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Check server and database health',
        security: [],
        responses: { 200: { description: 'OK' }, 503: { description: 'Database disconnected' } },
      },
    },
    '/auth/register-org': {
      post: {
        tags: ['Auth'],
        summary: 'Register a new organization and owner account (14-day trial)',
        security: [],
        responses: { 201: { description: 'Organization created' }, 409: { description: 'Duplicate email' } },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Login with email and password',
        security: [],
        responses: { 200: { description: 'Tokens returned' }, 401: { description: 'Invalid credentials' } },
      },
    },
    '/auth/logout': {
      post: { tags: ['Auth'], summary: 'Revoke active session', responses: { 200: { description: 'Logged out' } } },
    },
    '/auth/me': {
      get: { tags: ['Auth'], summary: 'Get current logged-in user', responses: { 200: { description: 'User profile' } } },
    },
    '/organizations/current': {
      get: { tags: ['Organizations'], summary: 'Get current organization settings', responses: { 200: { description: 'OK' } } },
    },
    '/organizations/settings': {
      patch: { tags: ['Organizations'], summary: 'Update organization settings & branding', responses: { 200: { description: 'Updated' } } },
    },
    '/subscriptions/plans': {
      get: { tags: ['Subscriptions'], summary: 'List subscription plans', security: [], responses: { 200: { description: 'OK' } } },
    },
    '/subscriptions/current': {
      get: { tags: ['Subscriptions'], summary: 'Get active plan and usage counts', responses: { 200: { description: 'OK' } } },
    },
    '/subscriptions/change-plan': {
      post: { tags: ['Subscriptions'], summary: 'Upgrade, downgrade, or activate paid plan', responses: { 200: { description: 'Updated' } } },
    },
    '/users': {
      get: { tags: ['Users'], summary: 'List users in current organization', responses: { 200: { description: 'OK' } } },
      post: { tags: ['Users'], summary: 'Create staff user (enforces plan limit)', responses: { 201: { description: 'Created' }, 403: { description: 'Plan limit exceeded' } } },
    },
    '/products': {
      get: { tags: ['Products'], summary: 'List/search products with pagination', responses: { 200: { description: 'OK' } } },
      post: { tags: ['Products'], summary: 'Create product (enforces plan limit)', responses: { 201: { description: 'Created' } } },
    },
    '/warehouses': {
      get: { tags: ['Warehouses'], summary: 'List warehouses', responses: { 200: { description: 'OK' } } },
      post: { tags: ['Warehouses'], summary: 'Create warehouse (enforces plan limit)', responses: { 201: { description: 'Created' } } },
    },
    '/inventory/balances': {
      get: { tags: ['Inventory'], summary: 'Get stock balances across warehouses', responses: { 200: { description: 'OK' } } },
    },
    '/inventory/movements': {
      get: { tags: ['Inventory'], summary: 'Get stock movement ledger', responses: { 200: { description: 'OK' } } },
    },
    '/inventory/adjust': {
      post: { tags: ['Inventory'], summary: 'Adjust stock balance (validates non-negative)', responses: { 200: { description: 'Adjusted' } } },
    },
    '/inventory/batches/{batchId}/check-dispatch': {
      post: { tags: ['Inventory'], summary: 'Verify batch is not expired or quarantined before dispatch', responses: { 200: { description: 'Allowed' }, 422: { description: 'Blocked' } } },
    },
    '/transfers': {
      get: { tags: ['Transfers'], summary: 'List inter-warehouse transfers', responses: { 200: { description: 'OK' } } },
      post: { tags: ['Transfers'], summary: 'Request inter-warehouse stock transfer', responses: { 201: { description: 'Requested' } } },
    },
    '/procurement/suppliers': {
      get: { tags: ['Procurement'], summary: 'List suppliers', responses: { 200: { description: 'OK' } } },
      post: { tags: ['Procurement'], summary: 'Create supplier', responses: { 201: { description: 'Created' } } },
    },
    '/procurement/purchase-orders': {
      get: { tags: ['Procurement'], summary: 'List purchase orders', responses: { 200: { description: 'OK' } } },
      post: { tags: ['Procurement'], summary: 'Create purchase order', responses: { 201: { description: 'Created' } } },
    },
    '/procurement/purchase-orders/{id}/receive': {
      post: { tags: ['Procurement'], summary: 'Partial or full GRN (updates stock, FIFO layers, WAC)', responses: { 200: { description: 'Received' } } },
    },
    '/sales/orders': {
      get: { tags: ['Sales'], summary: 'List sales orders', responses: { 200: { description: 'OK' } } },
      post: { tags: ['Sales'], summary: 'Create sales order with concurrency-safe stock reservation', responses: { 201: { description: 'Reserved' }, 409: { description: 'Insufficient stock' } } },
    },
    '/sales/orders/{id}/fulfill': {
      post: { tags: ['Sales'], summary: 'Partial or full fulfillment (calculates FIFO & WAC COGS)', responses: { 200: { description: 'Fulfilled' } } },
    },
    '/finance/valuation': {
      get: { tags: ['Finance'], summary: 'Compare FIFO vs WAC inventory valuation', responses: { 200: { description: 'OK' } } },
    },
    '/finance/profitability': {
      get: { tags: ['Finance'], summary: 'Revenue, FIFO/WAC COGS & gross profit report', responses: { 200: { description: 'OK' } } },
    },
    '/intelligence/reorder-suggestions': {
      get: { tags: ['Intelligence'], summary: 'Low-stock alerts & reorder suggestions', responses: { 200: { description: 'OK' } } },
    },
    '/intelligence/expiry': {
      get: { tags: ['Intelligence'], summary: 'Expired & near-expiry batches', responses: { 200: { description: 'OK' } } },
    },
    '/intelligence/aging': {
      get: { tags: ['Intelligence'], summary: 'Stock aging buckets (0-30..180+ days)', responses: { 200: { description: 'OK' } } },
    },
    '/audit': {
      get: { tags: ['Audit'], summary: 'List audit logs for current organization', responses: { 200: { description: 'OK' } } },
    },
  },
};

export function setupSwagger(app: Express): void {
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));
}
