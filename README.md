# StockPilot 360 — Backend API

Multi-tenant SaaS backend for **inventory, procurement, sales, warehouses, suppliers, financial valuation (FIFO & WAC), inventory intelligence, and audit logging**.

Built with **Node.js, TypeScript, Express.js, Drizzle ORM, Supabase PostgreSQL, Zod, JWT, decimal.js, and Vitest**.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Runtime & Language | Node.js + TypeScript |
| Framework | Express.js |
| Database | Supabase PostgreSQL (isolated schema: `stockpilot`) |
| ORM & Migrations | Drizzle ORM + `postgres` + `drizzle-kit` |
| Validation | Zod |
| Auth & Security | JWT (Access + Refresh tokens), DB-backed sessions, `bcryptjs`, `helmet`, `cors` |
| Financial Math | `decimal.js` + PostgreSQL `numeric` |
| API Docs | Swagger UI (`/api/docs`) |
| Logging | `pino` + `pino-http` (sensitive headers redacted) |
| Testing | Vitest + Supertest + `@vitest/coverage-v8` |

> **Why Drizzle ORM?** Direct SQL control over PostgreSQL row-level locking (`SELECT ... FOR UPDATE`), atomic FIFO/WAC ledger updates, analytical queries, and clean multi-schema support (`stockpilot` schema isolated from `public`).

---

## Project Structure

```text
Backend/
├── drizzle/                        # Generated SQL migrations (stockpilot schema)
├── src/
│   ├── config/                     # env.ts, logger.ts, swagger.ts
│   ├── db/
│   │   ├── index.ts                # Drizzle + postgres client (prepare: false for pooler)
│   │   ├── seed.ts                 # Demo plans, orgs, warehouses & FIFO/WAC sample data
│   │   └── schema/                 # 22 tables inside "stockpilot" PostgreSQL schema
│   │       ├── pg-schema.ts        # pgSchema('stockpilot')
│   │       ├── platform.schema.ts  # plans, organizations, subscriptions
│   │       ├── auth.schema.ts      # users, sessions
│   │       ├── inventory.schema.ts # categories, products, warehouses, batches, balances, movements
│   │       ├── operations.schema.ts# suppliers, POs, GRNs, sales orders, transfers
│   │       ├── finance.schema.ts   # fifo_cost_layers, financial_entries, audit_logs
│   │       └── index.ts
│   ├── common/
│   │   ├── errors/                 # AppError
│   │   ├── middleware/             # authenticate, tenant-context, authorize, validate, audit, error-handler
│   │   ├── types/                  # Express req.user & req.tenantId types
│   │   └── utils/                  # decimal, jwt, password, pagination, async-handler
│   ├── modules/                    # Feature modules (health, auth, organizations, subscriptions, users,
│   │                               # products, warehouses, inventory, transfers, procurement, sales,
│   │                               # finance, intelligence, audit)
│   ├── routes/index.ts             # Mounts all /api/v1/* routes
│   ├── app.ts                      # Express app setup (exported for Supertest)
│   └── server.ts                   # Server boot & graceful shutdown
└── tests/
    ├── unit/                       # White-box unit tests (FIFO, WAC, reorder, expiry, auth, RBAC, tenant)
    └── integration/                # Live E2E smoke test (auth-smoke.ts)
```

---

## Database Data Types (22 Tables in `stockpilot` Schema)

1. **SaaS & Organization (`platform.schema.ts`):** `plans`, `organizations`, `subscriptions`
2. **User & Security (`auth.schema.ts`):** `users` (9 roles), `sessions`
3. **Catalog, Warehouse & Stock (`inventory.schema.ts`):** `categories`, `products`, `warehouses`, `product_batches`, `stock_balances` (`available`, `reserved`, `damaged`, `quarantined`, `in_transit`, `expired`), `stock_movements`
4. **Operations (`operations.schema.ts`):** `suppliers`, `purchase_orders`, `purchase_order_items`, `goods_received_notes`, `sales_orders`, `sales_order_items`, `stock_transfers`, `stock_transfer_items`
5. **Finance & Audit (`finance.schema.ts`):** `fifo_cost_layers`, `financial_entries`, `audit_logs`

---

## Setup Instructions

1. **Install dependencies:**
   ```bash
   npm install
   ```
   *(On Windows PowerShell if `npm.ps1` is blocked, use `npm.cmd`.)*

