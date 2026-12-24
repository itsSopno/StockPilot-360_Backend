import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres
    from 'postgres';
import { env } from '../config/env.js';

export const queryClient = postgres(env.DATABASE_URL, {
    prepare: false,
    max: 10,
})

export const db = drizzle(queryClient, {
    logger: env.NODE_ENV === 'development',
})
export async function checkDbConnection(): Promise<void> {
    await db.execute(sql`SELECT 1`);
}

export async function closeDbConnection(): Promise<void> {
    await queryClient.end({ timeout: 5 });
}