import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { hashPassword } from '../common/utils/password.js';
import { closeDbConnection, db } from './index.js';
import {
  fifoCostLayers,
  organizations,
  products,
  stockBalances,
  subscriptions,
  suppliers,
  users,
  warehouses,
  plans,
} from './schema/index.js';

/**
 * Safe, repeatable seed script for StockPilot 360 demo & testing.
 * Creates:
 *   - 3 subscription plans (FREE_TRIAL, STARTER, PRO)
 *   - Demo Organization A ("Apex Traders Ltd") with owner + 2 warehouses + supplier + FIFO/WAC sample stock
 *     Sample receipts matching PDF Page 4:
 *       100 units @ 100.00 + 100 units @ 120.00  -> WAC = 110.0000
 *   - Demo Organization B ("Metro Retail BD") to test strict tenant isolation (BB-13!)
 */
async function seed(): Promise<void> {
  console.log('Seeding StockPilot 360 database...');

  // 1. Plans
  const planDefs = [
    {
      code: 'FREE_TRIAL',
      name: 'Free Trial',
      monthlyPrice: '0.00',
      maxUsers: 3,
      maxWarehouses: 2,
      maxProducts: 25,
    },
    {
      code: 'STARTER',
      name: 'Starter',
      monthlyPrice: '29.00',
      maxUsers: 10,
      maxWarehouses: 5,
      maxProducts: 500,
    },
    {
      code: 'PRO',
      name: 'Pro',
      monthlyPrice: '99.00',
      maxUsers: 50,
      maxWarehouses: 25,
      maxProducts: 10000,
    },
  ];

  for (const planDef of planDefs) {
    await db.insert(plans).values(planDef).onConflictDoNothing({ target: plans.code });
  }

  const [trialPlan] = await db.select().from(plans).where(eq(plans.code, 'FREE_TRIAL')).limit(1);
  const [starterPlan] = await db.select().from(plans).where(eq(plans.code, 'STARTER')).limit(1);

  const demoPasswordHash = await hashPassword('DemoPass@123');

  // 2. Demo Organization A
  const [existingOrgA] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.email, 'owner@apextraders.demo'))
    .limit(1);

  if (!existingOrgA) {
    const [orgA] = await db
      .insert(organizations)
      .values({
        name: 'Apex Traders Ltd',
        email: 'owner@apextraders.demo',
        businessType: 'DISTRIBUTOR',
        currency: 'BDT',
      })
      .returning();

    await db.insert(subscriptions).values({
      organizationId: orgA!.id,
      planId: starterPlan!.id,
      status: 'ACTIVE',
      currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });

    await db.insert(users).values({
      organizationId: orgA!.id,
      fullName: 'Arif Rahman',
      email: 'owner@apextraders.demo',
      passwordHash: demoPasswordHash,
      role: 'ORG_OWNER',
      isEmailVerified: true,
    });

    const [whMain] = await db
      .insert(warehouses)
      .values({
        organizationId: orgA!.id,
        code: 'WH-DHAKA',
        name: 'Dhaka Central Warehouse',
        location: 'Tejgaon, Dhaka',
      })
      .returning();

    await db.insert(warehouses).values({
      organizationId: orgA!.id,
      code: 'WH-CTG',
      name: 'Chattogram Port Warehouse',
      location: 'Agrabad, Chattogram',
    });

    await db.insert(suppliers).values({
      organizationId: orgA!.id,
      name: 'Bengal Wholesale Supply',
      contactName: 'Karim Uddin',
      email: 'sales@bengalsupply.demo',
      phone: '+8801700000001',
    });

    // Exact FIFO & WAC sample product from PDF Page 4!
    const [sampleProduct] = await db
      .insert(products)
      .values({
        organizationId: orgA!.id,
        sku: 'SKU-FIFO-DEMO',
        name: 'Premium Cooking Oil (1L)',
        unit: 'BOTTLE',
        costPrice: '120.0000',
        wacCost: '110.0000', // (100*100 + 100*120) / 200 = 110
        sellingPrice: '160.00',
        minStock: '50.00',
        maxStock: '300.00',
      })
      .returning();

    await db.insert(stockBalances).values({
      organizationId: orgA!.id,
      productId: sampleProduct!.id,
      warehouseId: whMain!.id,
      availableQty: '200.00',
    });

    // Receipt layer 1 (older): 100 units @ 100
    await db.insert(fifoCostLayers).values({
      organizationId: orgA!.id,
      productId: sampleProduct!.id,
      warehouseId: whMain!.id,
      originalQty: '100.00',
      remainingQty: '100.00',
      unitCost: '100.0000',
      receivedAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
    });

    // Receipt layer 2 (newer): 100 units @ 120
    await db.insert(fifoCostLayers).values({
      organizationId: orgA!.id,
      productId: sampleProduct!.id,
      warehouseId: whMain!.id,
      originalQty: '100.00',
      remainingQty: '100.00',
      unitCost: '120.0000',
      receivedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    });
  }

  // 3. Demo Organization B (for BB-13 cross-tenant isolation testing)
  const [existingOrgB] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.email, 'owner@metroretail.demo'))
    .limit(1);

  if (!existingOrgB) {
    const [orgB] = await db
      .insert(organizations)
      .values({
        name: 'Metro Retail BD',
        email: 'owner@metroretail.demo',
        businessType: 'RETAIL',
        currency: 'BDT',
      })
      .returning();

    await db.insert(subscriptions).values({
      organizationId: orgB!.id,
      planId: trialPlan!.id,
      status: 'TRIAL',
      trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
    });

    await db.insert(users).values({
      organizationId: orgB!.id,
      fullName: 'Nadia Islam',
      email: 'owner@metroretail.demo',
      passwordHash: demoPasswordHash,
      role: 'ORG_OWNER',
      isEmailVerified: true,
    });
  }

  console.log('Seed completed successfully!');
  console.log('Demo Tenant A: owner@apextraders.demo / DemoPass@123');
  console.log('Demo Tenant B: owner@metroretail.demo / DemoPass@123');
}

seed()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await closeDbConnection();
  });