2. **Configure environment variables:**
   Copy `.env.example` to `.env` and fill in your Supabase PostgreSQL URL and strong JWT secrets (never commit `.env`):
   ```env
   NODE_ENV=development
   PORT=5000
   LOG_LEVEL=info
   APP_NAME="StockPilot 360 API"
   CORS_ORIGIN=http://localhost:3000

   DATABASE_URL="postgresql://..."
   DIRECT_DATABASE_URL="postgresql://..."

   JWT_ACCESS_SECRET="<min-32-chars>"
   JWT_REFRESH_SECRET="<min-32-chars>"
   JWT_ACCESS_EXPIRES_IN=15m
   JWT_REFRESH_EXPIRES_IN=7d
   COOKIE_SECURE=false
   ```

3. **Push schema & seed demo data:**
   ```bash
   npm run db:push
   npm run db:seed
   ```

4. **Start the dev server:**
   ```bash
   npm run dev
   ```
   - Health Check: `http://localhost:5000/api/v1/health`
   - Swagger UI: `http://localhost:5000/api/docs`

### Demo Seed Credentials

| Tenant | Email | Password | Plan / Seed Data |
|---|---|---|---|
| **Apex Traders Ltd (Tenant A)** | `owner@apextraders.demo` | `DemoPass@123` | `STARTER`, 2 warehouses, supplier, FIFO/WAC sample (`100 @ 100` + `100 @ 120`, WAC `110`) |
| **Metro Retail BD (Tenant B)** | `owner@metroretail.demo` | `DemoPass@123` | `FREE_TRIAL` (for cross-tenant isolation test **BB-13**) |

---

## API Routes

Base URL: **`http://localhost:5000/api/v1`**
Protected routes require header: **`Authorization: Bearer <accessToken>`**

### Health & Docs
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/health` | Public | Server & PostgreSQL health check (`200` / `503`) |
| `GET` | `/api/docs` | Public | Interactive Swagger / OpenAPI UI |

### Auth (`/api/v1/auth`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `POST` | `/auth/register-org` | Public | Register new organization, 14-day trial & owner (**BB-01**, **BB-02**) |
| `POST` | `/auth/login` | Public | Login with failed-attempt tracking & audit log (**BB-03**) |
| `POST` | `/auth/logout` | Bearer | Revoke current active session |
| `GET` | `/auth/me` | Bearer | Get current logged-in user profile |

### Organizations (`/api/v1/organizations`)
| Method | Endpoint | Permission / Role | Description |
|---|---|---|---|
| `GET` | `/organizations/current` | Tenant user | Get current organization details & settings |
| `PATCH` | `/organizations/settings` | `org:manage` | Update settings (currency, timezone, tax, branding) |
| `PATCH` | `/organizations/:orgId/status` | `SUPER_ADMIN` | Suspend or reactivate an organization |

### Subscriptions (`/api/v1/subscriptions`)
| Method | Endpoint | Permission / Role | Description |
|---|---|---|---|
| `GET` | `/subscriptions/plans` | Public | List available subscription plans & limits |
| `GET` | `/subscriptions/current` | `subscription:read` | Get active plan & live resource usage |
| `POST` | `/subscriptions/change-plan` | `subscription:manage` | Upgrade, downgrade, or move trial to paid |

### Users (`/api/v1/users`)
| Method | Endpoint | Permission | Description |
|---|---|---|---|
| `GET` | `/users` | `users:manage` | List users inside current organization |
| `POST` | `/users` | `users:manage` | Create staff user (enforces `maxUsers` limit — **BB-09**) |
| `PATCH` | `/users/:id/status` | `users:manage` | Activate or deactivate a user in same tenant |

### Products (`/api/v1/products`)
| Method | Endpoint | Permission | Description |
|---|---|---|---|
| `GET` | `/products/categories` | `products:read` | List product categories |
| `POST` | `/products/categories` | `products:write` | Create category or subcategory |
| `GET` | `/products?search=&page=&limit=` | `products:read` | Search & paginate products (**BB-11**) |
| `GET` | `/products/:id` | `products:read` | Get single product (tenant-scoped — **BB-13**) |
| `POST` | `/products` | `products:write` | Create product (enforces `maxProducts` limit — **BB-09**) |

### Warehouses (`/api/v1/warehouses`)
| Method | Endpoint | Permission | Description |
|---|---|---|---|
| `GET` | `/warehouses` | `warehouses:read` | List warehouses in current organization |
| `POST` | `/warehouses` | `warehouses:write` | Create warehouse (enforces `maxWarehouses` limit — **BB-09**) |

### Inventory (`/api/v1/inventory`)
| Method | Endpoint | Permission | Description |
|---|---|---|---|
| `GET` | `/inventory/balances` | `inventory:read` | Product × warehouse stock balances (6 buckets) |
| `GET` | `/inventory/movements` | `inventory:read` | Stock movement ledger history |
| `POST` | `/inventory/adjust` | `inventory:adjust` | Adjust stock (blocks negative stock — **BB-12**) |
| `POST` | `/inventory/batches` | `inventory:adjust` | Register batch number & expiry date |
| `POST` | `/inventory/batches/:batchId/check-dispatch` | `inventory:read` | Block expired or quarantined batches (**BB-08**) |

### Inter-Warehouse Transfers (`/api/v1/transfers`)
| Method | Endpoint | Permission | Description |
|---|---|---|---|
| `GET` | `/transfers` | `transfers:read` | List stock transfers |
| `POST` | `/transfers` | `transfers:write` | Step 1: Request inter-warehouse transfer |
| `POST` | `/transfers/:id/approve` | `transfers:approve` | Step 2: Approve transfer |
| `POST` | `/transfers/:id/dispatch` | `transfers:write` | Step 3: Move `available` → `inTransit` |
| `POST` | `/transfers/:id/receive` | `transfers:write` | Step 4: Receive transfer & track discrepancy |

### Procurement & Suppliers (`/api/v1/procurement`)
| Method | Endpoint | Permission | Description |
|---|---|---|---|
| `GET` | `/procurement/suppliers` | `procurement:read` | List suppliers & payables |
| `POST` | `/procurement/suppliers` | `procurement:write` | Create supplier |
| `GET` | `/procurement/purchase-orders` | `procurement:read` | List purchase orders |
| `POST` | `/procurement/purchase-orders` | `procurement:write` | Create purchase order |
| `POST` | `/procurement/purchase-orders/:id/receive` | `procurement:write` | Partial/full GRN — updates stock, FIFO layers, WAC & payable (**BB-05**) |

### Sales & Fulfillment (`/api/v1/sales`)
| Method | Endpoint | Permission | Description |
|---|---|---|---|
| `GET` | `/sales/orders` | `sales:read` | List sales orders |
| `POST` | `/sales/orders` | `sales:write` | Create order with concurrency-safe `FOR UPDATE` reservation (**BB-06**) |
| `POST` | `/sales/orders/:id/fulfill` | `sales:write` | Partial/full dispatch — backorder + FIFO & WAC COGS + gross profit |

### Finance (`/api/v1/finance`)
| Method | Endpoint | Permission | Description |
|---|---|---|---|
| `GET` | `/finance/valuation` | `finance:read` | Compare FIFO vs WAC inventory valuation (**BB-10**) |
| `GET` | `/finance/profitability` | `finance:read` | Revenue, FIFO/WAC COGS & gross profit report |

### Inventory Intelligence (`/api/v1/intelligence`)
| Method | Endpoint | Permission | Description |
|---|---|---|---|
| `GET` | `/intelligence/reorder-suggestions` | `intelligence:read` | Low-stock alerts & suggested reorder quantities (**BB-07**) |
| `GET` | `/intelligence/expiry?days=30` | `intelligence:read` | Expired & near-expiry batches with value |
| `GET` | `/intelligence/aging` | `intelligence:read` | Stock aging buckets (`0-30`, `31-60`, `61-90`, `91-180`, `180+`) |

### Audit Logs (`/api/v1/audit`)
| Method | Endpoint | Permission | Description |
|---|---|---|---|
| `GET` | `/audit` | `audit:read` | Immutable audit trail for current organization |

---

## Testing & Verification Commands

```bash
# TypeScript typecheck & build
npm run typecheck
npm run build

