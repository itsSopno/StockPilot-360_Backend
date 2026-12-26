import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { env } from '../config/env.js';
import * as schema from './schema/index.js';

export const queryClient = postgres(env.DATABASE_URL, {
  prepare: false, // Required for Supabase Transaction Pooler (port 6543)
  max: 10,
});

export const db = drizzle(queryClient, {
  schema,
  logger: env.NODE_ENV === 'development',
});

export async function checkDbConnection(): Promise<void> {
  await db.execute(sql`SELECT 1`);
}

export async function closeDbConnection(): Promise<void> {
  await queryClient.end({ timeout: 5 });
}
