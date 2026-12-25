import { pgSchema } from 'drizzle-orm/pg-core';

// All StockPilot 360 tables live inside their own PostgreSQL schema ("stockpilot")
// so they never collide with existing tables in Supabase's "public" schema.
export const stockpilotSchema = pgSchema('stockpilot');