# White-box unit tests (27 tests: FIFO, WAC, reorder, expiry, auth, RBAC, tenant, plan limits)
npm run test

# White-box tests with coverage report
npm run test:coverage

# Live E2E Auth + Tenant Isolation + Valuation test against Supabase (8/8 checks)
npx tsx tests/integration/auth-smoke.ts
```

---

## Tenant Isolation & Security

- Every tenant-scoped table contains `organization_id` with foreign key constraints.
- `authenticate` validates the JWT, checks the active DB session (supports instant logout/revocation), verifies the user is active, and blocks suspended organizations.
- `requireTenantContext` derives `req.tenantId` **exclusively from the verified JWT user** and rejects spoofed `x-organization-id` headers with `403 TENANT_MISMATCH`.
- `requirePermission` / `requireRole` enforce backend RBAC independently of frontend visibility.
- `sales/orders` uses PostgreSQL transactions + `SELECT ... FOR UPDATE` row-level locking to prevent overselling under concurrent requests.

---

## Known Limitations / Planned Next Steps

- Email verification, password reset email delivery, and refresh-token rotation endpoint are planned (SMTP helpers ready via `nodemailer`).
- File upload to Supabase Storage (org logo & product images) and CSV import/export endpoints are planned for the next phase.
- Stock reconciliation/cycle counts, returns disposition, and Super Admin platform analytics dashboard routes are planned beyond the core MVP.
- Full automated integration coverage for every route file (to lift global coverage above 80%) is pending.
